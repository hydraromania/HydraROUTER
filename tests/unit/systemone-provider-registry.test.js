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
    expect(entry.models.find((model) => model.id === "thinkingmachines/inkling-2-mini")).toMatchObject({ contextLength: 1048576, rpm: 20, rpd: 200 });
    expect(entry.models.find((model) => model.id === "nemotron-3-ultra-550b-a55b")).toMatchObject({ contextLength: 1048576, rpm: 5, rpd: 20, upstreamModelId: "nvidia/nemotron-3-ultra-550b-a55b" });
  });

  it("configures NVIDIA and Gemini decision models", async () => {
    const nvidia = REGISTRY.find((e) => e.id === "nvidia");
    expect(nvidia?.models.find((m) => m.id === "perplexity-ai/pplx-decider-v1.3")?.kind).toBe("systemone");
    expect(nvidia?.models.find((m) => m.id === "nemotron-3.5-decision-8b")?.kind).toBe("systemone");
    expect(PROVIDER_MEDIA.nvidia?.systemoneConfig?.baseUrl).toBe("https://integrate.api.nvidia.com/v1/systemone");

    const gemini = REGISTRY.find((e) => e.id === "gemini");
    expect(gemini.serviceKinds).toContain("systemone");
    expect(gemini.models.find((m) => m.id === "gemini-decision-2")?.kind).toBe("systemone");
    expect(PROVIDER_MEDIA.gemini?.systemoneConfig?.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/decisions");
    expect(PROVIDER_MEDIA.gemini?.systemoneConfig?.authHeader).toBe("x-goog-api-key");

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ answers: { ok: { noul: 1 } }, usage: { total_input_tokens: 10 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    // Test Gemini mapping
    await handleSystemoneCore({
      body: { state: "test-state", questions: { ok: { type: "noul" } } },
      modelInfo: { provider: "gemini", model: "gemini-decision-2" },
      credentials: { apiKey: "gemini-key" },
    });
    const [, gInit] = fetchMock.mock.calls[0];
    expect(gInit.headers["x-goog-api-key"]).toBe("gemini-key");
    const gBody = JSON.parse(gInit.body);
    expect(gBody.input).toBe("test-state");
    expect(gBody.state).toBeUndefined();
  });
});
