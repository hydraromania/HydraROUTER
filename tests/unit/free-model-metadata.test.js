import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getCombos: vi.fn(),
  getCustomModels: vi.fn(),
  getModelAliases: vi.fn(),
}));

vi.mock("@/lib/localDb", () => db);
vi.mock("@/lib/disabledModelsDb", () => ({
  getDisabledModels: vi.fn(async () => ({})),
}));

const {
  getFreeModelMetadata,
  hasFreeModelEvidence,
  hasPaidModelEvidence,
  isFreeModelId,
  isFreeModelMetadata,
} = await import("../../open-sse/providers/models/freeMetadata.js");
const {
  getPricingForModel,
  PROVIDER_PRICING,
  ZERO_PRICING,
} = await import("../../open-sse/providers/pricing.js");
const {
  buildModelsList,
  GET,
} = await import("../../src/app/api/v1/models/route.js");
const {
  clearCompatibleModelCatalogCache,
} = await import("../../src/lib/modelCatalog/compatibleCatalogCache.js");
const { GET: GET_MODEL_INFO } = await import("../../src/app/api/v1/models/info/route.js");

const COMPATIBLE_PROVIDER = "openai-compatible-test";

function compatibleConnection(apiKey = "test-key") {
  return {
    id: 1,
    provider: COMPATIBLE_PROVIDER,
    isActive: true,
    apiKey,
    providerSpecificData: {
      prefix: "oct",
      baseUrl: "http://127.0.0.1:43123/v1",
      enabledModels: [],
    },
  };
}

function catalogResponse(models) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ data: models }),
  };
}

describe("free-model evidence", () => {
  it("recognizes established free-id conventions", () => {
    expect(isFreeModelId("vendor/model:free")).toBe(true);
    expect(isFreeModelId("vendor/model-free")).toBe(true);
    expect(isFreeModelId("vendor/model-free-thinking")).toBe(true);
    expect(isFreeModelId("cline-free/deepseek-v4.1-flash")).toBe(true);
    expect(isFreeModelId("kilo-auto/free")).toBe(true);
    expect(isFreeModelId("vendor/paid-model")).toBe(false);
  });

  it("uses explicit provider evidence and zero pricing", () => {
    expect(isFreeModelMetadata("custom", { id: "model", is_free: true })).toBe(true);
    expect(isFreeModelMetadata("custom", { id: "model", is_free: "true" })).toBe(true);
    expect(isFreeModelMetadata("custom", {
      id: "model",
      pricing: { prompt: "0", completion: "0" },
    })).toBe(true);
    expect(hasFreeModelEvidence({ pricing: { isFree: true } })).toBe(true);
  });

  it("does not infer cost from a display name or non-price limits", () => {
    expect(isFreeModelMetadata("custom", {
      id: "paid-model",
      name: "Paid Model (Free)",
    })).toBe(false);
    expect(isFreeModelMetadata("custom", {
      id: "model",
      is_free: true,
      pricing: {
        prompt: "0",
        completion: "0",
        context_length: 128000,
        max_tokens: 4096,
        discount: 0.5,
      },
    })).toBe(true);
  });

  it("lets supplied positive pricing veto an optimistic free marker", () => {
    expect(isFreeModelMetadata(
      "custom",
      { id: "model", is_free: true },
      { input: 0.1, output: 0.2 },
    )).toBe(false);
  });

  it("keeps explicit provider evidence when no local rate is configured", () => {
    // Canonical cross-provider pricing is only an estimate; it is never
    // passed in as paid evidence for a provider that marks a model free.
    expect(isFreeModelMetadata("custom", { id: "gpt-4o", is_free: true })).toBe(true);
    expect(getFreeModelMetadata("custom", { id: "gpt-4o", is_free: true })).toMatchObject({
      is_free: true,
      isFree: true,
    });
  });

  it("lets paid evidence veto optimistic free markers", () => {
    expect(hasPaidModelEvidence({ isFree: false })).toBe(true);
    expect(hasPaidModelEvidence({ tier: "paid" })).toBe(true);
    expect(hasPaidModelEvidence({
      pricing: { prompt: "0", completion: "0", request: "0.25" },
    })).toBe(true);
    expect(isFreeModelMetadata("custom", {
      id: "model:free",
      is_free: false,
    })).toBe(false);
  });

  it("keeps known provider/model exceptions scoped by their evidence", () => {
    expect(isFreeModelId("gpt-oss-120b", "api-airforce")).toBe(true);
    expect(isFreeModelId("gpt-oss-120b", "other-provider")).toBe(false);
    expect(getPricingForModel("api-airforce", "gpt-oss-120b")).toEqual(ZERO_PRICING);
    expect(isFreeModelId("big-pickle", "opencode-zen")).toBe(true);
    expect(isFreeModelId("big-pickle", "other-provider")).toBe(false);
    expect(getPricingForModel("opencode-zen", "big-pickle")).toEqual(ZERO_PRICING);
  });

  it("does not price ordinary models as free", () => {
    expect(getPricingForModel("openai", "gpt-4o")).not.toEqual(ZERO_PRICING);
    expect(getFreeModelMetadata("openai", { id: "gpt-4o" })).toEqual({});
  });

  it("keeps an explicit provider rate authoritative over a free-looking id", () => {
    const provider = "__free-evidence-test__";
    PROVIDER_PRICING[provider] = {
      "vendor/model-free": { input: 0.25, output: 0.5 },
    };
    try {
      const pricing = getPricingForModel(provider, "vendor/model-free");
      expect(pricing).toEqual({ input: 0.25, output: 0.5 });
      expect(getFreeModelMetadata(
        provider,
        { id: "vendor/model-free" },
        pricing,
      )).toEqual({});
    } finally {
      delete PROVIDER_PRICING[provider];
    }
  });

  it("publishes both OpenRouter and dashboard free spellings", () => {
    expect(getFreeModelMetadata("custom", { id: "model:free" })).toMatchObject({
      is_free: true,
      isFree: true,
      pricing: {
        prompt: "0",
        completion: "0",
        input: 0,
        output: 0,
      },
    });
  });
});

describe("/v1/models free metadata", () => {
  let fetchMock;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    clearCompatibleModelCatalogCache();
    db.getProviderConnections.mockResolvedValue([compatibleConnection()]);
    db.getCombos.mockResolvedValue([]);
    db.getCustomModels.mockResolvedValue([]);
    db.getModelAliases.mockResolvedValue({});
    fetchMock = vi.fn(async () => catalogResponse([
      { id: "vendor/free-model:free", pricing: { prompt: "0", completion: "0" } },
      { id: "vendor/explicit-free", is_free: true },
      { id: "vendor/gpt-4o", is_free: true },
      { id: "vendor/paid-model", pricing: { prompt: "0.1", completion: "0.2" } },
    ]));
    vi.stubGlobal("fetch", fetchMock);
  });

  it("preserves per-model free evidence from a compatible provider", async () => {
    const models = await buildModelsList(["llm"]);
    const byId = new Map(models.map((model) => [model.id, model]));

    expect(byId.get("oct/vendor/free-model:free")).toMatchObject({
      is_free: true,
      isFree: true,
      pricing: { prompt: "0", completion: "0" },
    });
    expect(byId.get("oct/vendor/explicit-free")).toMatchObject({
      is_free: true,
      isFree: true,
    });
    // A provider that explicitly marks a canonically-priced model as free
    // keeps its free flag: the cross-provider price table is an estimate and
    // must not override provider evidence.
    expect(byId.get("oct/vendor/gpt-4o")).toMatchObject({
      is_free: true,
      isFree: true,
    });
    expect(byId.get("oct/vendor/paid-model").is_free).toBeUndefined();
  });

  it("reuses the cached compatible-provider catalogue across requests", async () => {
    await buildModelsList(["llm"]);
    await buildModelsList(["llm"]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("supports filtering the published catalog to free models", async () => {
    const response = await GET(new Request("http://router.test/v1/models?free=true"));
    const body = await response.json();

    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.some((model) => model.id === "oct/vendor/paid-model")).toBe(false);
    expect(body.data.every((model) => model.is_free === true)).toBe(true);
  });

  it("resolves a provider id through /v1/models/info and publishes free metadata", async () => {
    const response = await GET_MODEL_INFO(new Request(
      "http://router.test/v1/models/info?id=opencode-zen/big-pickle",
    ));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      id: "opencode-zen/big-pickle",
      is_free: true,
      isFree: true,
      pricing: { prompt: "0", completion: "0" },
    });
  });

  it("publishes free metadata for a static model through /v1/models/info", async () => {
    const response = await GET_MODEL_INFO(new Request(
      "http://router.test/v1/models/info?id=ocz/deepseek-v4-flash-free",
    ));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      id: "ocz/deepseek-v4-flash-free",
      is_free: true,
      isFree: true,
      pricing: { prompt: "0", completion: "0" },
    });
  });
});
