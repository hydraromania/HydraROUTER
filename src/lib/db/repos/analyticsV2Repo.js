import { randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import {
  emptyHistogram,
  recordLatency,
  mergeHistograms,
  percentileFromHistogram,
} from "open-sse/services/latencyHistogram.js";
import { USAGE_ENDPOINT_FALLBACK } from "open-sse/config/usageConstants.js";

const PERIOD_MS = {
  "24h": 86400000,
  "7d": 7 * 86400000,
  "30d": 30 * 86400000,
  "60d": 60 * 86400000,
  "90d": 90 * 86400000,
};

function toHourBucket(timestamp) {
  const d = timestamp ? new Date(timestamp) : new Date();
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString().replace(".000Z", "Z");
}

function resolveRange({ from, to, period = "7d" } = {}) {
  const now = new Date();
  if (from || to) {
    const start = from ? new Date(from) : new Date(now.getTime() - PERIOD_MS["7d"]);
    const end = to ? new Date(to) : now;
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return { fromIso: start.toISOString(), toIso: end.toISOString(), spanMs: Math.max(1000, end - start) };
    }
  }
  if (period === "all") {
    return { fromIso: "1970-01-01T00:00:00.000Z", toIso: now.toISOString(), spanMs: 30 * 86400000 };
  }
  const spanMs = PERIOD_MS[period] || PERIOD_MS["7d"];
  return { fromIso: new Date(now.getTime() - spanMs).toISOString(), toIso: now.toISOString(), spanMs };
}

function buildWhere(filters = {}, tsCol = "timestamp") {
  const conds = [];
  const params = [];
  if (filters.fromIso) { conds.push(`${tsCol} >= ?`); params.push(filters.fromIso); }
  if (filters.toIso) { conds.push(`${tsCol} <= ?`); params.push(filters.toIso); }
  if (filters.provider) { conds.push(`provider = ?`); params.push(filters.provider); }
  if (filters.model) { conds.push(`model = ?`); params.push(filters.model); }
  if (filters.apiKeyId) { conds.push(`apiKeyId = ?`); params.push(filters.apiKeyId); }
  if (filters.combo) { conds.push(`comboName = ?`); params.push(filters.combo); }
  if (filters.status && tsCol === "timestamp") { conds.push(`status = ?`); params.push(filters.status); }
  return { where: conds.length ? `WHERE ${conds.join(" AND ")}` : "", params };
}

function pctDelta(current, previous) {
  if (!previous) return current > 0 ? 100 : 0;
  return ((current - previous) / previous) * 100;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

// Atomic hourly rollup upsert — called inside saveRequestUsage transaction.
export function upsertHourlyRollup(db, entry) {
  const bucketStart = toHourBucket(entry.timestamp);
  const provider = entry.provider || "unknown";
  const model = entry.model || "unknown";
  const connectionId = entry.connectionId || "";
  const apiKeyId = entry.apiKeyId || "local";
  const comboName = entry.comboName || "";
  const endpoint = entry.endpoint || USAGE_ENDPOINT_FALLBACK;

  const statusCode = Number(entry.statusCode) || 0;
  const isError = entry.status && entry.status !== "ok" && entry.status !== "success" || statusCode >= 400;
  const is429 = statusCode === 429 || entry.errorType === "rate_limit";
  const isFailover = Boolean(entry.failoverFrom) || (Number(entry.attemptCount) || 1) > 1;
  const isEmptyStream = entry.errorType === "empty_stream";

  const ttftMs = Number(entry.ttftMs) > 0 ? Math.round(Number(entry.ttftMs)) : 0;
  const latencyMs = Number(entry.latencyMs) > 0 ? Math.round(Number(entry.latencyMs)) : 0;

  const existing = db.get(
    `SELECT latencyBuckets FROM usageRollupHourly
     WHERE bucketStart = ? AND provider = ? AND model = ? AND connectionId = ? AND apiKeyId = ? AND comboName = ? AND endpoint = ?`,
    [bucketStart, provider, model, connectionId, apiKeyId, comboName, endpoint]
  );

  const prevHist = existing ? parseJson(existing.latencyBuckets, null) : emptyHistogram();
  const nextHist = latencyMs > 0 ? recordLatency(prevHist, latencyMs) : (prevHist || emptyHistogram());

  db.run(
    `INSERT INTO usageRollupHourly(
      bucketStart, provider, model, connectionId, apiKeyId, comboName, endpoint,
      requests, errorCount, rateLimit429Count, failoverCount, emptyStreamCount,
      promptTokens, completionTokens, cachedTokens, reasoningTokens, rtkSavedTokens,
      costUsd, cacheSavedUsd, ttftSumMs, ttftCount, latencySumMs, latencyCount, latencyBuckets
    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(bucketStart, provider, model, connectionId, apiKeyId, comboName, endpoint) DO UPDATE SET
      requests = requests + excluded.requests,
      errorCount = errorCount + excluded.errorCount,
      rateLimit429Count = rateLimit429Count + excluded.rateLimit429Count,
      failoverCount = failoverCount + excluded.failoverCount,
      emptyStreamCount = emptyStreamCount + excluded.emptyStreamCount,
      promptTokens = promptTokens + excluded.promptTokens,
      completionTokens = completionTokens + excluded.completionTokens,
      cachedTokens = cachedTokens + excluded.cachedTokens,
      reasoningTokens = reasoningTokens + excluded.reasoningTokens,
      rtkSavedTokens = rtkSavedTokens + excluded.rtkSavedTokens,
      costUsd = costUsd + excluded.costUsd,
      cacheSavedUsd = cacheSavedUsd + excluded.cacheSavedUsd,
      ttftSumMs = ttftSumMs + excluded.ttftSumMs,
      ttftCount = ttftCount + excluded.ttftCount,
      latencySumMs = latencySumMs + excluded.latencySumMs,
      latencyCount = latencyCount + excluded.latencyCount,
      latencyBuckets = excluded.latencyBuckets`,
    [
      bucketStart, provider, model, connectionId, apiKeyId, comboName, endpoint,
      1, isError ? 1 : 0, is429 ? 1 : 0, isFailover ? 1 : 0, isEmptyStream ? 1 : 0,
      entry.promptTokens || 0, entry.completionTokens || 0, entry.cachedTokens || 0,
      entry.reasoningTokens || 0, entry.rtkSavedTokens || 0,
      entry.cost || 0, entry.cacheSavedUsd || 0,
      ttftMs, ttftMs > 0 ? 1 : 0, latencyMs, latencyMs > 0 ? 1 : 0,
      stringifyJson(nextHist),
    ]
  );
}

function aggregateRollupWindow(db, filters) {
  const { where, params } = buildWhere(filters, "bucketStart");
  const rows = db.all(
    `SELECT requests, errorCount, rateLimit429Count, failoverCount, emptyStreamCount,
            promptTokens, completionTokens, cachedTokens, reasoningTokens, rtkSavedTokens,
            costUsd, cacheSavedUsd, ttftSumMs, ttftCount, latencySumMs, latencyCount, latencyBuckets
     FROM usageRollupHourly ${where}`,
    params
  );

  const out = {
    requests: 0, errorCount: 0, rateLimit429Count: 0, failoverCount: 0, emptyStreamCount: 0,
    promptTokens: 0, completionTokens: 0, cachedTokens: 0, reasoningTokens: 0, rtkSavedTokens: 0,
    costUsd: 0, cacheSavedUsd: 0, ttftSumMs: 0, ttftCount: 0, latencySumMs: 0, latencyCount: 0,
  };
  let hist = emptyHistogram();
  for (const r of rows) {
    out.requests += r.requests || 0;
    out.errorCount += r.errorCount || 0;
    out.rateLimit429Count += r.rateLimit429Count || 0;
    out.failoverCount += r.failoverCount || 0;
    out.emptyStreamCount += r.emptyStreamCount || 0;
    out.promptTokens += r.promptTokens || 0;
    out.completionTokens += r.completionTokens || 0;
    out.cachedTokens += r.cachedTokens || 0;
    out.reasoningTokens += r.reasoningTokens || 0;
    out.rtkSavedTokens += r.rtkSavedTokens || 0;
    out.costUsd += r.costUsd || 0;
    out.cacheSavedUsd += r.cacheSavedUsd || 0;
    out.ttftSumMs += r.ttftSumMs || 0;
    out.ttftCount += r.ttftCount || 0;
    out.latencySumMs += r.latencySumMs || 0;
    out.latencyCount += r.latencyCount || 0;
    if (r.latencyBuckets) hist = mergeHistograms(hist, parseJson(r.latencyBuckets, null));
  }
  return { ...out, hist };
}

export async function getUsageSummaryV2(params = {}) {
  const db = await getAdapter();
  const range = resolveRange(params);
  const currentFilter = { ...params, fromIso: toHourBucket(range.fromIso), toIso: toHourBucket(range.toIso) };
  const prevFrom = new Date(new Date(range.fromIso).getTime() - range.spanMs).toISOString();
  const prevFilter = { ...params, fromIso: toHourBucket(prevFrom), toIso: toHourBucket(range.fromIso) };

  const cur = aggregateRollupWindow(db, currentFilter);
  const prev = aggregateRollupWindow(db, prevFilter);

  // Pull TTFT samples from usageHistory for accurate separated ttftP50/ttftP95.
  // ponytail: caps scan to 5000 most recent rows; add ttftBuckets column to rollup if traffic exceeds that.
  const histWhere = buildWhere({ ...params, fromIso: range.fromIso, toIso: range.toIso }, "timestamp");
  const ttftRows = db.all(
    `SELECT ttftMs, latencyMs, completionTokens FROM usageHistory ${histWhere.where} ORDER BY id DESC LIMIT 5000`,
    histWhere.params
  );
  const ttftSamples = [];
  const tpsSamples = [];
  for (const r of ttftRows) {
    if (r.ttftMs > 0) ttftSamples.push(r.ttftMs);
    if (r.latencyMs > 0 && r.completionTokens > 0) tpsSamples.push(r.completionTokens / (r.latencyMs / 1000));
  }

  const days = Math.max(1 / 24, range.spanMs / 86400000);
  const projectedMonthlyCostUsd = (cur.costUsd / days) * 30;
  const errorRate = cur.requests > 0 ? (cur.errorCount / cur.requests) * 100 : 0;
  const rate429Pct = cur.requests > 0 ? (cur.rateLimit429Count / cur.requests) * 100 : 0;
  const failoverRecovered = Math.max(0, cur.failoverCount - cur.errorCount);
  const failoverRecoveryRate = cur.failoverCount > 0 ? (failoverRecovered / cur.failoverCount) * 100 : 100;
  const cacheHitPct = cur.promptTokens > 0 ? (cur.cachedTokens / cur.promptTokens) * 100 : 0;
  const avgTps = tpsSamples.length ? tpsSamples.reduce((a, b) => a + b, 0) / tpsSamples.length : null;

  return {
    period: params.period || "7d",
    from: range.fromIso,
    to: range.toIso,
    requests: cur.requests,
    errorCount: cur.errorCount,
    rateLimit429Count: cur.rateLimit429Count,
    failoverCount: cur.failoverCount,
    emptyStreamCount: cur.emptyStreamCount,
    promptTokens: cur.promptTokens,
    completionTokens: cur.completionTokens,
    cachedTokens: cur.cachedTokens,
    reasoningTokens: cur.reasoningTokens,
    rtkSavedTokens: cur.rtkSavedTokens,
    costUsd: cur.costUsd,
    cacheSavedUsd: cur.cacheSavedUsd,
    errorRate,
    rate429Pct,
    failoverRecoveryRate,
    cacheHitPct,
    ttftP50: percentile(ttftSamples, 50),
    ttftP95: percentile(ttftSamples, 95),
    latencyP50: percentileFromHistogram(cur.hist, 50),
    latencyP95: percentileFromHistogram(cur.hist, 95),
    latencyP99: percentileFromHistogram(cur.hist, 99),
    avgTps: avgTps != null ? Number(avgTps.toFixed(2)) : null,
    projectedMonthlyCostUsd,
    prevPeriod: {
      requests: prev.requests,
      costUsd: prev.costUsd,
      errorCount: prev.errorCount,
      requestsDeltaPct: pctDelta(cur.requests, prev.requests),
      costDeltaPct: pctDelta(cur.costUsd, prev.costUsd),
      errorDeltaPct: pctDelta(cur.errorCount, prev.errorCount),
    },
  };
}

export async function getUsageTimeseriesV2(params = {}) {
  const db = await getAdapter();
  const range = resolveRange(params);
  const granularity = ["5m", "1h", "1d"].includes(params.granularity) ? params.granularity : "1h";

  if (granularity === "5m") {
    const { where, params: sqlParams } = buildWhere({ ...params, fromIso: range.fromIso, toIso: range.toIso }, "timestamp");
    const rows = db.all(
      `SELECT timestamp, status, statusCode, errorType, failoverFrom, attemptCount, promptTokens, completionTokens, cachedTokens, cost, ttftMs, latencyMs
       FROM usageHistory ${where} ORDER BY timestamp ASC`,
      sqlParams
    );
    const buckets = new Map();
    for (const r of rows) {
      const t = new Date(r.timestamp);
      t.setUTCMinutes(Math.floor(t.getUTCMinutes() / 5) * 5, 0, 0);
      const key = t.toISOString().replace(".000Z", "Z");
      if (!buckets.has(key)) {
        buckets.set(key, { bucket: key, requests: 0, errors: 0, rate429: 0, failovers: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0, _ttft: [], _lat: [] });
      }
      const b = buckets.get(key);
      b.requests += 1;
      if ((r.status && r.status !== "ok" && r.status !== "success") || r.statusCode >= 400) b.errors += 1;
      if (r.statusCode === 429 || r.errorType === "rate_limit") b.rate429 += 1;
      if (r.failoverFrom || (r.attemptCount || 1) > 1) b.failovers += 1;
      b.promptTokens += r.promptTokens || 0;
      b.completionTokens += r.completionTokens || 0;
      b.cachedTokens += r.cachedTokens || 0;
      b.costUsd += r.cost || 0;
      if (r.ttftMs > 0) b._ttft.push(r.ttftMs);
      if (r.latencyMs > 0) b._lat.push(r.latencyMs);
    }
    return [...buckets.values()].map(({ _ttft, _lat, ...rest }) => ({
      ...rest,
      ttftP50: percentile(_ttft, 50),
      ttftP95: percentile(_ttft, 95),
      latencyP95: percentile(_lat, 95),
    }));
  }

  const { where, params: sqlParams } = buildWhere({ ...params, fromIso: toHourBucket(range.fromIso), toIso: toHourBucket(range.toIso) }, "bucketStart");
  const rows = db.all(
    `SELECT bucketStart, requests, errorCount, rateLimit429Count, failoverCount,
            promptTokens, completionTokens, cachedTokens, costUsd, ttftSumMs, ttftCount, latencyBuckets
     FROM usageRollupHourly ${where} ORDER BY bucketStart ASC`,
    sqlParams
  );
  const buckets = new Map();
  for (const r of rows) {
    const key = granularity === "1d" ? `${r.bucketStart.slice(0, 10)}T00:00:00Z` : r.bucketStart;
    if (!buckets.has(key)) {
      buckets.set(key, {
        bucket: key, requests: 0, errors: 0, rate429: 0, failovers: 0,
        promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0,
        _ttftSum: 0, _ttftCount: 0, _hist: emptyHistogram(),
      });
    }
    const b = buckets.get(key);
    b.requests += r.requests || 0;
    b.errors += r.errorCount || 0;
    b.rate429 += r.rateLimit429Count || 0;
    b.failovers += r.failoverCount || 0;
    b.promptTokens += r.promptTokens || 0;
    b.completionTokens += r.completionTokens || 0;
    b.cachedTokens += r.cachedTokens || 0;
    b.costUsd += r.costUsd || 0;
    b._ttftSum += r.ttftSumMs || 0;
    b._ttftCount += r.ttftCount || 0;
    if (r.latencyBuckets) b._hist = mergeHistograms(b._hist, parseJson(r.latencyBuckets, null));
  }

  return [...buckets.values()].map(({ _ttftSum, _ttftCount, _hist, ...rest }) => ({
    ...rest,
    ttftAvg: _ttftCount > 0 ? Math.round(_ttftSum / _ttftCount) : null,
    latencyP50: percentileFromHistogram(_hist, 50),
    latencyP95: percentileFromHistogram(_hist, 95),
    latencyP99: percentileFromHistogram(_hist, 99),
  }));
}

const GROUP_COLUMNS = {
  provider: "provider",
  model: "model",
  connection: "connectionId",
  apiKey: "apiKeyId",
  combo: "comboName",
  endpoint: "endpoint",
  errorType: "errorType",
  statusCode: "statusCode",
};

export async function getUsageBreakdownV2(params = {}) {
  const db = await getAdapter();
  const range = resolveRange(params);
  const groupBy = GROUP_COLUMNS[params.groupBy] ? params.groupBy : "provider";
  const col = GROUP_COLUMNS[groupBy];
  const limit = Math.min(Math.max(1, Number(params.limit) || 50), 200);
  const sortField = ["costUsd", "requests", "errorCount", "tokens"].includes(params.sort) ? params.sort : "costUsd";

  const fromHistory = groupBy === "errorType" || groupBy === "statusCode";
  let rows;
  if (fromHistory) {
    const { where, params: sqlParams } = buildWhere({ ...params, fromIso: range.fromIso, toIso: range.toIso }, "timestamp");
    rows = db.all(
      `SELECT COALESCE(CAST(${col} AS TEXT), 'unknown') AS key,
              COUNT(*) AS requests,
              SUM(CASE WHEN status NOT IN ('ok', 'success') OR statusCode >= 400 THEN 1 ELSE 0 END) AS errorCount,
              SUM(promptTokens) AS promptTokens,
              SUM(completionTokens) AS completionTokens,
              SUM(cachedTokens) AS cachedTokens,
              SUM(cost) AS costUsd
       FROM usageHistory ${where}
       GROUP BY ${col}`,
      sqlParams
    );
  } else {
    const { where, params: sqlParams } = buildWhere({ ...params, fromIso: toHourBucket(range.fromIso), toIso: toHourBucket(range.toIso) }, "bucketStart");
    rows = db.all(
      `SELECT COALESCE(NULLIF(${col}, ''), 'none') AS key,
              SUM(requests) AS requests,
              SUM(errorCount) AS errorCount,
              SUM(rateLimit429Count) AS rateLimit429Count,
              SUM(failoverCount) AS failoverCount,
              SUM(promptTokens) AS promptTokens,
              SUM(completionTokens) AS completionTokens,
              SUM(cachedTokens) AS cachedTokens,
              SUM(costUsd) AS costUsd
       FROM usageRollupHourly ${where}
       GROUP BY ${col}`,
      sqlParams
    );
  }

  const totalCost = rows.reduce((s, r) => s + (r.costUsd || 0), 0);
  const totalRequests = rows.reduce((s, r) => s + (r.requests || 0), 0);

  const items = rows.map((r) => ({
    key: r.key,
    requests: r.requests || 0,
    errorCount: r.errorCount || 0,
    rateLimit429Count: r.rateLimit429Count || 0,
    failoverCount: r.failoverCount || 0,
    promptTokens: r.promptTokens || 0,
    completionTokens: r.completionTokens || 0,
    cachedTokens: r.cachedTokens || 0,
    tokens: (r.promptTokens || 0) + (r.completionTokens || 0),
    costUsd: r.costUsd || 0,
    costSharePct: totalCost > 0 ? ((r.costUsd || 0) / totalCost) * 100 : 0,
    trafficSharePct: totalRequests > 0 ? ((r.requests || 0) / totalRequests) * 100 : 0,
  }));

  items.sort((a, b) => (b[sortField] || 0) - (a[sortField] || 0));
  return { groupBy, totalCost, totalRequests, items: items.slice(0, limit) };
}

export async function getUsageHeatmapV2(params = {}) {
  const db = await getAdapter();
  const range = resolveRange(params);
  const metric = ["requests", "cost", "errors"].includes(params.metric) ? params.metric : "requests";
  const { where, params: sqlParams } = buildWhere({ ...params, fromIso: toHourBucket(range.fromIso), toIso: toHourBucket(range.toIso) }, "bucketStart");
  const rows = db.all(
    `SELECT bucketStart, requests, errorCount, costUsd FROM usageRollupHourly ${where}`,
    sqlParams
  );

  // 7 days (0=Sun..6=Sat) x 24 UTC hours
  const matrix = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let max = 0;
  for (const r of rows) {
    const d = new Date(r.bucketStart);
    if (Number.isNaN(d.getTime())) continue;
    const dow = d.getUTCDay();
    const hour = d.getUTCHours();
    const val = metric === "cost" ? (r.costUsd || 0) : metric === "errors" ? (r.errorCount || 0) : (r.requests || 0);
    matrix[dow][hour] += val;
    if (matrix[dow][hour] > max) max = matrix[dow][hour];
  }
  return { metric, max, matrix };
}

export function sanitizeCsvCell(value) {
  const s = value == null ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function exportUsageRowsV2(params = {}) {
  const db = await getAdapter();
  const range = resolveRange(params);
  const { where, params: sqlParams } = buildWhere({ ...params, fromIso: range.fromIso, toIso: range.toIso }, "timestamp");
  const limit = Math.min(Math.max(1, Number(params.limit) || 10000), 50000);
  // Never select raw apiKey column — only apiKeyId / apiKeyMasked
  return db.all(
    `SELECT timestamp, requestId, provider, model, connectionId, apiKeyId, apiKeyMasked, comboName, strategy,
            endpoint, status, statusCode, errorType, attemptCount, failoverFrom, ttftMs, latencyMs,
            promptTokens, completionTokens, cachedTokens, reasoningTokens, rtkSavedTokens, cost, cacheSavedUsd
     FROM usageHistory ${where} ORDER BY timestamp DESC LIMIT ?`,
    [...sqlParams, limit]
  );
}

// ─── Budgets CRUD ──────────────────────────────────────────────────────────
export async function listBudgets() {
  const db = await getAdapter();
  return db.all(`SELECT * FROM budgets ORDER BY scopeType, scopeId, period`).map((r) => ({
    ...r,
    enabled: r.enabled === 1,
  }));
}

export async function upsertBudget(input) {
  const db = await getAdapter();
  const validScopes = new Set(["global", "provider", "connection", "apiKey"]);
  const validPeriods = new Set(["daily", "monthly"]);
  const validActions = new Set(["warn", "skip", "block"]);
  const scopeType = validScopes.has(input.scopeType) ? input.scopeType : "global";
  const period = validPeriods.has(input.period) ? input.period : "monthly";
  const action = validActions.has(input.action) ? input.action : "warn";
  const limitUsd = Number(input.limitUsd);
  if (!Number.isFinite(limitUsd) || limitUsd < 0) {
    throw new Error("limitUsd must be a non-negative number");
  }
  const id = input.id || randomUUID();
  const scopeId = scopeType === "global" ? "all" : String(input.scopeId || "all");
  const warnPct = Math.min(100, Math.max(1, Number(input.warnPct) || 80));
  const enabled = input.enabled === false ? 0 : 1;
  const updatedAt = new Date().toISOString();

  db.run(
    `INSERT INTO budgets(id, scopeType, scopeId, period, limitUsd, warnPct, action, enabled, updatedAt)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       scopeType = excluded.scopeType,
       scopeId = excluded.scopeId,
       period = excluded.period,
       limitUsd = excluded.limitUsd,
       warnPct = excluded.warnPct,
       action = excluded.action,
       enabled = excluded.enabled,
       updatedAt = excluded.updatedAt`,
    [id, scopeType, scopeId, period, limitUsd, warnPct, action, enabled, updatedAt]
  );
  return { id, scopeType, scopeId, period, limitUsd, warnPct, action, enabled: enabled === 1, updatedAt };
}

export async function deleteBudget(id) {
  const db = await getAdapter();
  db.run(`DELETE FROM budgets WHERE id = ?`, [id]);
}

export async function getBudgetUtilization(now = new Date()) {
  const db = await getAdapter();
  const budgets = await listBudgets();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  return budgets.map((b) => {
    const start = b.period === "daily" ? dayStart : monthStart;
    const conds = ["bucketStart >= ?"];
    const sqlParams = [toHourBucket(start)];
    if (b.scopeType === "provider") { conds.push("provider = ?"); sqlParams.push(b.scopeId); }
    if (b.scopeType === "connection") { conds.push("connectionId = ?"); sqlParams.push(b.scopeId); }
    if (b.scopeType === "apiKey") { conds.push("apiKeyId = ?"); sqlParams.push(b.scopeId); }
    const row = db.get(`SELECT COALESCE(SUM(costUsd), 0) AS spend FROM usageRollupHourly WHERE ${conds.join(" AND ")}`, sqlParams);
    const spendUsd = row?.spend || 0;
    const pct = b.limitUsd > 0 ? (spendUsd / b.limitUsd) * 100 : 0;
    const alert = pct >= 100 ? "exceeded" : pct >= b.warnPct ? "warning" : "ok";
    return { ...b, spendUsd, pct, alert };
  });
}
