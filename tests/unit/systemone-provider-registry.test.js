import { describe, expect, it, vi, afterEach } from "vitest";
import REGISTRY from "../../open-sse/providers/registry/index.js";
import { PROVIDER_MEDIA } from "../../open-sse/providers/index.js";
import { handleSystemoneCore } from "../../open-sse/handlers/systemoneCore.js";
import { getProviderByAlias } from "../../src/shared/constants/providers.js";

describe("System One provider registry", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the oc dashboard alias mapped to OpenCode Free", () => {
    const entry = REGISTRY.find((provider) => provider.id === "opencode");
    expect(entry?.alias).toBe("oc");
    expect(entry?.serviceKinds).toContain("systemone");
    expect(entry?.models.find((model) => model.id === "jev-1.13-free")?.kind).toBe("systemone");
    expect(getProviderByAlias("oc")?.id).toBe("opencode");
  });

  it("marks NVIDIA as an API-key provider and drops retired embedding models", () => {
    const entry = REGISTRY.find((provider) => provider.id === "nvidia");
    expect(entry.category).toBe("apikey");
    expect(entry.hasFree).toBeUndefined();
    expect(entry.models.some((model) => model.id.includes("nemotron-3_5-embed"))).toBe(false);
    expect(entry.models.find((model) => model.id === "thinkingmachines/inkling-2-small")).toMatchObject({ rpm: 20, rpd: 200 });
  });

  it("configures NVIDIA Perplexity Decider on the native System One endpoint", async () => {
    const entry = REGISTRY.find((provider) => provider.id === "nvidia");
    expect(entry?.models.find((model) => model.id === "perplexity-ai/pplx-decider-v1.3")?.kind).toBe("systemone");
    expect(PROVIDER_MEDIA.nvidia?.systemoneConfig?.baseUrl).toBe("https://integrate.api.nvidia.com/v1/systemone");

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ answers: { probe: { type: "noul", noul: 0.9 } } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await handleSystemoneCore({
      body: { state: "s", questions: { probe: { type: "noul", instructions: "i" } } },
      modelInfo: { provider: "nvidia", model: "perplexity-ai/pplx-decider-v1.3" },
      credentials: { apiKey: "key" },
    });

    expect(result.success).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://integrate.api.nvidia.com/v1/systemone");
    expect(init.headers.Authorization).toBe("Bearer key");
    expect(JSON.parse(init.body).model).toBe("perplexity-ai/pplx-decider-v1.3");
  });
});
