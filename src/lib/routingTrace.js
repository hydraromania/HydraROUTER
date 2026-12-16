import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

const MAX_TRACES = 200;
const TRACE_RETENTION_MS = 60 * 60 * 1000;
const DEFAULT_LIST_LIMIT = 50;
const MAX_METADATA_DEPTH = 8;
const MAX_METADATA_STRING_LENGTH = 2048;
const TRACE_FIELDS = new Set(["clientModel", "comboName", "strategy", "effectiveStrategy", "isCombo", "status"]);
const TERMINAL_EVENTS = new Map([
  ["request.completed", "completed"],
  ["stream.completed", "completed"],
  ["request.error", "error"],
  ["stream.error", "error"],
  ["combo.all_failed", "error"],
]);

// Deliberately deny by key at every depth. Values under these keys can contain
// credentials, request payloads, or conversation content even when their parent
// object looks harmless.
const SENSITIVE_KEYS = new Set([
  "authorization",
  "proxyauthorization",
  "apikey",
  "clientapikey",
  "providerapikey",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "cookie",
  "setcookie",
  "headers",
  "requestheaders",
  "responseheaders",
  "request",
  "response",
  "body",
  "requestbody",
  "responsebody",
  "messages",
  "conversation",
  "conversations",
  "content",
  "contents",
  "prompt",
  "systemprompt",
  "customprompt",
  "input",
  "output",
  "credentials",
  "credential",
  "key",
  "accesskey",
  "accesskeyid",
  "secretaccesskey",
  "secret",
  "password",
  "privatekey",
  "clientsecret",
]);

function normalizedKey(key) {
  return String(key).replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

function isSensitiveKey(key) {
  const normalized = normalizedKey(key);
  return SENSITIVE_KEYS.has(normalized)
    || normalized.endsWith("apikey")
    || normalized.endsWith("token")
    || normalized.includes("authorization");
}

function isPlainObject(value) {
  if (!value || typeof value !== "object") return false;
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function sanitizeValue(value, depth, seen) {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.slice(0, MAX_METADATA_STRING_LENGTH);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "bigint") return String(value);
  if (depth > MAX_METADATA_DEPTH || !value || typeof value !== "object") return undefined;
  if (seen.has(value)) return undefined;

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const result = [];
      for (const item of value) {
        const sanitized = sanitizeValue(item, depth + 1, seen);
        if (sanitized !== undefined) result.push(sanitized);
      }
      return result;
    }

    if (!isPlainObject(value)) return undefined;
    const result = {};
    for (const key of Object.keys(value)) {
      if (isSensitiveKey(key) || key === "__proto__" || key === "prototype" || key === "constructor") continue;
      let sanitized;
      try {
        sanitized = sanitizeValue(value[key], depth + 1, seen);
      } catch {
        // Getters on otherwise plain objects must not be able to break routing.
        continue;
      }
      if (sanitized !== undefined) result[key] = sanitized;
    }
    return result;
  } catch {
    return undefined;
  } finally {
    seen.delete(value);
  }
}

function sanitizeMetadata(metadata) {
  if (!isPlainObject(metadata)) return {};
  return sanitizeValue(metadata, 0, new WeakSet()) || {};
}

if (!globalThis._routingTrace) {
  globalThis._routingTrace = {
    storage: new AsyncLocalStorage(),
    traces: new Map(),
    requestTraces: new Map(),
    traceSequence: 0,
    emitter: new EventEmitter(),
  };
}

const state = globalThis._routingTrace;
state.emitter.setMaxListeners(100);

export const routingTraceEmitter = state.emitter;

function cloneMetadata(metadata) {
  return sanitizeValue(metadata, 0, new WeakSet()) || {};
}

function serializeTrace(trace) {
  if (!trace) return null;
  return {
    id: trace.id,
    requestIds: [...trace.requestIds],
    clientModel: trace.clientModel,
    comboName: trace.comboName,
    strategy: trace.strategy,
    effectiveStrategy: trace.effectiveStrategy,
    isCombo: trace.isCombo,
    status: trace.status,
    startedAt: trace.startedAt,
    updatedAt: trace.updatedAt,
    endedAt: trace.endedAt,
    events: trace.events.map((event) => ({
      id: event.id,
      timestamp: event.timestamp,
      type: event.type,
      label: event.label,
      metadata: cloneMetadata(event.metadata),
    })),
  };
}

function removeTrace(traceId) {
  const trace = state.traces.get(traceId);
  if (!trace) return;
  state.traces.delete(traceId);
  for (const requestId of trace.requestIds) {
    if (state.requestTraces.get(requestId) === traceId) state.requestTraces.delete(requestId);
  }
}

function pruneTraces(now = Date.now()) {
  for (const trace of state.traces.values()) {
    if (now - trace.updatedAt > TRACE_RETENTION_MS) removeTrace(trace.id);
  }
  while (state.traces.size > MAX_TRACES) {
    removeTrace(state.traces.keys().next().value);
  }
}

function emitUpdate(trace) {
  try {
    state.emitter.emit("update", serializeTrace(trace));
  } catch {
    // Observability listeners must never affect the request being traced.
  }
}

function currentTrace() {
  const traceId = state.storage.getStore();
  return typeof traceId === "string" ? state.traces.get(traceId) || null : null;
}

function applyTraceMetadata(trace, metadata) {
  const sanitized = sanitizeMetadata(metadata);
  for (const [key, value] of Object.entries(sanitized)) {
    const valid = value === null || typeof value === "string" || (key === "isCombo" && typeof value === "boolean");
    if (TRACE_FIELDS.has(key) && valid) trace[key] = value;
  }
  if (sanitized.strategy !== undefined && sanitized.effectiveStrategy === undefined && trace.effectiveStrategy === null) {
    trace.effectiveStrategy = trace.strategy;
  }
}

export function withRoutingTrace(metadata, callback) {
  if (typeof callback !== "function") throw new TypeError("callback must be a function");
  pruneTraces();

  const now = Date.now();
  const trace = {
    id: `trace_${randomUUID()}`,
    requestIds: [],
    clientModel: null,
    comboName: null,
    strategy: null,
    effectiveStrategy: null,
    isCombo: null,
    status: "active",
    startedAt: now,
    updatedAt: now,
    endedAt: null,
    events: [],
    sequence: ++state.traceSequence,
  };
  applyTraceMetadata(trace, metadata);
  state.traces.set(trace.id, trace);
  pruneTraces(now);
  emitUpdate(trace);

  return state.storage.run(trace.id, callback);
}

export function updateRoutingTrace(metadata) {
  const trace = currentTrace();
  if (!trace) return null;
  applyTraceMetadata(trace, metadata);
  trace.updatedAt = Date.now();
  emitUpdate(trace);
  return trace.id;
}

export function recordRoutingEvent(type, label, metadata = {}) {
  const trace = currentTrace();
  if (!trace || typeof type !== "string" || !type) return null;

  const now = Date.now();
  const event = {
    id: trace.events.length + 1,
    timestamp: now,
    type: type.slice(0, 128),
    label: typeof label === "string" ? label.slice(0, MAX_METADATA_STRING_LENGTH) : "",
    metadata: sanitizeMetadata(metadata),
  };
  trace.events.push(event);
  trace.updatedAt = now;

  const terminalStatus = TERMINAL_EVENTS.get(type);
  if (terminalStatus) {
    trace.status = terminalStatus;
    trace.endedAt = now;
  }

  emitUpdate(trace);
  return { ...event, metadata: cloneMetadata(event.metadata) };
}

export function attachMonitoredRequest(requestId, metadata = {}) {
  const trace = currentTrace();
  if (!trace || typeof requestId !== "string" || !requestId.trim()) return null;

  const normalizedRequestId = requestId.trim();
  const previousTraceId = state.requestTraces.get(normalizedRequestId);
  if (previousTraceId && previousTraceId !== trace.id) {
    const previousTrace = state.traces.get(previousTraceId);
    if (previousTrace) previousTrace.requestIds = previousTrace.requestIds.filter((id) => id !== normalizedRequestId);
  }

  if (!trace.requestIds.includes(normalizedRequestId)) trace.requestIds.push(normalizedRequestId);
  state.requestTraces.set(normalizedRequestId, trace.id);
  recordRoutingEvent("request.monitored", "Monitored request attached", {
    ...sanitizeMetadata(metadata),
    requestId: normalizedRequestId,
  });
  return trace.id;
}

export function getRoutingTraceById(id) {
  pruneTraces();
  return serializeTrace(typeof id === "string" ? state.traces.get(id) : null);
}

export function getRoutingTraceByRequestId(requestId) {
  pruneTraces();
  const traceId = typeof requestId === "string" ? state.requestTraces.get(requestId) : null;
  return serializeTrace(traceId ? state.traces.get(traceId) : null);
}

export function getTraceIdForRequest(requestId) {
  pruneTraces();
  return typeof requestId === "string" ? state.requestTraces.get(requestId) || null : null;
}

export function listRoutingTraces(limit = DEFAULT_LIST_LIMIT) {
  pruneTraces();
  const numericLimit = Number(limit);
  const normalizedLimit = Number.isFinite(numericLimit)
    ? Math.min(MAX_TRACES, Math.max(0, Math.floor(numericLimit)))
    : DEFAULT_LIST_LIMIT;

  return Array.from(state.traces.values())
    .sort((a, b) => b.updatedAt - a.updatedAt || b.startedAt - a.startedAt || b.sequence - a.sequence)
    .slice(0, normalizedLimit)
    .map(serializeTrace);
}
