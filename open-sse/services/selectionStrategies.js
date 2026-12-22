// Selection strategies for multi-connection provider pools:
// weighted-rr, least-used, lowest-latency-ewma, quota-aware, cost-aware.
const EWMA_ALPHA = 0.25;
const COST_TIER_RANK = { free: 0, subscription: 1, metered: 2 };

function getTelemetry() {
  if (!globalThis.__hydraSelectionTelemetry) {
    globalThis.__hydraSelectionTelemetry = {
      ewmaTtft: new Map(),
      ewmaTotal: new Map(),
      recentCounts: new Map(), // key -> timestamps[]
      inFlight: new Map(),
      weightedCursor: new Map(),
    };
  }
  return globalThis.__hydraSelectionTelemetry;
}

export function recordConnectionLatency(connectionId, model, { ttftMs, totalMs } = {}) {
  if (!connectionId) return;
  const tel = getTelemetry();
  const key = `${connectionId}:${model || "*"}`;
  if (Number(ttftMs) > 0) {
    const prev = tel.ewmaTtft.get(key);
    tel.ewmaTtft.set(key, prev == null ? Number(ttftMs) : prev * (1 - EWMA_ALPHA) + Number(ttftMs) * EWMA_ALPHA);
  }
  if (Number(totalMs) > 0) {
    const prev = tel.ewmaTotal.get(key);
    tel.ewmaTotal.set(key, prev == null ? Number(totalMs) : prev * (1 - EWMA_ALPHA) + Number(totalMs) * EWMA_ALPHA);
  }
}

export function recordConnectionUse(connectionId, now = Date.now()) {
  if (!connectionId) return;
  const tel = getTelemetry();
  const cutoff = now - 5 * 60_000;
  const list = (tel.recentCounts.get(connectionId) || []).filter((ts) => ts >= cutoff);
  list.push(now);
  tel.recentCounts.set(connectionId, list);
}

export function acquireConnectionSlot(connection) {
  const max = Number(connection?.maxConcurrency) || 0;
  if (!connection?.id || max <= 0) return true;
  const tel = getTelemetry();
  const cur = tel.inFlight.get(connection.id) || 0;
  if (cur >= max) return false;
  tel.inFlight.set(connection.id, cur + 1);
  return true;
}

export function releaseConnectionSlot(connectionId) {
  if (!connectionId) return;
  const tel = getTelemetry();
  const cur = tel.inFlight.get(connectionId) || 0;
  if (cur <= 1) tel.inFlight.delete(connectionId);
  else tel.inFlight.set(connectionId, cur - 1);
}

export function matchModelPattern(model, pattern) {
  const m = String(model || "").toLowerCase();
  const p = String(pattern || "").trim().toLowerCase();
  if (!p) return false;
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(m);
}

export function isModelAllowedForConnection(connection, model) {
  if (!model) return true;
  const enabled = Array.isArray(connection?.enabledModels) ? connection.enabledModels : null;
  const disabled = Array.isArray(connection?.disabledModels) ? connection.disabledModels : null;
  if (disabled && disabled.some((pat) => matchModelPattern(model, pat))) return false;
  if (enabled && enabled.length > 0) {
    const positives = enabled.filter((p) => !String(p).trim().startsWith("!"));
    const negatives = enabled.filter((p) => String(p).trim().startsWith("!")).map((p) => String(p).trim().slice(1));
    if (negatives.some((pat) => matchModelPattern(model, pat))) return false;
    if (positives.length > 0 && !positives.some((pat) => matchModelPattern(model, pat))) return false;
  }
  return true;
}

export function selectByStrategy(candidates, strategy, { provider = "default", model = "*", stream = true, quotaRemainingFn = null, now = Date.now() } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const tel = getTelemetry();

  if (strategy === "weighted-rr") {
    const weighted = candidates.map((c) => ({ c, w: Math.max(1, Math.min(100, Number(c.weight) || 10)) }));
    const totalWeight = weighted.reduce((sum, x) => sum + x.w, 0);
    const cursor = tel.weightedCursor.get(provider) || 0;
    const slot = cursor % totalWeight;
    tel.weightedCursor.set(provider, cursor + 1);
    let acc = 0;
    for (const item of weighted) {
      acc += item.w;
      if (slot < acc) return item.c;
    }
    return weighted[0].c;
  }

  if (strategy === "least-used") {
    const cutoff = now - 5 * 60_000;
    return [...candidates].sort((a, b) => {
      const aActive = tel.inFlight.get(a.id) || 0;
      const bActive = tel.inFlight.get(b.id) || 0;
      const aRecent = (tel.recentCounts.get(a.id) || []).filter((ts) => ts >= cutoff).length;
      const bRecent = (tel.recentCounts.get(b.id) || []).filter((ts) => ts >= cutoff).length;
      return (aActive * 10 + aRecent) - (bActive * 10 + bRecent);
    })[0];
  }

  if (strategy === "lowest-latency-ewma") {
    const map = stream ? tel.ewmaTtft : tel.ewmaTotal;
    return [...candidates].sort((a, b) => {
      const la = map.get(`${a.id}:${model}`) ?? map.get(`${a.id}:*`) ?? Number.POSITIVE_INFINITY;
      const lb = map.get(`${b.id}:${model}`) ?? map.get(`${b.id}:*`) ?? Number.POSITIVE_INFINITY;
      return la - lb;
    })[0];
  }

  if (strategy === "quota-aware") {
    return [...candidates].sort((a, b) => {
      const qa = typeof quotaRemainingFn === "function" ? quotaRemainingFn(a, model) : (a.quotaRemainingPct ?? 100);
      const qb = typeof quotaRemainingFn === "function" ? quotaRemainingFn(b, model) : (b.quotaRemainingPct ?? 100);
      return qb - qa;
    })[0];
  }

  if (strategy === "cost-aware") {
    return [...candidates].sort((a, b) => {
      const ra = COST_TIER_RANK[a.costTier] ?? 1;
      const rb = COST_TIER_RANK[b.costTier] ?? 1;
      if (ra !== rb) return ra - rb;
      return (a.priority ?? 999) - (b.priority ?? 999);
    })[0];
  }

  return candidates[0];
}

export function resetSelectionTelemetry() {
  globalThis.__hydraSelectionTelemetry = undefined;
}
