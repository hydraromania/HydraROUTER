import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => {
  const rows = new Map();
  return {
    rows,
    getSettings: vi.fn(async () => ({})),
    getRateLimit: vi.fn(async (keyId, modelId, providerId) => rows.get(`${keyId}:${providerId}:${modelId}`) || null),
    getRateLimitsForProvider: vi.fn(async () => []),
    updateRpdCount: vi.fn(async () => {}),
    updateRpmCount: vi.fn(async () => {}),
    updateTpmCount: vi.fn(async () => {}),
    updateRateLimitedUntil: vi.fn(async () => {}),
    updateManualBlockUntil: vi.fn(async () => {}),
    updateQuotaCooldown: vi.fn(async (keyId, modelId, providerId, fields) => {
      const key = `${keyId}:${providerId}:${modelId}`;
      rows.set(key, { ...(rows.get(key) || {}), ...fields });
    }),
    resetQuotaCooldown: vi.fn(async () => {}),
    increment429Count: vi.fn(async () => 1),
    recordQuotaDiscovery: vi.fn(async () => ({})),
    deleteRateLimit: vi.fn(async () => {}),
    cleanupExpiredRateLimits: vi.fn(async () => {}),
    getProviderConnections: vi.fn(),
    updateProviderConnection: vi.fn(async () => {}),
    validateApiKey: vi.fn(async () => true),
    getProxyPools: vi.fn(async () => []),
  };
});

vi.mock("@/lib/db/index.js", () => mockDb);
vi.mock("@/lib/localDb", () => mockDb);
vi.mock("@/lib/network/connectionProxy", () => ({
  resolveConnectionProxyConfig: vi.fn(async () => ({})),
  pickProxyPoolId: vi.fn(() => null),
}));

import { markAccountUnavailable } from "../../src/sse/services/auth.js";
import { rateLimitTracker } from "../../open-sse/services/rateLimitTracker.js";
import { getRpdResetTime } from "../../open-sse/config/modelRateLimits.js";

afterAll(() => {
  rateLimitTracker.stop();
});

beforeEach(() => {
  mockDb.updateProviderConnection.mockClear();
  mockDb.updateManualBlockUntil.mockClear();
  mockDb.getProviderConnections.mockResolvedValue([
    { id: "lock-conn", provider: "gemini", name: "key", backoffLevel: 0 },
  ]);
});

const GOOGLE_QUOTA_BODY = JSON.stringify({
  error: {
    code: 429,
    message: "Resource has been exhausted (e.g. check quota).",
    status: "RESOURCE_EXHAUSTED",
  },
});

describe("markAccountUnavailable Gemini quota locks", () => {
  it("keeps the connection model lock short while local RPD is not exhausted", async () => {
    const model = "gemini-3.8-flash";
    for (let i = 0; i < 3; i++) {
      await markAccountUnavailable("lock-conn", 429, `[429]: ${GOOGLE_QUOTA_BODY}`, "gemini", model);
    }

    expect(mockDb.updateProviderConnection).toHaveBeenCalledTimes(3);
    const lockKey = `modelLock_${model}`;
    const firstLock = new Date(mockDb.updateProviderConnection.mock.calls[0][1][lockKey]).getTime();
    const lastLock = new Date(mockDb.updateProviderConnection.mock.calls[2][1][lockKey]).getTime();
    expect(firstLock).toBeLessThan(Date.now() + 3 * 60 * 1000);
    expect(lastLock).toBeLessThan(Date.now() + 3 * 60 * 1000);
    expect(lastLock).toBeLessThan(getRpdResetTime(11, "Europe/Bucharest").getTime());
    expect(mockDb.updateProviderConnection.mock.calls[2][1].backoffLevel).toBe(0);
  });

  it("escalates the connection model lock to the daily reset once RPD is exhausted", async () => {
    const model = "gemini-3.8-flash";
    const connectionId = "exhausted-conn";
    mockDb.getProviderConnections.mockResolvedValue([
      { id: connectionId, provider: "gemini", name: "key", backoffLevel: 0 },
    ]);
    await rateLimitTracker.setRpdCount(connectionId, model, "gemini", 20);

    for (let i = 0; i < 3; i++) {
      await markAccountUnavailable(connectionId, 429, `[429]: ${GOOGLE_QUOTA_BODY}`, "gemini", model);
    }

    expect(mockDb.updateProviderConnection).toHaveBeenCalledTimes(3);
    const lockKey = `modelLock_${model}`;
    const lastLock = new Date(mockDb.updateProviderConnection.mock.calls[2][1][lockKey]).getTime();
    expect(lastLock).toBeGreaterThanOrEqual(getRpdResetTime(11, "Europe/Bucharest").getTime());
    expect(mockDb.updateProviderConnection.mock.calls[2][1].backoffLevel).toBe(0);
  });

  it("keeps non-Google 429 backoff behaviour", async () => {
    await markAccountUnavailable("lock-conn", 429, "rate limit reached", "openai", "gpt-test");
    const update = mockDb.updateProviderConnection.mock.calls[0][1];
    expect(update.backoffLevel).toBe(1);
    expect(new Date(update["modelLock_gpt-test"]).getTime()).toBeLessThan(Date.now() + 60 * 1000);
  });

  it("manually blocks a Gemini key+model only after 5 404s", async () => {
    const model = "gemini-3.8-pro";

    for (let i = 1; i <= 4; i++) {
      const result = await markAccountUnavailable("lock-conn", 404, "models/gemini-3.8-pro is not found", "gemini", model);
      expect(result.shouldFallback).toBe(true);
      expect(mockDb.updateManualBlockUntil).not.toHaveBeenCalled();
    }
    expect(mockDb.updateProviderConnection).toHaveBeenCalledTimes(4);

    const result = await markAccountUnavailable("lock-conn", 404, "models/gemini-3.8-pro is not found", "gemini", model);
    expect(result).toEqual({ shouldFallback: true, cooldownMs: 0 });
    expect(mockDb.updateManualBlockUntil).toHaveBeenCalledWith("lock-conn", model, "gemini", 4102444800000);
    expect(mockDb.updateProviderConnection).toHaveBeenCalledTimes(4);

    expect(await rateLimitTracker.checkLimit("lock-conn", model, "gemini")).toMatchObject({ allowed: false, reason: "manual block" });
    expect((await rateLimitTracker.checkLimit("other-conn", model, "gemini")).allowed).toBe(true);
    expect((await rateLimitTracker.checkLimit("lock-conn", "gemini-3.8-other", "gemini")).allowed).toBe(true);
  });

  it("keeps non-Google 404 locks as cooldowns", async () => {
    const model = "gpt-test";
    await markAccountUnavailable("lock-conn", 404, "model not found", "openai", model);

    expect(mockDb.updateManualBlockUntil).not.toHaveBeenCalled();
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("lock-conn", expect.objectContaining({
      [`modelLock_${model}`]: expect.any(String),
    }));
  });
});
