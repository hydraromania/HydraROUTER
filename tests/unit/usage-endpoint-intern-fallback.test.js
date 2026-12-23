import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
let db;
const origDir = process.env.DATA_DIR;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "HydraROUTER-endpoint-"));
  process.env.DATA_DIR = tempDir;
  // The driver caches its adapter on global (survives Next.js hot reload and
  // vi.resetModules) — reset it so each test gets a fresh DB on its own DATA_DIR.
  delete global._dbAdapter;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (origDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = origDir;
});

describe("Usage endpoint INTERN fallback", () => {
  it("records INTERN when the request source cannot be determined", async () => {
    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      status: "ok",
    });

    const hist = await db.getUsageHistory({ provider: "openai" });
    expect(hist).toHaveLength(1);
    expect(hist[0].endpoint).toBe("INTERN");

    const stats = await db.getUsageStats("24h");
    const endpointEntry = Object.values(stats.byEndpoint).find((e) => e.rawModel === "gpt-4");
    expect(endpointEntry).toBeDefined();
    expect(endpointEntry.endpoint).toBe("INTERN");
  });

  it("keeps the known endpoint when the source is determinable", async () => {
    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      endpoint: "/v1/chat/completions",
      status: "ok",
    });

    const hist = await db.getUsageHistory({ provider: "openai" });
    expect(hist[0].endpoint).toBe("/v1/chat/completions");

    const stats = await db.getUsageStats("24h");
    const endpointEntry = Object.values(stats.byEndpoint).find((e) => e.rawModel === "gpt-4");
    expect(endpointEntry.endpoint).toBe("/v1/chat/completions");
  });

  it("maps legacy 'Unknown' daily rows to INTERN in daily stats", async () => {
    const { getAdapter } = await import("@/lib/db/driver.js");
    const adapter = await getAdapter();
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const day = {
      requests: 1, promptTokens: 10, completionTokens: 5, cachedTokens: 0, cost: 0,
      byProvider: {}, byModel: {}, byAccount: {}, byApiKey: {},
      byEndpoint: {
        "Unknown|gpt-4|openai": {
          requests: 1, promptTokens: 10, completionTokens: 5, cachedTokens: 0, cost: 0,
          endpoint: "Unknown", rawModel: "gpt-4", provider: "openai",
        },
      },
    };
    adapter.run(
      `INSERT INTO usageDaily(dateKey, data) VALUES(?, ?) ON CONFLICT(dateKey) DO UPDATE SET data = excluded.data`,
      [dateKey, JSON.stringify(day)]
    );

    const stats = await db.getUsageStats("7d");
    const endpointEntry = Object.values(stats.byEndpoint).find((e) => e.rawModel === "gpt-4");
    expect(endpointEntry).toBeDefined();
    expect(endpointEntry.endpoint).toBe("INTERN");
  });
});