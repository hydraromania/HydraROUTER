import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => ({
  getRateLimitsForProvider: vi.fn(async () => []),
  getProviderConnections: vi.fn(async () => []),
  updateProviderConnection: vi.fn(async () => {}),
}));

const mockTracker = vi.hoisted(() => ({
  clearCooldown: vi.fn(async () => {}),
}));

vi.mock("@/lib/db/index.js", () => mockDb);
vi.mock("open-sse/services/rateLimitTracker.js", () => ({ rateLimitTracker: mockTracker }));

import { RatePacer, geminiRatePacer, nvidiaRatePacer, paceProviderRequest, notePacerRateLimit, notePacerSuccess } from "../../open-sse/utils/ratePacer.js";
import { repairRateLimitState } from "../../open-sse/services/rateLimitRepair.js";

beforeEach(() => {
  vi.clearAllMocks();
  geminiRatePacer.reset();
  nvidiaRatePacer.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RatePacer", () => {
  it("serializes requests for the same key with the minimum interval", async () => {
    const pacer = new RatePacer(40);
    const started = Date.now();
    await Promise.all([pacer.acquire("key"), pacer.acquire("key"), pacer.acquire("key")]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(70);
  });

  it("widens the gap after a 429 and relaxes it on success", () => {
    const pacer = new RatePacer(1000, { maxMinIntervalMs: 8000 });
    expect(pacer.intervalFor("key")).toBe(1000);

    pacer.noteRateLimit("key");
    expect(pacer.intervalFor("key")).toBe(2000);
    pacer.noteRateLimit("key");
    expect(pacer.intervalFor("key")).toBe(4000);
    pacer.noteRateLimit("key", 30000);
    expect(pacer.intervalFor("key")).toBe(8000);

    pacer.noteSuccess("key");
    expect(pacer.intervalFor("key")).toBe(4000);
    pacer.noteSuccess("key");
    pacer.noteSuccess("key");
    expect(pacer.intervalFor("key")).toBe(1000);
  });
});

describe("provider pacer helpers", () => {
  it("queues all Gemini keys through one provider-wide 10 RPM lane", async () => {
    vi.useFakeTimers();
    const dispatched = [];
    const requests = ["conn-1", "conn-2", "conn-3"].map((connectionId) =>
      paceProviderRequest("gemini", connectionId).then(() => dispatched.push(connectionId))
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(dispatched).toEqual(["conn-1"]);
    await vi.advanceTimersByTimeAsync(5999);
    expect(dispatched).toEqual(["conn-1"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(dispatched).toEqual(["conn-1", "conn-2"]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(dispatched).toEqual(["conn-1", "conn-2", "conn-3"]);
    expect(geminiRatePacer.intervalFor("gemini:provider")).toBe(6000);
    await Promise.all(requests);
  });

  it("waits 5 seconds after a Gemini 429 before dispatching another key", async () => {
    vi.useFakeTimers();
    await paceProviderRequest("gemini", "conn-1");
    // Let the upstream attempt run for 2s; the next dispatch must then wait
    // another 5s (the ordinary 6s start interval has already elapsed).
    await vi.advanceTimersByTimeAsync(2000);
    notePacerRateLimit("gemini", "conn-1", 0);

    let retried = false;
    const retry = paceProviderRequest("gemini", "conn-2").then(() => { retried = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(retried).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(retried).toBe(true);
    expect(geminiRatePacer.intervalFor("gemini:provider")).toBe(6000);
    await retry;
  });

  it("uses an independent adaptive pacer for NVIDIA and ignores unpaced providers", async () => {
    notePacerRateLimit("nvidia", "conn-2", 0);
    expect(nvidiaRatePacer.intervalFor("nvidia:conn-2")).toBe(2000);
    expect(geminiRatePacer.intervalFor("gemini:provider")).toBe(6000);

    const started = Date.now();
    await paceProviderRequest("openrouter", "conn-3");
    expect(Date.now() - started).toBeLessThan(50);
    notePacerSuccess("nvidia", "conn-2");
    expect(nvidiaRatePacer.intervalFor("nvidia:conn-2")).toBe(1000);
  });
});

describe("repairRateLimitState", () => {
  it("clears a daily lock that local RPD usage does not support", async () => {
    const now = Date.now();
    mockDb.getRateLimitsForProvider.mockResolvedValue([
      {
        keyId: "k1",
        modelId: "gemini-3.8-flash",
        rpdCount: 5,
        rateLimitedUntil: now + 24 * 60 * 60 * 1000,
        cooldownKind: "rpd",
      },
    ]);
    mockDb.getProviderConnections.mockResolvedValue([
      { id: "k1", "modelLock_gemini-3.8-flash": new Date(now + 60 * 60 * 1000).toISOString() },
    ]);

    const result = await repairRateLimitState("gemini", { force: true });

    expect(result.repairedCooldowns).toBe(1);
    expect(mockTracker.clearCooldown).toHaveBeenCalledWith("k1", "gemini-3.8-flash", "gemini");
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("k1", expect.objectContaining({
      "modelLock_gemini-3.8-flash": null,
      testStatus: "active",
    }));
  });

  it("keeps a daily lock when local RPD usage reached the configured limit", async () => {
    const now = Date.now();
    mockDb.getRateLimitsForProvider.mockResolvedValue([
      {
        keyId: "k1",
        modelId: "gemini-3.8-flash",
        rpdCount: 20,
        rateLimitedUntil: now + 24 * 60 * 60 * 1000,
        cooldownKind: "rpd",
      },
    ]);

    const result = await repairRateLimitState("gemini", { force: true });

    expect(result.repairedCooldowns).toBe(0);
    expect(mockTracker.clearCooldown).not.toHaveBeenCalled();
  });

  it("keeps an explicit per-day quota error even when the local counter lags", async () => {
    const now = Date.now();
    mockDb.getRateLimitsForProvider.mockResolvedValue([
      {
        keyId: "k1",
        modelId: "gemini-3.8-flash",
        rpdCount: 2,
        rateLimitedUntil: now + 24 * 60 * 60 * 1000,
        cooldownKind: "rpd",
        quotaMessage: JSON.stringify({
          error: {
            code: 429,
            message: "Quota exceeded for quota metric 'Generate requests' (limit 20 per day).",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
      },
    ]);

    const result = await repairRateLimitState("gemini", { force: true });

    expect(result.repairedCooldowns).toBe(0);
    expect(mockTracker.clearCooldown).not.toHaveBeenCalled();
  });

  it("drops expired model locks so the connection becomes active again", async () => {
    const now = Date.now();
    mockDb.getRateLimitsForProvider.mockResolvedValue([]);
    mockDb.getProviderConnections.mockResolvedValue([
      { id: "k1", modelLock_old: new Date(now - 1000).toISOString(), testStatus: "unavailable" },
    ]);

    const result = await repairRateLimitState("gemini", { force: true });

    expect(result.clearedLocks).toBe(1);
    expect(mockDb.updateProviderConnection).toHaveBeenCalledWith("k1", expect.objectContaining({
      modelLock_old: null,
      testStatus: "active",
    }));
  });
});
