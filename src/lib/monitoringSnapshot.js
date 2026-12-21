// Builds the real-time monitoring snapshot consumed by the dashboard.
//
// The in-memory monitor only knows the raw request. This module joins it with
// the `apiKeys` table so the UI can show real key information (name, active
// state, creation date, access restrictions) instead of a bare masked string.
//
// Ordering contract used by the dashboard:
//   1. groups that have at least one `active` request come first;
//   2. inside a group, `active` requests come first;
//   3. everything else is ordered by arrival time (newest first) — the order
//      in which the requests entered the monitor.
import { getActiveRequests } from "./requestMonitor.js";
import { getApiKeys } from "./db/repos/apiKeysRepo.js";
import { getRoutingTraceByRequestId } from "./routingTrace.js";

const KEY_CACHE_TTL_MS = 5000;
const LOCAL_GROUP_ID = "local";

if (!global._monitoringKeyCache) {
  global._monitoringKeyCache = { ts: 0, map: new Map() };
}
const keyCache = global._monitoringKeyCache;

export function maskApiKey(key) {
  if (!key || typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 12) return trimmed.charAt(0) + "***";
  return trimmed.slice(0, 8) + "***" + trimmed.slice(-4);
}

async function getKeyMetaMap() {
  if (Date.now() - keyCache.ts < KEY_CACHE_TTL_MS) return keyCache.map;
  const map = new Map();
  try {
    const keys = await getApiKeys();
    for (const key of keys) {
      if (key?.key) map.set(key.key.trim(), key);
    }
  } catch {}
  keyCache.ts = Date.now();
  keyCache.map = map;
  return map;
}

function extractDecisionInfo(trace) {
  const events = Array.isArray(trace?.events) ? trace.events : [];
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event?.type !== "combo.smart.selection" && event?.type !== "combo.smart.switch") continue;
    const meta = event.metadata || {};
    return {
      decisionUsed: true,
      decisionModel: typeof meta.decisionModel === "string" ? meta.decisionModel : null,
      decisionChoice: typeof meta.model === "string" ? meta.model : null,
      decisionConfidence: typeof meta.confidence === "number" ? meta.confidence : null,
    };
  }
  return null;
}

function serializeRequest(req) {
  const trace = getRoutingTraceByRequestId(req.id);
  const decision = extractDecisionInfo(trace);
  return {
    id: req.id,
    traceId: trace?.id || null,
    clientModel: req.clientModel,
    provider: req.provider,
    providerModel: req.providerModel,
    providerKeyName: req.providerKeyName || null,
    comboName: trace?.comboName || null,
    strategy: trace?.strategy || null,
    effectiveStrategy: trace?.effectiveStrategy || trace?.strategy || null,
    isCombo: trace?.isCombo === true,
    decisionUsed: decision?.decisionUsed === true,
    decisionModel: decision?.decisionModel || null,
    decisionChoice: decision?.decisionChoice || null,
    decisionConfidence: decision?.decisionConfidence ?? null,
    exitIp: req.exitIp || null,
    exitVia: req.exitVia || null,
    status: req.status,
    hasResponded: req.hasResponded,
    hasStreamStarted: req.hasStreamStarted,
    isThinking: req.isThinking,
    thinkingStartTime: req.thinkingStartTime || null,
    thinkingDurationMs: req.thinkingDurationMs,
    startTime: req.startTime,
    respondedAt: req.respondedAt || null,
    endTime: req.endTime,
    error: req.error,
    manualRerouted: !!req.manualRerouted,
    targetModel: req.targetModel || null,
    streamContent: req.streamContent || "",
    streamThinking: req.streamThinking || "",
    streamContentChars: req.streamContentChars || 0,
    streamThinkingChars: req.streamThinkingChars || 0,
    streamTruncated: !!req.streamTruncated,
  };
}

function resolveGroup(req, metaMap) {
  const clientKey = typeof req.clientApiKey === "string" ? req.clientApiKey.trim() : "";
  const record = clientKey ? metaMap.get(clientKey) || null : null;

  if (record) {
    return {
      id: record.id,
      name: record.name || record.id,
      maskedKey: maskApiKey(record.key),
      known: true,
      isActive: record.isActive,
      createdAt: record.createdAt || null,
      restricted: !!record.access?.restricted,
      allowedCount: record.access?.allow?.length || 0,
      fallbackLabel: req.keyName || null,
    };
  }

  if (clientKey) {
    return {
      id: `raw:${clientKey.slice(0, 12)}`,
      name: req.keyName || maskedClientLabel(clientKey),
      maskedKey: maskApiKey(clientKey),
      known: false,
      isActive: null,
      createdAt: null,
      restricted: false,
      allowedCount: 0,
      fallbackLabel: req.keyName || null,
    };
  }

  return {
    id: LOCAL_GROUP_ID,
    name: req.keyName && req.keyName !== "local" ? req.keyName : "Local (No API Key)",
    maskedKey: null,
    known: false,
    isActive: null,
    createdAt: null,
    restricted: false,
    allowedCount: 0,
    fallbackLabel: req.keyName || null,
  };
}

function maskedClientLabel(clientKey) {
  const masked = maskApiKey(clientKey);
  return masked || "Unknown Key";
}

export async function buildMonitoringSnapshot() {
  const metaMap = await getKeyMetaMap();
  const requests = getActiveRequests();
  const groups = new Map();

  for (const req of requests) {
    const meta = resolveGroup(req, metaMap);
    let group = groups.get(meta.id);
    if (!group) {
      group = { ...meta, requests: [], activeCount: 0, errorCount: 0, completedCount: 0, latestStartTime: 0 };
      groups.set(meta.id, group);
    }
    group.requests.push(serializeRequest(req));
    if (req.status === "active") group.activeCount += 1;
    else if (req.status === "error") group.errorCount += 1;
    else group.completedCount += 1;
    if ((req.startTime || 0) > group.latestStartTime) group.latestStartTime = req.startTime || 0;
  }

  const list = Array.from(groups.values());

  for (const group of list) {
    group.requests.sort((a, b) => {
      const aActive = a.status === "active" ? 0 : 1;
      const bActive = b.status === "active" ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return (b.startTime || 0) - (a.startTime || 0);
    });
  }

  list.sort((a, b) => {
    const aActive = a.activeCount > 0 ? 0 : 1;
    const bActive = b.activeCount > 0 ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return (b.latestStartTime || 0) - (a.latestStartTime || 0);
  });

  const totals = list.reduce(
    (acc, group) => {
      acc.total += group.requests.length;
      acc.active += group.activeCount;
      acc.error += group.errorCount;
      acc.completed += group.completedCount;
      return acc;
    },
    { total: 0, active: 0, error: 0, completed: 0 }
  );

  return {
    keys: list,
    totals: {
      keys: list.length,
      ...totals,
    },
    generatedAt: Date.now(),
  };
}
