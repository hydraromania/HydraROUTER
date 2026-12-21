import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveSmartChoice, normalizeRouterModels } from "../../src/sse/services/systemoneRouter.js";
import { handleSystemoneCore } from "../../open-sse/handlers/systemoneCore.js";

const log = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} };
const body = { messages: [{ role: "user", content: "write a quicksort in rust" }] };
const models = ["cx/gpt-6-luna", "deepseek/deepseek-v4-pro"];

vi.mock("../../src/sse/services/model.js", () => ({
  getModelInfo: async (model) => {
    const [provider, id] = model.split("/", 2);
    return { provider, model: id ?? provider };
  },
}));

vi.mock("../../src/sse/services/auth.js", () => ({
  getProviderCredentials: async (provider) => ({ provider, apiKey: "test-key" }),
}));

vi.mock("../../src/sse/services/tokenRefresh.js", () => ({
  checkAndRefreshToken: async (_provider, creds) => creds,
}));

vi.mock("../../open-sse/handlers/systemoneCore.js", () => ({
  handleSystemoneCore: vi.fn(),
}));

function routeResponse(choice, confidence = 0.9) {
  const json = { answers: { route: { choice, confidence, probabilities: { [models[0]]: 0.8, [models[1]]: 0.2 } } } };
  return {
    success: true,
    status: 200,
    response: { json: async () => json },
  };
}

describe("System One router ordered failover", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizeRouterModels trims junk and keeps order; defaults to oc/jev-1.13-free", () => {
    expect(normalizeRouterModels(" oc/a ")).toEqual(["oc/a"]);
    expect(normalizeRouterModels([" oc/a ", "oc/b", "", 42, null])).toEqual(["oc/a", "oc/b"]);
    expect(normalizeRouterModels([])).toEqual(["oc/jev-1.13-free"]);
    expect(normalizeRouterModels(undefined)).toEqual(["oc/jev-1.13-free"]);
  });

  it("falls back to the next router when the first one fails", async () => {
    handleSystemoneCore.mockResolvedValueOnce({ success: false, status: 500 });
    handleSystemoneCore.mockResolvedValueOnce(routeResponse(models[0]));

    const route = await resolveSmartChoice({
      body,
      models,
      routerModel: ["oc/router-a", "oc/router-b"],
      log,
    });

    expect(handleSystemoneCore).toHaveBeenCalledTimes(2);
    expect(handleSystemoneCore.mock.calls[0][0].modelInfo.model).toBe("router-a");
    expect(handleSystemoneCore.mock.calls[1][0].modelInfo.model).toBe("router-b");
    expect(route?.choice).toBe(models[0]);
    expect(route?.routerModel).toBe("oc/router-b");
  });

  it("returns the first router's answer without calling the second", async () => {
    handleSystemoneCore.mockResolvedValueOnce(routeResponse(models[1]));

    const route = await resolveSmartChoice({
      body,
      models,
      routerModel: ["oc/router-a", "oc/router-b"],
      log,
    });

    expect(handleSystemoneCore).toHaveBeenCalledTimes(1);
    expect(route?.choice).toBe(models[1]);
  });

  it("returns null when every router fails (combo falls open to model order)", async () => {
    handleSystemoneCore.mockResolvedValue({ success: false, status: 500 });

    const route = await resolveSmartChoice({
      body,
      models,
      routerModel: ["oc/router-a", "oc/router-b"],
      log,
    });

    expect(handleSystemoneCore).toHaveBeenCalledTimes(2);
    expect(route).toBeNull();
  });

  it("still accepts a legacy single-string routerModel", async () => {
    handleSystemoneCore.mockResolvedValueOnce(routeResponse(models[0]));

    const route = await resolveSmartChoice({
      body,
      models,
      routerModel: "oc/router-a",
      log,
    });

    expect(handleSystemoneCore).toHaveBeenCalledTimes(1);
    expect(route?.choice).toBe(models[0]);
  });
});
