import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  emptyHistogram,
  recordLatency,
  mergeHistograms,
  percentileFromHistogram,
} from "../../open-sse/services/latencyHistogram.js";
import {
  canExecute,
  getCircuitState,
  recordCircuitFailure,
  recordCircuitSuccess,
  resetCircuit,
  CIRCUIT_STATES,
} from "../../open-sse/services/circuitBreaker.js";
import {
  isModelAllowedForConnection,
  recordConnectionLatency,
  recordConnectionUse,
  selectByStrategy,
  resetSelectionTelemetry,
} from "../../open-sse/services/selectionStrategies.js";
import { getComboUsage } from "../../src/lib/comboUsage.js";
import { sanitizeCsvCell } from "../../src/lib/db/repos/analyticsV2Repo.js";

describe("latencyHistogram", () => {
  it("computes p50/p95/p99 and merges histograms", () => {
    let h1 = emptyHistogram();
    for (const ms of [40, 80, 150, 300, 450]) h1 = recordLatency(h1, ms);
    let h2 = emptyHistogram();
    for (const ms of [1200, 2500, 5000, 7500, 20000]) h2 = recordLatency(h2, ms);
    const merged = mergeHistograms(h1, h2);
    expect(percentileFromHistogram(merged, 50)).toBe(500);
    expect(percentileFromHistogram(merged, 95)).toBe(30000);
    expect(percentileFromHistogram(merged, 99)).toBe(30000);
  });
});

describe("circuitBreaker", () => {
  beforeEach(() => resetCircuit());

  it("transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED", () => {
    const key = "conn-1";
    const cfg = { failureThreshold: 2, windowMs: 10000, openDurationMs: 5000, halfOpenMaxProbes: 1 };
    const t0 = 1_000_000;
    expect(getCircuitState(key, t0)).toBe(CIRCUIT_STATES.CLOSED);
    expect(canExecute(key, cfg, t0)).toBe(true);
    recordCircuitFailure(key, cfg, t0);
    expect(getCircuitState(key, t0 + 10)).toBe(CIRCUIT_STATES.CLOSED);
    recordCircuitFailure(key, cfg, t0 + 20);
    expect(getCircuitState(key, t0 + 30)).toBe(CIRCUIT_STATES.OPEN);
    expect(canExecute(key, cfg, t0 + 30)).toBe(false);

    // After open duration elapses (max jitter +20% => 6000ms)
    expect(canExecute(key, cfg, t0 + 7000)).toBe(true);
    expect(getCircuitState(key, t0 + 7000)).toBe(CIRCUIT_STATES.HALF_OPEN);
    expect(canExecute(key, cfg, t0 + 7001)).toBe(false);

    recordCircuitSuccess(key);
    expect(getCircuitState(key, t0 + 7002)).toBe(CIRCUIT_STATES.CLOSED);
  });
});

describe("selectionStrategies", () => {
  beforeEach(() => resetSelectionTelemetry());

  it("filters models with glob/negation patterns", () => {
    const conn = { enabledModels: ["claude-*-sonnet*", "!*-preview"], disabledModels: ["legacy-*"] };
    expect(isModelAllowedForConnection(conn, "claude-3-sonnet")).toBe(true);
    expect(isModelAllowedForConnection(conn, "claude-3-sonnet-preview")).toBe(false);
    expect(isModelAllowedForConnection(conn, "legacy-model")).toBe(false);
    expect(isModelAllowedForConnection(conn, "gpt-4o")).toBe(false);
  });

  it("selects by lowest-latency-ewma, least-used, quota-aware, cost-aware, weighted-rr", () => {
    const c1 = { id: "a", weight: 1, costTier: "metered", quotaRemainingPct: 20 };
    const c2 = { id: "b", weight: 3, costTier: "free", quotaRemainingPct: 90 };

    recordConnectionLatency("a", "m1", { ttftMs: 900 });
    recordConnectionLatency("b", "m1", { ttftMs: 120 });
    expect(selectByStrategy([c1, c2], "lowest-latency-ewma", { model: "m1", stream: true }).id).toBe("b");

    recordConnectionUse("a");
    recordConnectionUse("a");
    expect(selectByStrategy([c1, c2], "least-used").id).toBe("b");
    expect(selectByStrategy([c1, c2], "quota-aware", { model: "m1" }).id).toBe("b");
    expect(selectByStrategy([c1, c2], "cost-aware").id).toBe("b");

    const picks = [0, 1, 2, 3].map(() => selectByStrategy([c1, c2], "weighted-rr", { provider: "p" }).id);
    expect(picks.filter((x) => x === "b")).toHaveLength(3);
    expect(picks.filter((x) => x === "a")).toHaveLength(1);
  });
});

describe("comboUsage exact attribution & CSV sanitization", () => {
  it("prefers exact stats.byCombo over heuristic byModel", () => {
    const stats = {
      byCombo: {
        "combo-a": { requests: 10, promptTokens: 100, completionTokens: 50, cost: 0.5, lastUsed: "2026-01-01" },
        "combo-b": { requests: 2, promptTokens: 20, completionTokens: 10, cost: 0.1, lastUsed: "2026-01-02" },
      },
      byModel: {
        "gpt-4 (openai)": { rawModel: "gpt-4", provider: "openai", requests: 12, promptTokens: 120, completionTokens: 60, cost: 0.6 },
      },
    };
    expect(getComboUsage(stats, { name: "combo-a", models: ["openai/gpt-4"] }).requests).toBe(10);
    expect(getComboUsage(stats, { name: "combo-b", models: ["openai/gpt-4"] }).requests).toBe(2);
  });

  it("neutralizes CSV formula injection", () => {
    expect(sanitizeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell("plain")).toBe("plain");
  });
});

describe("Schema v4 rollup, error persistence, and raw key scrub", () => {
  let tempDir;
  const origDir = process.env.DATA_DIR;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "HydraROUTER-v4-"));
    process.env.DATA_DIR = tempDir;
    delete global._dbAdapter;
    vi.resetModules();
  });

  afterEach(() => {
    try { global._dbAdapter?.instance?.close?.(); } catch {}
    delete global._dbAdapter;
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    if (origDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = origDir;
  });

  it("persists 429 error with 0 tokens, combo attribution, budgets, and v2 summary", async () => {
    const db = await import("@/lib/db/index.js");
    await db.initDb();
    const secretKey = "sk-super-secret-value-999999";

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4o",
      connectionId: "conn-1",
      apiKey: secretKey,
      comboName: "prod-fast",
      strategy: "weighted-rr",
      status: "error",
      statusCode: 429,
      errorType: "rate_limit",
      attemptCount: 2,
      failoverFrom: "anthropic/claude",
      ttftMs: 180,
      latencyMs: 1200,
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
    });

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4o",
      connectionId: "conn-1",
      apiKey: secretKey,
      comboName: "prod-fast",
      status: "ok",
      statusCode: 200,
      ttftMs: 250,
      latencyMs: 900,
      tokens: { prompt_tokens: 100, completion_tokens: 50, cached_tokens: 40 },
    });

    const summary = await db.getUsageSummaryV2({ period: "24h" });
    expect(summary.requests).toBe(2);
    expect(summary.errorCount).toBe(1);
    expect(summary.rateLimit429Count).toBe(1);
    expect(summary.failoverCount).toBe(1);
    expect(summary.ttftP50).toBe(180);
    expect(summary.latencyP95).toBeGreaterThanOrEqual(1000);

    const breakdown = await db.getUsageBreakdownV2({ period: "24h", groupBy: "combo" });
    expect(breakdown.items[0].key).toBe("prod-fast");
    expect(breakdown.items[0].requests).toBe(2);

    const heatmap = await db.getUsageHeatmapV2({ period: "24h", metric: "requests" });
    expect(heatmap.matrix).toHaveLength(7);
    expect(heatmap.matrix[0]).toHaveLength(24);
    expect(heatmap.max).toBe(2);

    const rows = await db.exportUsageRowsV2({ period: "24h" });
    expect(JSON.stringify(rows)).not.toContain(secretKey);

    const budget = await db.upsertBudget({
      scopeType: "provider", scopeId: "openai", period: "monthly", limitUsd: 10, warnPct: 80, action: "warn",
    });
    const util = await db.getBudgetUtilization();
    expect(util.some((b) => b.id === budget.id)).toBe(true);
  });

  it("scrubs legacy raw API keys when migrating to schema v4", async () => {
    const { getAdapter } = await import("@/lib/db/driver.js");
    const db = await getAdapter();
    const rawKey = "sk-legacy-leak-1234567890";
    db.run(
      `INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens, cost, status, tokens, meta)
       VALUES(?, 'openai', 'gpt-4', ?, 10, 5, 0, 'ok', '{}', '{}')`,
      [new Date().toISOString(), rawKey]
    );
    db.run(
      `INSERT OR REPLACE INTO usageDaily(dateKey, data) VALUES('2026-01-01', ?)`,
      [JSON.stringify({ requests: 1, byApiKey: { [`${rawKey}|gpt-4|openai`]: { requests: 1, apiKey: rawKey, rawModel: "gpt-4", provider: "openai" } } })]
    );
    db.run(`UPDATE _meta SET value = '1' WHERE key = 'schemaVersion'`);
    db.close?.();

    delete global._dbAdapter;
    vi.resetModules();
    const { getAdapter: getAdapter2 } = await import("@/lib/db/driver.js");
    const db2 = await getAdapter2();
    const histRows = db2.all(`SELECT apiKey, apiKeyId, apiKeyMasked FROM usageHistory`);
    expect(JSON.stringify(histRows)).not.toContain(rawKey);
    expect(histRows[0].apiKeyId).toMatch(/^sha256_/);
    const dayRow = db2.get(`SELECT data FROM usageDaily WHERE dateKey = '2026-01-01'`);
    expect(dayRow.data).not.toContain(rawKey);
  });
});
