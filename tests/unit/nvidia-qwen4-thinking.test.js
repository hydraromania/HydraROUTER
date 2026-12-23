import { describe, expect, it } from "vitest";

import { applyThinking } from "../../open-sse/translator/concerns/thinkingUnified.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { getThinkingLevels } from "../../open-sse/providers/thinkingLevels.js";

// NVIDIA NIM qwen4 answers 422 "input rejected by content safety screening"
// whenever DashScope's enable_thinking/thinking_budget is sent; it accepts the
// OpenAI reasoning_effort wire (none|low|high|xhigh).
const MODEL = "qwen/qwen4-35b-a3b";

describe("NVIDIA qwen4 uses OpenAI reasoning_effort, not enable_thinking", () => {
  it("never emits enable_thinking or thinking_budget", () => {
    for (const effort of ["none", "low", "high", "xhigh"]) {
      const body = { reasoning_effort: effort };
      applyThinking("openai", MODEL, body, "nvidia");
      expect(body.reasoning_effort, effort).toBe(effort);
      expect(body.enable_thinking, effort).toBeUndefined();
      expect(body.thinking_budget, effort).toBeUndefined();
    }
  });

  it("declares only the levels NIM accepts", () => {
    expect(getCapabilitiesForModel("nvidia", MODEL).thinkingFormat).toBe("openai");
    expect(getThinkingLevels("nvidia", MODEL)).toEqual(["none", "low", "high", "xhigh"]);
  });

  it("maps any level the model rejects to the highest permitted level", () => {
    for (const effort of ["minimal", "medium", "max", "ultra", "auto"]) {
      const body = { reasoning_effort: effort };
      applyThinking("openai", MODEL, body, "nvidia");
      expect(body.reasoning_effort, effort).toBe("xhigh");
    }
  });
});
