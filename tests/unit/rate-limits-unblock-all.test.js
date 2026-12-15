import { beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getRateLimitsForProvider: vi.fn(),
  updateProviderConnection: vi.fn(async () => {}),
  getSettings: vi.fn(async () => ({})),
  updateSettings: vi.fn(async () => {}),
  getDisabledModels: vi.fn(async () => ({})),
  getCustomModels: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
}));

const mockTracker = vi.hoisted(() => ({
  clearManualBlock: vi.fn(async () => {}),
  clearCooldown: vi.fn(async () => {}),
  recordManualBlock: vi.fn(async () => {}),
}));

vi.mock("@/lib/db/index.js", () => mockDb);
vi.mock("open-sse/services/rateLimitTracker.js", () => ({ rateLimitTracker: mockTracker }));
vi.mock("open-sse/config/modelRateLimits.js", () => ({
  RATE_LIMIT_PACING: { minIntervalMs: 1000, maxIntervalMs: 8000, repairIntervalMs: 60000 },
  getModelRateLimits: () => ({ rpm: Infinity, tpm: Infinity, rpd: Infinity, rpdResetHour: 0, resetTz: "Europe/Bucharest", timeoutMs: 1000 }),
  getConfiguredModelsForProvider: () => [],
  getRpdResetTime: () => new Date(),
  hasRateLimitConfig: () => false,
  setModelLimitOverrides: () => {},
}));
vi.mock("open-sse/config/providerModels.js", () => ({ getModelsByProviderId: () => [] }));

import { POST } from "../../src/app/api/rate-limits/route.js";

function post(body) {
  return POST(new Request("http://localhost/api/rate-limits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/rate-limits unblockAll", () => {
  it("clears manual blocks, cooldowns and model locks for every connection of one model", async () => {
    mockDb.getProviderConnections.mockResolvedValue([
      { id: "c1", "modelLock_gemini-2.5-pro": "2099-01-01T00:00:00.000Z" },
      { id: "c2", "modelLock_gemini-2.5-pro": "2099-01-01T00:00:00.000Z", modelLock_other: "2099-01-01T00:00:00.000Z" },
    ]);

    const res = await post({ provider: "gemini", model: "gemini-2.5-pro", action: "unblockAll" });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({ success: true, models: 1, connections: 2 });
    for (const keyId of ["c1", "c2"]) {
      expect(mockTracker.clearManualBlock).toHaveBeenCalledWith(keyId, "gemini-2.5-pro", "gemini");
      expect(mockTracker.clearCooldown).toHaveBeenCalledWith(keyId, "gemini-2.5-pro", "gemini");
    }
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("c1", expect.objectContaining({
      "modelLock_gemini-2.5-pro": null,
      testStatus: "active",
    }));
    // c2 keeps its unrelated lock, so its connection status is left untouched.
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("c2", { "modelLock_gemini-2.5-pro": null });
    expect(mockDb.updateProviderConnection).toHaveBeenCalledTimes(2);
  });

  it("provider-wide unblock clears only active blocks, cooldowns and locks", async () => {
    const now = Date.now();
    mockDb.getRateLimitsForProvider.mockResolvedValue([
      { modelId: "manual-model", manualBlockUntil: 4102444800000, rateLimitedUntil: 0 },
      { modelId: "cooldown-model", manualBlockUntil: 0, rateLimitedUntil: now + 60000 },
      { modelId: "idle-model", manualBlockUntil: 0, rateLimitedUntil: now - 60000 },
    ]);
    mockDb.getProviderConnections.mockResolvedValue([
      { id: "c1", "modelLock_locked-model": "2099-01-01T00:00:00.000Z", modelLock___all: "2099-01-01T00:00:00.000Z" },
    ]);

    const res = await post({ provider: "nvidia", action: "unblockAll" });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({ success: true, models: 3, connections: 1 });
    const clearedModels = mockTracker.clearCooldown.mock.calls.map((call) => call[1]).sort();
    expect(clearedModels).toEqual(["cooldown-model", "locked-model", "manual-model"]);
    expect(clearedModels).not.toContain("idle-model");
    expect(clearedModels).not.toContain("__all");
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("c1", expect.objectContaining({
      "modelLock_locked-model": null,
      modelLock___all: null,
      testStatus: "active",
    }));
  });
});
