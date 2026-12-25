import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  getProviderCredentials: vi.fn(),
  hasAvailableProviderConnection: vi.fn(),
  markAccountUnavailable: vi.fn(),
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
  updateSettings: mocks.updateSettings,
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
  markAccountUnavailable: mocks.markAccountUnavailable,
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
import { PUT as putModelSettings } from "../../src/app/api/models/settings/route.js";

function requestFor(model) {
  return new Request("http://localhost/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: "hi" }] }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue({
    requireApiKey: false,
    comboStrategy: "fallback",
    comboStrategies: {},
    providerModelOrders: {},
    modelSettings: {},
  });
  mocks.updateSettings.mockResolvedValue(undefined);
  mocks.isModelBlockedForKey.mockResolvedValue(false);
  mocks.hasAvailableProviderConnection.mockResolvedValue(true);
  mocks.markAccountUnavailable.mockResolvedValue({ shouldFallback: false });
  mocks.getKeyAccessContext.mockResolvedValue(null);
  mocks.enforceKeyAccess.mockResolvedValue(null);
  mocks.enforceKeyAccessResolved.mockResolvedValue(null);
  mocks.getModelsByProviderId.mockReturnValue([]);
  mocks.getComboModels.mockResolvedValue(null);
  mocks.getModelInfo.mockImplementation(async (modelStr) => {
    const slash = modelStr.indexOf("/");
    if (slash < 0) return { provider: null, model: modelStr };
    return { provider: modelStr.slice(0, slash), model: modelStr.slice(slash + 1) };
  });
  mocks.getProviderCredentials.mockImplementation(async (provider, _excluded, model) => ({
    connectionId: `conn-${provider}-${model}`,
    connectionName: `${provider}-${model}`,
    apiKey: "key",
    accessToken: "token",
    providerSpecificData: {},
  }));
});

describe("per-model individual fallback", () => {
  it("redirects to configured fallbackModel on upstream error", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      modelSettings: {
        "openai/gpt-4o": { fallbackModel: "anthropic/claude-sonnet-4" },
      },
    });
    mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => {
      if (modelInfo.provider === "openai") {
        return { success: false, status: 500, error: "boom", response: Response.json({ error: "boom" }, { status: 500 }) };
      }
      return { success: true, response: Response.json({ ok: true, servedBy: `${modelInfo.provider}/${modelInfo.model}` }) };
    });

    const res = await handleChat(requestFor("openai/gpt-4o"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, servedBy: "anthropic/claude-sonnet-4" });
  });

  it("redirects when provider has no active credentials", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      modelSettings: {
        "openai/gpt-4o": { fallbackModel: "anthropic/claude-sonnet-4" },
      },
    });
    mocks.getProviderCredentials.mockImplementation(async (provider, _excluded, model) => {
      if (provider === "openai") return null;
      return { connectionId: `conn-${provider}-${model}`, connectionName: provider, apiKey: "k", providerSpecificData: {} };
    });
    mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => ({
      success: true,
      response: Response.json({ servedBy: `${modelInfo.provider}/${modelInfo.model}` }),
    }));

    const res = await handleChat(requestFor("openai/gpt-4o"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ servedBy: "anthropic/claude-sonnet-4" });
  });

  it("prevents A -> B -> A fallback loops", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      modelSettings: {
        "openai/a": { fallbackModel: "anthropic/b" },
        "anthropic/b": { fallbackModel: "openai/a" },
      },
    });
    mocks.handleChatCore.mockImplementation(async ({ modelInfo }) => ({
      success: false,
      status: 502,
      error: `fail-${modelInfo.model}`,
      response: Response.json({ error: `fail-${modelInfo.model}` }, { status: 502 }),
    }));

    const res = await handleChat(requestFor("openai/a"));
    expect(res.status).toBe(502);
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(2);
  });

  it("does not redirect when stopped by user", async () => {
    mocks.getSettings.mockResolvedValue({
      requireApiKey: false,
      modelSettings: {
        "openai/a": { fallbackModel: "anthropic/b" },
      },
    });
    mocks.handleChatCore.mockResolvedValue({
      success: false,
      status: 499,
      stoppedByUser: true,
      response: Response.json({ error: "stopped" }, { status: 499 }),
    });

    const res = await handleChat(requestFor("openai/a"));
    expect(res.status).toBe(499);
    expect(mocks.handleChatCore).toHaveBeenCalledTimes(1);
  });

  it("PUT /api/models/settings validates, saves, and clears fallbackModel", async () => {
    mocks.getSettings.mockResolvedValue({ modelSettings: {} });

    const selfRes = await putModelSettings(new Request("http://localhost/api/models/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "openai/gpt-4o", value: { fallbackModel: "openai/gpt-4o" } }),
    }));
    expect(selfRes.status).toBe(400);

    const saveRes = await putModelSettings(new Request("http://localhost/api/models/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "openai/gpt-4o", value: { fallbackModel: " anthropic/claude-sonnet-4 " } }),
    }));
    expect(saveRes.status).toBe(200);
    expect(await saveRes.json()).toEqual({
      success: true,
      key: "openai/gpt-4o",
      value: { fallbackModel: "anthropic/claude-sonnet-4" },
    });

    mocks.getSettings.mockResolvedValue({
      modelSettings: { "openai/gpt-4o": { fallbackModel: "anthropic/claude-sonnet-4" } },
    });
    const clearRes = await putModelSettings(new Request("http://localhost/api/models/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "openai/gpt-4o", value: { fallbackModel: null } }),
    }));
    expect(clearRes.status).toBe(200);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({ modelSettings: {} });
  });
});
