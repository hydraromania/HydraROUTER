import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getRateLimitsForProvider: vi.fn(async () => []),
  getSettings: vi.fn(async () => ({})),
  updateSettings: vi.fn(async () => {}),
  getDisabledModels: vi.fn(async () => ({})),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
  getProxyPools: vi.fn(async () => []),
}));

vi.mock("@/lib/db/index.js", () => mockDb);
vi.mock("open-sse/services/rateLimitTracker.js", () => ({
  rateLimitTracker: { getAllKeysUsage: vi.fn(async () => []) },
}));
vi.mock("open-sse/services/rateLimitRepair.js", () => ({
  repairRateLimitState: vi.fn(async () => ({ repairedCooldowns: 0, clearedLocks: 0 })),
}));

import { GET } from "../../src/app/api/rate-limits/route.js";

describe("GET /api/rate-limits visible models", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.getProviderConnections.mockResolvedValue([{ id: "c1", name: "key-1", isActive: true }]);
    mockDb.getDisabledModels.mockResolvedValue({ gemini: ["gemini-3.6-flash"] });
    mockDb.getRateLimitsForProvider.mockResolvedValue([
      { modelId: "gemini-3-future" },
      { modelId: "gemini-3.1-flash-tts-preview" },
      { modelId: "probe-sttjs-1" },
    ]);
    mockDb.getCustomModels.mockResolvedValue([
      { id: "custom-llm", providerAlias: "gemini" },
      { id: "custom-tts", providerAlias: "gemini", kind: "tts" },
    ]);
    mockDb.getModelAliases.mockResolvedValue({
      "tts-alias": "gemini/gemini-2.5-flash-preview-tts",
      "llm-alias": "gemini/aliased-llm",
    });
  });

  it("shows only active LLM models for gemini (excludes disabled, non-LLM, and stale persisted)", async () => {
    const res = await GET(new Request("http://localhost/api/rate-limits?provider=gemini"));
    const data = await res.json();
    const ids = [...new Set(data.rows.map((r) => r.modelId))];

    expect(ids).toContain("gemini-2.5-flash");
    expect(ids).toContain("gemini-2.5-flash-lite");
    expect(ids).toContain("gemini-3.8-flash");
    expect(ids).toContain("custom-llm");
    expect(ids).toContain("aliased-llm");

    expect(ids).not.toContain("gemini-3.6-flash");
    expect(ids).not.toContain("gemini-embedding-001");
    expect(ids).not.toContain("gemini-embedding-2-preview");
    expect(ids).not.toContain("gemini-3.1-flash-image-preview");
    expect(ids).not.toContain("gemini-2.0-flash");
    expect(ids).not.toContain("gemini-3.1-flash-tts-preview");
    expect(ids).not.toContain("gemini-2.5-flash-preview-tts");
    expect(ids).not.toContain("gemini-decision-2");
    expect(ids).not.toContain("gemini-3-future");
    expect(ids).not.toContain("probe-sttjs-1");
    expect(ids).not.toContain("custom-tts");
  });

  it("omits Public (Direct) for opencode when proxy pools are active and ignores empty-url pools", async () => {
    mockDb.getProviderConnections.mockResolvedValue([]);
    mockDb.getDisabledModels.mockResolvedValue({});
    mockDb.getCustomModels.mockResolvedValue([]);
    mockDb.getModelAliases.mockResolvedValue({});
    mockDb.getRateLimitsForProvider.mockResolvedValue([]);
    mockDb.getProxyPools.mockResolvedValue([
      { id: "p1", name: "86.125.216.7", proxyUrl: "socks5://86.125.216.7:19002", isActive: true },
      { id: "p2", name: "86.125.216.2", proxyUrl: "socks5://86.125.216.2:19001", isActive: true },
      { id: "empty", name: "Empty", proxyUrl: "   ", isActive: true },
    ]);

    // Round-robin rotation: all valid active pools, no "noauth"
    mockDb.getSettings.mockResolvedValue({ providerStrategies: { opencode: { rotateStrategy: "round-robin" } } });
    let data = await (await GET(new Request("http://localhost/api/rate-limits?provider=opencode"))).json();
    let keys = [...new Set(data.rows.map((r) => r.keyId))];
    expect(keys).toEqual(["proxy:p1", "proxy:p2"]);

    // Single selected pool: only that pool, no "noauth"
    mockDb.getSettings.mockResolvedValue({ providerStrategies: { opencode: { rotateStrategy: "none", proxyPoolId: "p2" } } });
    data = await (await GET(new Request("http://localhost/api/rate-limits?provider=opencode"))).json();
    keys = [...new Set(data.rows.map((r) => r.keyId))];
    expect(keys).toEqual(["proxy:p2"]);

    // No active pools: falls back to direct "noauth"
    mockDb.getProxyPools.mockResolvedValue([]);
    mockDb.getSettings.mockResolvedValue({});
    data = await (await GET(new Request("http://localhost/api/rate-limits?provider=opencode"))).json();
    keys = [...new Set(data.rows.map((r) => r.keyId))];
    expect(keys).toEqual(["noauth"]);
  });
});
