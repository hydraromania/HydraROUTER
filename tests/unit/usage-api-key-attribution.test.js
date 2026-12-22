import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
let db;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "HydraROUTER-api-key-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterEach(() => {
  delete process.env.DATA_DIR;
});

describe("Usage stats API key attribution", () => {
  it("keeps API keys with the same masked prefix in separate buckets without exposing raw keys", async () => {
    const apiKeyA = "sk-machine-aaaaaa-11111111";
    const apiKeyB = "sk-machine-bbbbbb-22222222";

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyA,
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyB,
      tokens: { prompt_tokens: 20, completion_tokens: 10 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    const stats = await db.getUsageStats("24h");
    const serialized = JSON.stringify(stats);
    expect(serialized).not.toContain(apiKeyA);
    expect(serialized).not.toContain(apiKeyB);
    const apiKeyEntries = Object.values(stats.byApiKey);

    expect(apiKeyEntries).toHaveLength(2);

    expect(
      apiKeyEntries
        .map((entry) => entry.promptTokens)
        .sort((a, b) => a - b)
    ).toEqual([10, 20]);

    const dailyStats = await db.getUsageStats("7d");
    const dailySerialized = JSON.stringify(dailyStats);
    expect(dailySerialized).not.toContain(apiKeyA);
    expect(dailySerialized).not.toContain(apiKeyB);
    expect(Object.values(dailyStats.byApiKey)).toHaveLength(2);

    const hist = await db.getUsageHistory({ provider: "openai" });
    expect(JSON.stringify(hist)).not.toContain(apiKeyA);
    expect(JSON.stringify(hist)).not.toContain(apiKeyB);
  });

  it("keeps distinct models on the same connection in daily byAccount stats (B2)", async () => {
    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      status: "ok",
    });
    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4o",
      connectionId: "c1",
      tokens: { prompt_tokens: 20, completion_tokens: 10 },
      status: "ok",
    });

    const dailyStats = await db.getUsageStats("7d");
    const models = Object.values(dailyStats.byAccount).map((a) => a.rawModel).sort();
    expect(models).toEqual(["gpt-4", "gpt-4o"]);
  });
});
