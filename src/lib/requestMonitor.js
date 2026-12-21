import { EventEmitter } from "events";
import { getDisabledByProvider, getRateLimit, disableModels } from "./db/index.js";
import { getModelMeta, PROVIDER_ID_TO_ALIAS } from "open-sse/config/providerModels.js";
import * as log from "../sse/utils/logger.js";

// In-memory state for active requests and failure tracking
if (!global._requestMonitor) {
  global._requestMonitor = {
    requests: new Map(),
    keyModelBlocks: new Map(), // "${provider}/${model}::${apiKey}" -> timestamp
    modelFailures: [], // { provider, model, apiKey, timestamp }
    rerouteHints: new Map(), // clientApiKey -> one-shot manual target for the next request
    emitter: new EventEmitter(),
  };
}

const monitor = global._requestMonitor;
if (!monitor.rerouteHints) monitor.rerouteHints = new Map();
const FAILURE_WINDOW_MS = 3 * 60 * 1000; // 3 minutes
const THINKING_TIMEOUT_MS = Number(process.env.NINEROUTER_THINKING_TIMEOUT_MS) > 0 ? Number(process.env.NINEROUTER_THINKING_TIMEOUT_MS) : 180 * 1000;
const NO_RESPONSE_TIMEOUT_MS = Number(process.env.NINEROUTER_NO_RESPONSE_TIMEOUT_MS) > 0 ? Number(process.env.NINEROUTER_NO_RESPONSE_TIMEOUT_MS) : 180 * 1000;
// Hard ceiling for any single streamed request: a stalled stream that keeps
// trickling bytes never trips the stall watchdog, and a repetition the loop
// breaker misses still burns the router. Cap at MAX_STREAM_DURATION_MS
// (default 10 min) so no request can block the router indefinitely. Env: STREAM_MAX_DURATION_MS.
const MAX_STREAM_DURATION_MS = Number(process.env.STREAM_MAX_DURATION_MS) > 0 ? Number(process.env.STREAM_MAX_DURATION_MS) : 10 * 60 * 1000;

// Reason attached to the client-facing "Stop" button in the dashboard. Shared by the
// dashboard monitor entry, the abort reason (seen by fetch/stream consumers) and the
// error returned to the API client.
export const STOP_BY_USER_REASON = "Request stopped by user";

// fetch rejects with the signal's abort reason verbatim. Aborting with a plain
// string makes every downstream `error.name === "AbortError"` check fail, which
// turns a deliberate stop into a generic provider error (502 + account cooldown
// + fallback to another model). Always reject with an AbortError-named Error.
function toAbortError(reason, markers) {
  const base = reason && typeof reason === "object" && reason.name === "AbortError" ? reason : null;
  const message = typeof reason === "string" && reason
    ? reason
    : (reason?.message || String(reason || "Request aborted"));
  const err = base || new Error(message);
  if (!base) err.name = "AbortError";
  if (markers) Object.assign(err, markers);
  return err;
}

// Slow upstreams (e.g. NVIDIA free-tier queue: first token after 120-300s) must not be
// killed by the generic watchdog. Registry entries may declare per-model
// noResponseTimeoutMs / thinkingTimeoutMs; otherwise the global defaults apply.
function resolveMonitorTimeouts(provider, model) {
  const meta = getModelMeta(provider, model) || getModelMeta(PROVIDER_ID_TO_ALIAS[provider] || provider, model) || {};
  const noResponseMs = Number(meta.noResponseTimeoutMs);
  const thinkingMs = Number(meta.thinkingTimeoutMs);
  const connectMs = Number(meta.connectTimeoutMs);
  return {
    noResponseMs: Number.isFinite(noResponseMs) && noResponseMs > 0 ? noResponseMs : NO_RESPONSE_TIMEOUT_MS,
    thinkingMs: Number.isFinite(thinkingMs) && thinkingMs > 0 ? thinkingMs : THINKING_TIMEOUT_MS,
    connectMs: Number.isFinite(connectMs) && connectMs > 0 ? connectMs : CONNECT_TIMEOUT_MS,
  };
}

// Dedicated timeout for the "connecting" phase (waiting for upstream response headers).
// If the provider doesn't send headers within this window, the request is failed
// instead of lingering indefinitely in "connecting" state on the dashboard.
const CONNECT_TIMEOUT_MS = Number(process.env.NINEROUTER_CONNECT_TIMEOUT_MS) > 0 ? Number(process.env.NINEROUTER_CONNECT_TIMEOUT_MS) : 30 * 1000;

const REQUEST_RETENTION_MS = 10 * 1000; // keep finished requests visible for 10s
const REROUTE_HINT_TTL_MS = 2 * 60 * 1000; // a manual target applies to the next retry within 2 minutes
// Live response preview is capped so the monitoring snapshot stays small.
const MAX_LIVE_RESPONSE_CHARS = 16000;
const LIVE_STREAM_EMIT_INTERVAL_MS = 250;

monitor.emitter.setMaxListeners(100);

export const monitorEmitter = monitor.emitter;

export function getActiveRequests() {
  pruneStaleRequests();
  return Array.from(monitor.requests.values());
}

// Terminal requests must never linger forever. The timeout paths used to set
// status=error without endTime or cleanup, leaving zombie rows that kept
// counting elapsed time indefinitely on the dashboard.
function pruneStaleRequests() {
  const now = Date.now();
  for (const [id, req] of monitor.requests) {
    if (req.status === "active") continue;
    if (!req.endTime || now - req.endTime > REQUEST_RETENTION_MS) {
      monitor.requests.delete(id);
    }
  }
}

function scheduleRemoval(requestId) {
  setTimeout(() => {
    monitor.requests.delete(requestId);
    emitUpdate();
  }, REQUEST_RETENTION_MS);
}

export function startMonitoredRequest({ requestId, apiKey, clientApiKey, keyName, providerKeyName, clientModel, provider, providerModel, abortController, onReroute, exitIp, exitVia }) {
  const request = {
    id: requestId,
    apiKey,
    clientApiKey: clientApiKey || null,
    keyName: keyName || (apiKey ? (apiKey.slice(0, 8) + "...") : "local"),
    providerKeyName: providerKeyName || null,
    clientModel,
    provider,
    providerModel,
    status: "active",
    hasResponded: false,
    hasStreamStarted: false,
    isThinking: false,
    thinkingStartTime: null,
    thinkingDurationMs: 0,
    startTime: Date.now(),
    respondedAt: null,
    endTime: null,
    error: null,
    abortController,
    onReroute,
    manualRerouted: false,
    targetModel: null,
    exitIp: exitIp || null,
    exitVia: exitVia || null,
    streamContent: "",
    streamThinking: "",
    streamContentChars: 0,
    streamThinkingChars: 0,
    streamTruncated: false,
  };

  const timeouts = resolveMonitorTimeouts(provider, providerModel);
  request.noResponseTimeoutMs = timeouts.noResponseMs;
  request.thinkingTimeoutMs = timeouts.thinkingMs;
  request.connectTimeoutMs = timeouts.connectMs;

  monitor.requests.set(requestId, request);
  emitUpdate();

  // Thinking & response timeout monitor timer
  const timer = setInterval(() => {
    const req = monitor.requests.get(requestId);
    if (!req || req.status !== "active") {
      clearInterval(timer);
      return;
    }

    const elapsed = Date.now() - req.startTime;

    // Hard ceiling: no request may stream forever. A stalled stream that keeps
    // trickling bytes never trips the stall watchdog, and a repetition the loop
    // breaker misses is still capped here so the router is never blocked.
    if (elapsed > MAX_STREAM_DURATION_MS) {
      failMonitoredRequest(req, `Max stream duration exceeded (>${Math.round(MAX_STREAM_DURATION_MS / 1000 / 60)} min)`);
      clearInterval(timer);
      return;
    }

    // The model is streaming real output again — the thinking/response watchdog
    // is no longer responsible; the transport stall watchdog takes over. Keep the
    // timer alive though, so the MAX_STREAM_DURATION_MS ceiling above keeps
    // firing for the whole stream (do NOT clearInterval here).
    if (req.hasStreamStarted && !req.isThinking) {
      return;
    }

    const noResponseMs = req.noResponseTimeoutMs || NO_RESPONSE_TIMEOUT_MS;
    const thinkingMs = req.thinkingTimeoutMs || THINKING_TIMEOUT_MS;
    const connectMs = req.connectTimeoutMs || CONNECT_TIMEOUT_MS;

    // Timeout case 0: stuck in "connecting" — no response headers received within
    // the connect timeout. This catches upstream connection stalls (DNS, TLS,
    // proxy, queue) before the longer noResponseMs budget applies.
    if (!req.hasResponded && !req.hasStreamStarted && !req.isThinking && elapsed > connectMs) {
      failMonitoredRequest(req, `Connection timeout (>${Math.round(connectMs / 1000)}s) — no response headers received`);
      clearInterval(timer);
      return;
    }

    // Timeout case 1: no consumable output within the model's no-response budget.
    // This also covers an upstream that sent headers but then never produced a
    // single token (the previous `!hasResponded` guard let those requests hang forever).
    if (!req.hasStreamStarted && !req.isThinking && elapsed > noResponseMs) {
      failMonitoredRequest(req, `No response timeout (>${Math.round(noResponseMs / 1000)}s)`, { disableModel: true });
      clearInterval(timer);
      return;
    }

    // Timeout case 2: model stuck in thinking mode longer than its thinking budget
    if (req.isThinking) {
      const duration = Date.now() - (req.thinkingStartTime || req.startTime);
      req.thinkingDurationMs = duration;

      if (duration > thinkingMs) {
        failMonitoredRequest(req, `Thinking timeout (>${Math.round(thinkingMs / 1000)}s)`);
        clearInterval(timer);
        return;
      }
      emitUpdate();
    }
  }, 1000);

  return request;
}

function abortMonitoredRequest(req, reason, markers) {
  const controller = req.abortController;
  if (!controller) return false;
  try {
    if (typeof controller.abort === "function") {
      controller.abort(toAbortError(reason, markers));
      return true;
    }
  } catch {}
  return false;
}

function clearThinkingState(req) {
  if (!req.isThinking) return;
  req.thinkingDurationMs = Date.now() - (req.thinkingStartTime || req.startTime);
  req.isThinking = false;
}

function failMonitoredRequest(req, message, options = {}) {
  log.warn("MONITOR", `${message} for ${req.provider}/${req.providerModel} on key ${req.keyName}`);

  const blockKey = `${req.provider}/${req.providerModel}::${req.apiKey}`;
  monitor.keyModelBlocks.set(blockKey, Date.now());
  recordModelFailure(req.provider, req.providerModel, req.apiKey);

  // A model that produced no output within timeout is disabled globally (dashboard
  // + combos), not just blocked for the credential that happened to be used.
  // NVIDIA and Gemini models do not use global disableModels; they use the key-model block function above.
  if (options.disableModel && req.provider !== "nvidia" && req.provider !== "gemini") {
    disableModels(req.provider, [req.providerModel]).catch((error) => {
      log.warn("MONITOR", `Failed to disable ${req.provider}/${req.providerModel}: ${error.message}`);
    });
  }

  abortMonitoredRequest(req, message);

  clearThinkingState(req);
  req.status = "error";
  req.error = message;
  req.endTime = Date.now();
  emitUpdate();

  if (req.onReroute) {
    try {
      req.onReroute(req.targetModel || null);
    } catch {}
  }
  scheduleRemoval(req.id);
}

export function updateMonitoredRequest(requestId, updates) {
  const req = monitor.requests.get(requestId);
  if (!req || req.status !== "active") return;

  const payload = { ...updates };
  const rawContent = typeof payload.streamContent === "string" ? payload.streamContent : null;
  const rawThinking = typeof payload.streamThinking === "string" ? payload.streamThinking : null;
  delete payload.streamContent;
  delete payload.streamThinking;
  delete payload.streamContentChars;
  delete payload.streamThinkingChars;

  const previous = {
    hasResponded: req.hasResponded,
    hasStreamStarted: req.hasStreamStarted,
    isThinking: req.isThinking,
    status: req.status,
  };

  if (payload.hasResponded === true && !req.respondedAt) {
    req.respondedAt = Date.now();
  }

  if (payload.isThinking === true && !req.isThinking) {
    req.thinkingStartTime = Date.now();
  }

  if (payload.hasStreamStarted === true) {
    req.isThinking = false;
    if (req.thinkingStartTime) {
      req.thinkingDurationMs = Date.now() - req.thinkingStartTime;
    }
  }

  Object.assign(req, payload);

  if (rawContent !== null) {
    req.streamContent = rawContent.slice(0, MAX_LIVE_RESPONSE_CHARS);
    req.streamContentChars = rawContent.length;
    if (rawContent.length > MAX_LIVE_RESPONSE_CHARS) req.streamTruncated = true;
  }
  if (rawThinking !== null) {
    req.streamThinking = rawThinking.slice(0, MAX_LIVE_RESPONSE_CHARS);
    req.streamThinkingChars = rawThinking.length;
    if (rawThinking.length > MAX_LIVE_RESPONSE_CHARS) req.streamTruncated = true;
  }

  const hasPreview = rawContent !== null || rawThinking !== null;
  const stateChanged = req.hasResponded !== previous.hasResponded
    || req.hasStreamStarted !== previous.hasStreamStarted
    || req.isThinking !== previous.isThinking
    || req.status !== previous.status;
  const now = Date.now();
  if (hasPreview && !stateChanged && now - (req.lastStreamPreviewEmitAt || 0) < LIVE_STREAM_EMIT_INTERVAL_MS) {
    return;
  }
  if (hasPreview) req.lastStreamPreviewEmitAt = now;
  emitUpdate();
}

export function finishMonitoredRequest(requestId, status = "completed", error = null, options = {}) {
  const req = monitor.requests.get(requestId);
  if (!req) return;

  // A timeout/stop/manual reroute already made this request terminal. A late
  // completion or abort from the stream must not erase that outcome.
  if (req.status !== "active" && req.endTime) return;

  clearThinkingState(req);
  req.status = status;
  req.endTime = Date.now();
  req.error = error;

  if (status === "error" && options.recordFailure !== false) {
    recordModelFailure(req.provider, req.providerModel, req.apiKey);
  }

  emitUpdate();

  // Keep recent completed/error requests for a short window before removing from monitor
  scheduleRemoval(requestId);
}

function recordModelFailure(provider, model, apiKey) {
  const now = Date.now();
  monitor.modelFailures.push({ provider, model, apiKey, timestamp: now });
  
  if (apiKey) {
    const blockKey = `${provider}/${model}::${apiKey}`;
    monitor.keyModelBlocks.set(blockKey, now);
  }
  
  // Clean old failures
  monitor.modelFailures = monitor.modelFailures.filter(f => now - f.timestamp < FAILURE_WINDOW_MS);
  
  const modelKey = `${provider}/${model}`;
  const modelFailures = monitor.modelFailures.filter(f => `${f.provider}/${f.model}` === modelKey);
  
  const uniqueKeys = new Set(modelFailures.map(f => f.apiKey));
  if (uniqueKeys.size >= 6) {
    log.error("MONITOR", `Model ${modelKey} has 6 failures across different keys in 3 minutes.`);
  }
}

export async function isModelBlockedForKey(provider, model, apiKey) {
  // Dashboard writes used the short alias while automatic timeout blocks use
  // the canonical provider id. Read both so legacy rows and new rows agree.
  const alias = PROVIDER_ID_TO_ALIAS[provider] || provider;
  const [canonicalDisabled, aliasDisabled] = await Promise.all([
    getDisabledByProvider(provider),
    alias === provider ? [] : getDisabledByProvider(alias),
  ]);
  const disabledIds = new Set([
    ...(canonicalDisabled || []),
    ...(aliasDisabled || []),
  ]);
  if (disabledIds.has(model)) return true;

  // Check persisted manual block (block-all / block model keys) — permanent until manually unblocked
  try {
    for (const keyId of apiKey ? [apiKey] : []) {
      const row = await getRateLimit(keyId, model, provider);
      if (row && row.manualBlockUntil && new Date(row.manualBlockUntil).getTime() > Date.now()) return true;
    }
  } catch {}

  // Check model+key block (Thinking timeout)
  const blockKey = `${provider}/${model}::${apiKey}`;
  const blockedAt = monitor.keyModelBlocks.get(blockKey);
  if (blockedAt && Date.now() - blockedAt < 3600000) { // Block for 1 hour
    return true;
  }

  return false;
}

export function manualRerouteRequest(requestId, targetModel = null) {
  const req = monitor.requests.get(requestId);
  if (!req || req.status !== "active") return false;

  log.info("MONITOR", `Manual reroute triggered for request ${requestId}${targetModel ? ` to ${targetModel}` : ""}`);
  req.manualRerouted = true;
  req.targetModel = targetModel || req.targetModel || null;

  const aborted = abortMonitoredRequest(req, "Manual Reroute");

  // The request already committed its response stream, so the server cannot
  // swap models transparently. Remember the chosen target and apply it to the
  // client's next attempt for the same source model (one-shot, short TTL).
  if (aborted && req.targetModel) {
    setRerouteHint({
      clientApiKey: req.clientApiKey,
      provider: req.provider,
      providerModel: req.providerModel,
      targetModel: req.targetModel,
    });
  }

  if (req.onReroute) {
    try {
      req.onReroute(req.targetModel);
      return true;
    } catch (error) {
      log.warn("MONITOR", `Manual reroute callback failed for ${requestId}: ${error.message}`);
    }
  }

  if (!aborted) return false;

  clearThinkingState(req);
  req.status = "error";
  req.error = "Redirecționare manuală";
  req.endTime = Date.now();
  emitUpdate();
  scheduleRemoval(requestId);
  return true;
}

function rerouteHintKey(clientApiKey) {
  return clientApiKey || "local";
}

function setRerouteHint({ clientApiKey, provider, providerModel, targetModel }) {
  if (!targetModel) return;
  if (targetModel === `${provider}/${providerModel}`) return;

  const now = Date.now();
  for (const [key, hint] of monitor.rerouteHints) {
    if (hint.expiresAt <= now) monitor.rerouteHints.delete(key);
  }

  monitor.rerouteHints.set(rerouteHintKey(clientApiKey), {
    sourceProvider: provider,
    sourceModel: providerModel,
    targetModel,
    expiresAt: now + REROUTE_HINT_TTL_MS,
  });
}

/**
 * Consume the one-shot manual reroute target for this client + source model.
 * Returns the requested target model string or null.
 */
export function consumeRerouteHint(clientApiKey, provider, providerModel) {
  const key = rerouteHintKey(clientApiKey);
  const hint = monitor.rerouteHints.get(key);
  if (!hint) return null;

  if (hint.expiresAt <= Date.now()) {
    monitor.rerouteHints.delete(key);
    return null;
  }

  if (hint.sourceProvider !== provider || hint.sourceModel !== providerModel) return null;

  monitor.rerouteHints.delete(key);
  return hint.targetModel;
}

export function clearRerouteHint(clientApiKey) {
  monitor.rerouteHints.delete(rerouteHintKey(clientApiKey));
}


export function stopMonitoredRequest(requestId) {
  const req = monitor.requests.get(requestId);
  if (!req || req.status !== "active") return false;

  log.info("MONITOR", `Request stopped by user: ${requestId}`);
  req.stoppedByUser = true;
  abortMonitoredRequest(req, STOP_BY_USER_REASON, { stoppedByUser: true });
  // A manual stop is not a model failure: record no failure and don't block the
  // model/key — the user cancelled, the model did nothing wrong.
  finishMonitoredRequest(requestId, "error", STOP_BY_USER_REASON, { recordFailure: false });
  return true;
}

function emitUpdate() {
  monitor.emitter.emit("update");
}
