import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSettings, getProxyPools, getProxyPoolById } = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getProxyPools: vi.fn(),
  getProxyPoolById: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getProviderConnections: vi.fn(),
  validateApiKey: vi.fn(),
  updateProviderConnection: vi.fn(),
  getSettings,
  getProxyPools,
}));
vi.mock("@/models", () => ({ getProxyPoolById }));

const POOLS = [
  { id: "proxy-a", proxyUrl: "http://127.0.0.1:18081", isActive: true, type: "http" },
  { id: "proxy-b", proxyUrl: "http://127.0.0.1:18082", isActive: true, type: "http" },
  { id: "disabled", proxyUrl: "http://127.0.0.1:18083", isActive: false, type: "http" },
  { id: "empty", proxyUrl: "", isActive: true, type: "http" },
];

beforeEach(() => {
  getSettings.mockResolvedValue({
    providerStrategies: { opencode: { rotateStrategy: "round-robin" } },
  });
  getProxyPools.mockResolvedValue(POOLS.filter((pool) => pool.isActive));
  getProxyPoolById.mockImplementation(async (id) => POOLS.find((pool) => pool.id === id) || null);
});

describe("OpenCode Free proxy rotation", () => {
  it("rotates every active configured pool in order", async () => {
    const { getProviderCredentials } = await import("../../src/sse/services/auth.js");
    const urls = [];
    const poolIds = [];
    for (let i = 0; i < 4; i += 1) {
      const credentials = await getProviderCredentials("opencode");
      urls.push(credentials.providerSpecificData.connectionProxyUrl);
      poolIds.push(credentials.providerSpecificData.connectionProxyPoolId);
    }
    expect(poolIds).toEqual(["proxy-a", "proxy-b", "proxy-a", "proxy-b"]);
    expect(urls).toEqual([
      "http://127.0.0.1:18081",
      "http://127.0.0.1:18082",
      "http://127.0.0.1:18081",
      "http://127.0.0.1:18082",
    ]);
  });
});
