import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  checkLimit: vi.fn(),
  resolveConnectionProxyConfig: vi.fn(async () => ({})),
}));

vi.mock("@/lib/localDb", () => ({
  getProviderConnections: mocks.getProviderConnections,
  getSettings: vi.fn(async () => ({})),
  getProxyPools: vi.fn(async () => []),
  validateApiKey: vi.fn(),
  updateProviderConnection: vi.fn(),
}));
vi.mock("@/lib/network/connectionProxy", () => ({
  resolveConnectionProxyConfig: mocks.resolveConnectionProxyConfig,
  pickProxyPoolId: vi.fn(),
}));
vi.mock("@/shared/constants/providers.js", () => ({
  FREE_PROVIDERS: {},
  resolveProviderId: (provider) => provider,
}));
vi.mock("open-sse/services/rateLimitTracker.js", () => ({
  rateLimitTracker: {
    checkLimit: mocks.checkLimit,
    recordRateLimitHit: vi.fn(),
  },
}));
vi.mock("@/sse/services/antigravityQuota.js", () => ({
  getAntigravityQuotaCache: vi.fn(() => new Map()),
  getAntigravityModelQuota: vi.fn(),
}));
vi.mock("@/sse/utils/logger.js", () => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));

import {
  getProviderCredentials,
  hasAvailableProviderConnection,
} from "../../src/sse/services/auth.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getProviderConnections.mockResolvedValue([
    { id: "connection-a", name: "A", isActive: true },
    { id: "connection-b", name: "B", isActive: true },
  ]);
  mocks.checkLimit.mockImplementation(async (keyId) => ({
    allowed: keyId !== "connection-a",
    retryAfterMs: keyId === "connection-a" ? 60000 : 0,
    reason: keyId === "connection-a" ? "manual block" : undefined,
  }));
});

describe("provider credential local rate-limit filtering", () => {
  it.each(["gemini", "nvidia"])("selects an unblocked %s connection instead of a manually blocked one", async (provider) => {
    const credentials = await getProviderCredentials(provider, null, "model-a");

    expect(credentials).toMatchObject({ connectionId: "connection-b" });
    expect(mocks.checkLimit).toHaveBeenCalledWith("connection-a", "model-a", provider);
    expect(mocks.checkLimit).toHaveBeenCalledWith("connection-b", "model-a", provider);
  });

  it("reports an all-account rate limit when every connection is blocked", async () => {
    mocks.checkLimit.mockResolvedValue({ allowed: false, retryAfterMs: 60000, reason: "manual block" });

    const credentials = await getProviderCredentials("gemini", null, "model-a");

    expect(credentials).toMatchObject({
      allRateLimited: true,
      lastError: "manual block",
      lastErrorCode: 429,
    });
    expect(Date.parse(credentials.retryAfter)).toBeGreaterThan(Date.now());
  });

  it("marks a provider-order candidate unavailable only when all its connections are blocked", async () => {
    await expect(hasAvailableProviderConnection("nvidia", "model-a")).resolves.toBe(true);

    mocks.checkLimit.mockResolvedValue({ allowed: false, retryAfterMs: 60000, reason: "manual block" });
    await expect(hasAvailableProviderConnection("nvidia", "model-b")).resolves.toBe(false);
  });
});
