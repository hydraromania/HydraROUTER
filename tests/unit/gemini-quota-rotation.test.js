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
    resetQuotaCooldown: vi.fn(async (keyId, modelId, providerId) => {
      const key = `${keyId}:${providerId}:${modelId}`;
      rows.set(key, { ...(rows.get(key) || {}), rateLimitedUntil: 0, quotaStrikes: 0, cooldownKind: null });
    }),
    increment429Count: vi.fn(async (keyId, modelId, providerId) => {
      const key = `${keyId}:${providerId}:${modelId}`;
      const row = rows.get(key) || {};
      row.count429 = (row.count429 || 0) + 1;
      rows.set(key, row);
      return row.count429;
    }),
    recordQuotaDiscovery: vi.fn(async () => ({})),
    deleteRateLimit: vi.fn(async () => {}),
    cleanupExpiredRateLimits: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/db/index.js", () => mockDb);

import { getRpdResetTime } from "../../open-sse/config/modelRateLimits.js";
import { parseQuotaErrorBody, isGoogleQuotaError } from "../../open-sse/utils/quotaError.js";
import { parseUpstreamError } from "../../open-sse/utils/error.js";
import { rateLimitTracker } from "../../open-sse/services/rateLimitTracker.js";

afterAll(() => {
  rateLimitTracker.stop();
});

beforeEach(() => {
  mockDb.updateQuotaCooldown.mockClear();
  mockDb.increment429Count.mockClear();
  mockDb.recordQuotaDiscovery.mockClear();
});

const GOOGLE_QUOTA_BODY = JSON.stringify({
  error: {
    code: 429,
    message: "Resource has been exhausted (e.g. check quota).",
    status: "RESOURCE_EXHAUSTED",
  },
});

describe("Google quota error parsing", () => {
  it("reads RetryInfo delay and QuotaFailure kind", () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "You exceeded your current quota.",
        status: "RESOURCE_EXHAUSTED",
        details: [
          { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "17.5s" },
        ],
      },
    });
    const parsed = parseQuotaErrorBody(body);
    expect(parsed).toMatchObject({ quotaKind: "rpd", retryAfterMs: 17500 });
    expect(parsed.quotaId).toContain("PerDay");
  });

  it("classifies token-per-minute quotas as tpm", () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateContentInputTokensPerModelPerMinute-FreeTier" }] }],
      },
    });
    expect(parseQuotaErrorBody(body).quotaKind).toBe("tpm");
  });

  it("leaves the kind unknown when Google omits details", () => {
    const parsed = parseQuotaErrorBody(`[429]: ${GOOGLE_QUOTA_BODY}`);
    expect(parsed.quotaKind).toBeNull();
    expect(isGoogleQuotaError(`[429]: ${GOOGLE_QUOTA_BODY}`)).toBe(true);
  });

  it("parseUpstreamError surfaces a clean message and RetryInfo reset", async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "You exceeded your current quota.",
        status: "RESOURCE_EXHAUSTED",
        details: [
          { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "12s" },
        ],
      },
    });
    const response = new Response(body, { status: 429 });
    const executor = { parseError: (res, text) => ({ status: res.status, message: text }) };
    const parsed = await parseUpstreamError(response, executor);
    expect(parsed.statusCode).toBe(429);
    expect(parsed.message).toBe("You exceeded your current quota.");
    expect(parsed.quotaKind).toBe("rpm");
    expect(parsed.resetsAtMs).toBeGreaterThan(Date.now());
  });
});

describe("Gemini 429 strike rotation", () => {
  it("retries briefly with short cooldowns while local RPD is not exhausted", async () => {
    const key = "strike-key";
    const model = "gemini-3.8-flash";
    const provider = "gemini";

    const first = await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });
    expect(first.kind).toBe("quota");
    expect(first.quotaStrikes).toBe(1);
    expect(first.cooldownMs).toBeGreaterThanOrEqual(60000);
    expect(first.cooldownMs).toBeLessThan(120000);

    const second = await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });
    expect(second.kind).toBe("quota");
    expect(second.quotaStrikes).toBe(2);

    const third = await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });
    expect(third.kind).toBe("quota");
    expect(third.quotaStrikes).toBe(3);
    expect(third.cooldownMs).toBeLessThan(120000);

    const check = await rateLimitTracker.checkLimit(key, model, provider);
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe("429 cooldown");
    expect(mockDb.updateQuotaCooldown).toHaveBeenLastCalledWith(
      key, model, provider,
      expect.objectContaining({ cooldownKind: "quota", quotaStrikes: 3 })
    );
  });

  it("escalates to the daily lock once the local RPD count reaches the limit", async () => {
    const key = "exhausted-key";
    const model = "gemini-3.8-flash";
    const provider = "gemini";
    await rateLimitTracker.setRpdCount(key, model, provider, 20);

    await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });
    await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });
    const third = await rateLimitTracker.recordRateLimitHit(key, model, provider, { message: GOOGLE_QUOTA_BODY, status: 429 });

    expect(third.kind).toBe("rpd");
    expect(third.quotaStrikes).toBe(3);
    expect(third.rateLimitedUntil).toBeGreaterThanOrEqual(getRpdResetTime(11, "Europe/Bucharest").getTime());

    const check = await rateLimitTracker.checkLimit(key, model, provider);
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe("daily quota");
    expect(mockDb.updateQuotaCooldown).toHaveBeenLastCalledWith(
      key, model, provider,
      expect.objectContaining({ cooldownKind: "rpd", quotaStrikes: 3 })
    );
  });

  it("locks a per-day QuotaFailure until the daily reset immediately", async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }],
      },
    });
    const hit = await rateLimitTracker.recordRateLimitHit("daily-key", "gemini-3.6-flash", "gemini", { message: body, status: 429 });
    expect(hit.kind).toBe("rpd");
    expect(hit.quotaStrikes).toBe(3);
    expect(hit.rateLimitedUntil).toBeGreaterThanOrEqual(getRpdResetTime(11, "Europe/Bucharest").getTime());
  });

  it("keeps explicit per-minute quotas short and out of the daily strike count", async () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded",
        status: "RESOURCE_EXHAUSTED",
        details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }],
      },
    });
    for (let i = 0; i < 4; i++) {
      const hit = await rateLimitTracker.recordRateLimitHit("rpm-key", "gemini-3.8-flash", "gemini", { message: body, status: 429 });
      expect(hit.kind).toBe("rpm");
      expect(hit.quotaStrikes).toBe(0);
      expect(hit.cooldownMs).toBeLessThan(120000);
    }
  });

  it("does not escalate generic non-Google 429s to a daily lock", async () => {
    const key = "openai-key";
    for (let i = 0; i < 4; i++) {
      const hit = await rateLimitTracker.recordRateLimitHit(key, "gpt-test", "openai", { message: JSON.stringify({ error: { message: "rate limit" } }), retryAfterSec: 30, status: 429 });
      expect(hit.kind).not.toBe("rpd");
      expect(hit.quotaStrikes).toBe(0);
    }
  });

  it("resets strikes after a successful request", async () => {
    const key = "reset-key";
    await rateLimitTracker.recordRateLimitHit(key, "gemini-3.8-flash", "gemini", { message: GOOGLE_QUOTA_BODY, status: 429 });
    await rateLimitTracker.recordSuccess(key, "gemini-3.8-flash", "gemini");
    const hit = await rateLimitTracker.recordRateLimitHit(key, "gemini-3.8-flash", "gemini", { message: GOOGLE_QUOTA_BODY, status: 429 });
    expect(hit.quotaStrikes).toBe(1);
    expect(hit.kind).toBe("quota");
  });
});
