import { describe, expect, it } from "vitest";
import { FILTERS } from "../../src/app/api/providers/suggested-models/filters.js";
import opencode from "../../open-sse/providers/registry/opencode.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { getThinkingLevels } from "../../open-sse/providers/thinkingLevels.js";

const model = (id, price, context = 200000) => ({
  id,
  name: id,
  limit: { context },
  cost: { text: { input: { price }, output: { price } } },
});

describe("OpenCode suggested free models", () => {
  it("uses live prices instead of the model id suffix", () => {
    const result = FILTERS["opencode-free"]([
      model("big-pickle", 0),
      model("deepseek-v4.1-flash-free", 0),
      model("deepseek-v4-flash-free", 0.48),
      model("paid-model", 2),
    ]);
    expect(result.map((item) => item.id)).toEqual(["big-pickle", "deepseek-v4.1-flash-free"]);
    expect(result[0].contextLength).toBe(200000);
  });

  it("keeps the static free catalogue and capabilities current", () => {
    expect(opencode.models.map((item) => item.id)).toEqual([
      "big-pickle",
      "mimo-v2.6-flash-free",
      "deepseek-v4.1-flash-free",
      "iceman-free",
      "nemotron-3.5-super-vl-free",
      "jev-1.13-free",
      "nemotron-3.5-lightning-free",
      "hy4-flash-free",
      "subq-savant-1.4-free",
      "muse-ember-1.1-free",
      "flint-v1.1-free",
    ]);
    expect(getCapabilitiesForModel("opencode", "nemotron-3.5-super-vl-free")).toMatchObject({
      vision: true,
      contextWindow: 1048576,
    });
    expect(getThinkingLevels("opencode", "subq-savant-1.4-free")).toEqual(["low", "high", "max"]);
    expect(getThinkingLevels("opencode", "muse-ember-1.1-free")).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
  });
});
