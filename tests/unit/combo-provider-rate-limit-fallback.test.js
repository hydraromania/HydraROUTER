import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getProviderCredentials: vi.fn(),
  hasAvailableProviderConnection: vi.fn(),
  handleChatCore: vi.fn(),
  isModelBlockedForKey: vi.fn(),
  getComboModels: vi.fn(),
  getModelInfo: vi.fn(),
  getKeyAccessContext: vi.fn(),
  enforceKeyAccess: vi.fn(),
  enforceKeyAccessResolved: vi.fn(),
  getModelsByProviderId: vi.fn(),
}));

vi.mock("open-sse/index.js", () => ({}));
vi.mock("@/lib/localDb", () => ({
  getSettings: mocks.getSettings,
  getCustomModels: vi.fn(async () => []),
}));
vi.mock("@/lib/db/index.js", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));
vi.mock("@/lib/requestMonitor.js", () => ({
  isModelBlockedForKey: mocks.isModelBlockedForKey,
  startMonitoredRequest: vi.fn(),
  updateMonitoredRequest: vi.fn(),
  finishMonitoredRequest: vi.fn(),
  consumeRerouteHint: vi.fn(() => null),
  clearRerouteHint: vi.fn(),
}));
vi.mock("@/lib/routingTrace.js", () => ({
  withRoutingTrace: vi.fn((_context, callback) => callback()),
  updateRoutingTrace: vi.fn(),
  recordRoutingEvent: vi.fn(),
}));
vi.mock("../../src/sse/services/auth.js", () => ({
  getProviderCredentials: mocks.getProviderCredentials,
  hasAvailableProviderConnection: mocks.hasAvailableProviderConnection,
  markAccountUnavailable: vi.fn(async () => ({ shouldFallback: true })),
  clearAccountError: vi.fn(),
  extractApiKey: vi.fn(() => null),
  isValidApiKey: vi.fn(async () => true),
}));
vi.mock("../../src/sse/services/model.js", () => ({
  getModelInfo: mocks.getModelInfo,
  getComboModels: mocks.getComboModels,
}));
vi.mock("../../src/sse/services/tokenRefresh.js", () => ({
  updateProviderCredentials: vi.fn(),
  checkAndRefreshToken: vi.fn(async (_provider, credentials) => credentials),
}));
vi.mock("../../src/sse/services/antigravityQuota.js", () => ({
  handleAntigravityQuotaError: vi.fn(),
  clearAntigravityStrikes: vi.fn(),
}));
vi.mock("../../src/sse/services/keyAccess.js", () => ({
  getKeyAccessContext: mocks.getKeyAccessContext,
  enforceKeyAccess: mocks.enforceKeyAccess,
  enforceKeyAccessResolved: mocks.enforceKeyAccessResolved,
  filterAdapterModels: vi.fn(async (_access, models) => models),
}));
vi.mock("../../src/sse/services/systemoneRouter.js", () => ({
  resolveSmartChoice: vi.fn(),
}));
vi.mock("open-sse/config/providerModels.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getModelsByProviderId: mocks.getModelsByProviderId,
}));
vi.mock("open-sse/handlers/chatCore.js", () => ({
  handleChatCore: mocks.handleChatCore,
}));
vi.mock("open-sse/services/capacityAdapter.js", () => ({
  augmentModelsWithCapacityAdapter: vi.fn((models) => models),
  withCapacityAdapterStripping: vi.fn((handler) => handler),
  getActiveAdapterStrategy: vi.fn(() => "fallback"),
}));
vi.mock("open-sse/utils/bypassHandler.js", () => ({
  handleBypassRequest: vi.fn(() => null),
}));

import { handleChat } from "../../src/sse/handlers/chat.js";

function requestFor(model) {
  return new Request("http://localhost/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [{ role: "user", content: "hello" }],
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue({
    requireApiKey: false,
    comboStrategy: "fallback",
    comboStrategies: {},
    providerModelOrders: { gemini: ["model-a", "model-b", "model-c"] },
  });
  mocks.isModelBlockedForKey.mockResolvedValue(false);
  mocks.hasAvailableProviderConnection.mockResolvedValue(true);
  mocks.getKeyAccessContext.mockResolvedValue(null);
  mocks.enforceKeyAccess.mockResolvedValue(null);
  mocks.enforceKeyAccessResolved.mockResolvedValue(null);
  mocks.getModelsByProviderId.mockReturnValue(["model-a", "model-b", "model-c"]);
  mocks.getModelInfo.mockImplementation(async (modelStr) => {
    const slash = modelStr.indexOf("/");
    if (slash < 0) return { provider: null, model: modelStr };
    return {
      provider: modelStr.slice(0, slash),
      model: modelStr.slice(slash + 1),
    };
  });
  mocks.getComboModels.mockImplementation(async (modelStr) => (
    modelStr === "test-combo" ? ["gemini/model-a", "gemini/model-b"] : null
  ));
  mocks.getProviderCredentials.mockImplementation(async (_provider, _excluded, model) => {
    if (model === "model-a") {
      return {
        allRateLimited: true,
        retryAfter: new Date(Date.now() + 30000).toISOString(),
        retryAfterHuman: "reset after 30s",
        lastError: "model-a cooling down",
      };
    }
    return {
      connectionId: `connection-${model}`,
      connectionName: `Connection ${model}`,
      apiKey: `key-${model}`,
      accessToken: "token",
      providerSpecificData: {},
    };
  });
  mocks.handleChatCore.mockImplementation(async ({ body }) => ({
    success: true,
    response: Response.json({
      choices: [{ message: { content: `served by ${body.model}` } }],
    }),
  }));
});

describe("provider-first rate-limit recovery", () => {
  it.each(["gemini/model-a", "test-combo"])(
    "uses the provider model order before returning a combo/client error for %s",
    async (model) => {
      const response = await handleChat(requestFor(model));
      const payload = await response.json();

      expect(response.status).toBe(200);
      expect(payload.choices[0].message.content).toBe("served by gemini/model-b");
      expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
      expect(mocks.handleChatCore.mock.calls[0][0].modelInfo).toEqual({
        provider: "gemini",
        model: "model-b",
      });
      expect(mocks.getProviderCredentials.mock.calls.map((call) => call[2])).toEqual([
        "model-a",
        "model-b",
      ]);
    }
  );

  it("never selects a non-LLM catalog entry for chat recovery", async () => {
    mocks.getModelsByProviderId.mockReturnValue([
      { id: "model-a", kind: "llm" },
      { id: "model-b", kind: "embedding" },
      { id: "model-c", kind: "llm" },
    ]);

    const response = await handleChat(requestFor("gemini/model-a"));
    const payload = await response.json();

    expect(payload.choices[0].message.content).toBe("served by gemini/model-c");
    expect(mocks.getProviderCredentials.mock.calls.map((call) => call[2])).toEqual([
      "model-a",
      "model-c",
    ]);
  });

  it("skips recovery models that the restricted API key cannot call", async () => {
    mocks.getKeyAccessContext.mockResolvedValue({ keyName: "restricted" });
    mocks.enforceKeyAccessResolved.mockImplementation(async (_context, candidate) => (
      candidate === "gemini/model-b"
        ? Response.json({ error: "forbidden" }, { status: 403 })
        : null
    ));

    const response = await handleChat(requestFor("gemini/model-a"));
    const payload = await response.json();

    expect(payload.choices[0].message.content).toBe("served by gemini/model-c");
    expect(mocks.enforceKeyAccessResolved).toHaveBeenCalledWith(
      expect.objectContaining({ keyName: "restricted" }),
      "gemini/model-b",
      "gemini",
      "model-b"
    );
    expect(mocks.getProviderCredentials.mock.calls.map((call) => call[2])).toEqual([
      "model-a",
      "model-c",
    ]);
  });

  it.each(["gemini", "nvidia"])("does not redirect a combo to a %s model blocked on every connection", async (provider) => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      comboStrategy: "fallback",
      comboStrategies: {},
      providerModelOrders: { [provider]: ["model-a", "model-b", "model-c"] },
    });
    mocks.getComboModels.mockResolvedValue([`${provider}/model-a`, "other/model-z"]);
    mocks.hasAvailableProviderConnection.mockImplementation(async (_provider, model) => model !== "model-b");

    const response = await handleChat(requestFor("test-combo"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.choices[0].message.content).toBe(`served by ${provider}/model-c`);
    expect(mocks.getProviderCredentials.mock.calls.map((call) => call[2])).toEqual([
      "model-a",
      "model-c",
    ]);
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
  });

  it("uses the connection id when checking a selected model's manual block", async () => {
    mocks.isModelBlockedForKey.mockImplementation(async (_provider, model, keyId) => (
      model === "model-a" && keyId === "connection-model-a"
    ));
    mocks.getProviderCredentials.mockImplementation(async (_provider, _excluded, model) => ({
      connectionId: `connection-${model}`,
      connectionName: `Connection ${model}`,
      apiKey: `key-${model}`,
      accessToken: "token",
      providerSpecificData: {},
    }));

    const response = await handleChat(requestFor("gemini/model-a"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.choices[0].message.content).toBe("served by gemini/model-b");
    expect(mocks.isModelBlockedForKey).toHaveBeenCalledWith("gemini", "model-a", "connection-model-a");
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
    expect(mocks.handleChatCore.mock.calls[0][0].modelInfo).toEqual({
      provider: "gemini",
      model: "model-b",
    });
  });

  it("returns to the remaining combo members after the final provider fallback fails", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      comboStrategy: "fallback",
      comboStrategies: {},
      providerModelOrders: {
        gemini: ["model-a", "model-b"],
        nvidia: ["model-z"],
      },
    });
    mocks.getComboModels.mockResolvedValue(["gemini/model-a", "nvidia/model-z"]);
    mocks.hasAvailableProviderConnection.mockImplementation(async (provider, model) => (
      provider !== "gemini" || model === "model-b"
    ));
    mocks.getProviderCredentials.mockImplementation(async (provider, excluded, model) => {
      if (provider === "gemini" && (model === "model-a" || excluded?.has("connection-model-b"))) {
        return {
          allRateLimited: true,
          retryAfter: new Date(Date.now() + 30000).toISOString(),
          retryAfterHuman: "reset after 30s",
          lastError: `${model} cooling down`,
        };
      }
      return {
        connectionId: `connection-${model}`,
        connectionName: `Connection ${model}`,
        apiKey: `key-${model}`,
        accessToken: "token",
        providerSpecificData: {},
      };
    });
    mocks.handleChatCore.mockImplementation(async ({ body, modelInfo }) => {
      if (modelInfo.provider === "gemini") {
        return {
          success: false,
          status: 503,
          error: "final provider model failed",
          response: Response.json({ error: { message: "final provider model failed" } }, { status: 503 }),
        };
      }
      return {
        success: true,
        response: Response.json({ choices: [{ message: { content: `served by ${body.model}` } }] }),
      };
    });

    const response = await handleChat(requestFor("test-combo"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.choices[0].message.content).toBe("served by nvidia/model-z");
    expect(mocks.handleChatCore.mock.calls.map((call) => `${call[0].modelInfo.provider}/${call[0].modelInfo.model}`)).toEqual([
      "gemini/model-b",
      "nvidia/model-z",
    ]);
  });
});
