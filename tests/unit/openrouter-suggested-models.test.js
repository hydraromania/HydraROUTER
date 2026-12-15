import { afterEach, describe, expect, it, vi } from "vitest";
import { FILTERS } from "../../src/app/api/providers/suggested-models/filters.js";
import { getModelsByProviderId } from "../../open-sse/config/providerModels.js";
import { getTtsVoicesForModel } from "../../open-sse/config/ttsModels.js";
import openrouterTts from "../../open-sse/handlers/ttsProviders/openrouter.js";

const registryIds = (kind) =>
  getModelsByProviderId("openrouter").filter((model) => model.kind === kind).map((model) => model.id);

describe("OpenRouter suggested free models", () => {
  const base = {
    context_length: 262144,
    pricing: { prompt: "0", completion: "0" },
    architecture: { output_modalities: ["text"] },
  };

  it("keeps zero-cost text chat models and drops paid-request media entries", () => {
    const rows = FILTERS["openrouter-free"]([
      { ...base, id: "free-chat:free", name: "Free Chat" },
      { ...base, id: "google/lyria-3-pro-preview", name: "Lyria Pro", pricing: { prompt: "0", completion: "0", request: "0.08" }, architecture: { output_modalities: ["text", "audio"] }, context_length: 1048576 },
      { ...base, id: "audio-only:free", name: "Audio Only", architecture: { output_modalities: ["audio"] } },
      { ...base, id: "missing-pricing", name: "Missing Pricing", pricing: undefined },
      { ...base, id: "small-context:free", name: "Small Context", context_length: 8192 },
    ]);

    expect(rows.map((row) => row.id)).toEqual(["free-chat:free"]);
  });

  it("exposes live free embeddings instead of the retired model", () => {
    const embeddingIds = registryIds("embedding");
    expect(embeddingIds).not.toContain("nvidia/llama-nemotron-embed-vl-1b-v2:free");
    expect(embeddingIds).toContain("nvidia/nemotron-3.5-embed-1b:free");
    expect(embeddingIds).toContain("nvidia/nemotron-3.5-embed-8b:free");
  });
});

// Verified against the live OpenRouter catalogs on 2026-12-15:
//   /api/v1/images/models, /api/v1/videos/models, /api/v1/models?output_modalities=audio
// plus a live probe: openai/gpt-4o-mini-tts → 400 "not a valid model ID".
describe("OpenRouter live media catalog", () => {
  it("keeps only live image and video models", () => {
    expect(registryIds("image")).toEqual([
      "openai/gpt-image-2",
      "google/gemini-3-pro-image",
      "black-forest-labs/flux-3-image",
    ]);
    expect(registryIds("video")).toEqual(["google/veo-3.1", "bytedance/seedance-2.0"]);
  });

  it("uses audio-output chat models for TTS instead of retired OpenAI TTS ids", () => {
    expect(registryIds("tts")).toEqual(["openai/gpt-audio", "openai/gpt-audio-mini"]);
    for (const id of registryIds("tts")) {
      expect(getTtsVoicesForModel("openrouter", id).length).toBeGreaterThan(0);
    }
  });
});

describe("OpenRouter TTS adapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("streams pcm16 audio and joins the SSE audio chunks", async () => {
    const events = [
      { choices: [{ delta: { audio: { data: "QUJD" } } }] },
      { choices: [{ delta: { audio: { data: "REVG" } } }] },
    ];
    const fetchMock = vi.fn(async () => ({
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(
            events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
          ));
          controller.close();
        },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await openrouterTts.synthesize("hello", "openai/gpt-audio-mini/alloy", { apiKey: "k" });

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.model).toBe("openai/gpt-audio-mini");
    expect(sent.audio).toEqual({ voice: "alloy", format: "pcm16" });
    expect(sent.stream).toBe(true);
    expect(sent.modalities).toEqual(["text", "audio"]);
    expect(result).toEqual({ base64: "QUJDREVG", format: "pcm16" });
  });
});
