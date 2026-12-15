import { describe, expect, it } from "vitest";
import { FILTERS } from "../../src/app/api/providers/suggested-models/filters.js";
import { getModelsByProviderId } from "../../open-sse/config/providerModels.js";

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
    const embeddingIds = getModelsByProviderId("openrouter")
      .filter((model) => model.kind === "embedding")
      .map((model) => model.id);
    expect(embeddingIds).not.toContain("nvidia/llama-nemotron-embed-vl-1b-v2:free");
    expect(embeddingIds).toContain("nvidia/nemotron-3.5-embed-1b:free");
    expect(embeddingIds).toContain("nvidia/nemotron-3.5-embed-8b:free");
  });
});
