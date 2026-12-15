import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => {
  const rows = new Map();
  return {
    rows,
    getSettings: vi.fn(async () => ({
      rateLimitOverrides: { "prov/m1": { rpd: 200 } },
    })),
    getRateLimit: vi.fn(async (keyId, modelId, providerId) => (
      rows.get(`${keyId}:${providerId}:${modelId}`) || null
    )),
    getRateLimitsForProvider: vi.fn(async () => []),
    updateRpdCount: vi.fn(async () => {}),
    updateRpmCount: vi.fn(async () => {}),
    updateTpmCount: vi.fn(async () => {}),
    updateRateLimitedUntil: vi.fn(async () => {}),
    updateManualBlockUntil: vi.fn(async () => {}),
    updateQuotaCooldown: vi.fn(async () => {}),
    resetQuotaCooldown: vi.fn(async () => {}),
    increment429Count: vi.fn(async () => 1),
    recordQuotaDiscovery: vi.fn(async () => ({})),
    deleteRateLimit: vi.fn(async () => {}),
    cleanupExpiredRateLimits: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/db/index.js", () => mockDb);

import { getModelRateLimits, setModelLimitOverrides } from "../../open-sse/config/modelRateLimits.js";
import { rateLimitTracker } from "../../open-sse/services/rateLimitTracker.js";

afterAll(() => {
  rateLimitTracker.stop();
});

beforeEach(() => {
  mockDb.updateRpdCount.mockClear();
  mockDb.updateRpmCount.mockClear();
  mockDb.updateTpmCount.mockClear();
});

describe("rate-limit overrides", () => {
  it("merges saved overrides over registry defaults", () => {
    setModelLimitOverrides({ "prov/m": { rpd: 200, rpm: 10, rpdResetHour: 4 } });
    expect(getModelRateLimits("prov", "m")).toMatchObject({
      rpd: 200,
      rpm: 10,
      rpdResetHour: 4,
    });
    // Model-specific beats provider wildcard.
    setModelLimitOverrides({ "prov/*": { rpd: 50 }, "prov/m": { rpd: 200 } });
    expect(getModelRateLimits("prov", "m").rpd).toBe(200);
    expect(getModelRateLimits("prov", "other").rpd).toBe(50);
  });

  it("hydrates overrides from settings on first tracker use", async () => {
    const check = await rateLimitTracker.checkLimit("key-hydrate", "m1", "prov");
    expect(check.allowed).toBe(true);
    expect(check.limits.rpd).toBe(200);
    expect(mockDb.getSettings).toHaveBeenCalled();
  });

  it("applies a newly saved limit to an existing tracker immediately", async () => {
    await rateLimitTracker.checkLimit("key-live", "m2", "prov2");

    setModelLimitOverrides({ "prov2/m2": { rpd: 1 } });
    await rateLimitTracker.recordSuccess("key-live", "m2", "prov2");

    const check = await rateLimitTracker.checkLimit("key-live", "m2", "prov2");
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe("RPD exceeded");
    expect(check.limits.rpd).toBe(1);
  });

  it("supports provider-wide wildcard overrides", async () => {
    setModelLimitOverrides({ "prov3/*": { rpd: 50 } });
    const check = await rateLimitTracker.checkLimit("key-wild", "anything", "prov3");
    expect(check.limits.rpd).toBe(50);
  });
});
