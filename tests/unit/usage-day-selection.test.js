import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
let db;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "HydraROUTER-usage-date-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterEach(() => {
  delete process.env.DATA_DIR;
});

describe("Usage stats date filtering", () => {
  it("filters request count and models by selected day (YYYY-MM-DD)", async () => {
    const todayStr = new Date().toISOString();
    const modelName = "gemini-2.5-flash";

    await db.saveRequestUsage({
      provider: "google",
      model: modelName,
      connectionId: "conn1",
      apiKey: "sk-test",
      tokens: { prompt_tokens: 100, completion_tokens: 50 },
      endpoint: "/v1/chat/completions",
      status: "ok",
      timestamp: todayStr,
    });

    const d = new Date();
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    const stats = await db.getUsageStats(dateKey);

    expect(stats.totalRequests).toBe(1);
    const modelStats = Object.values(stats.byModel).find((m) => m.rawModel === modelName);
    expect(modelStats).toBeDefined();
    expect(modelStats.requests).toBe(1);
  });
});
