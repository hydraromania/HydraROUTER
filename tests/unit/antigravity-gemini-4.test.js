import { describe, it, expect } from "vitest";
import { getModelUpstreamId } from "../../open-sse/config/providerModels.js";
import { AntigravityExecutor } from "../../open-sse/executors/antigravity.js";
import antigravityRegistry from "../../open-sse/providers/registry/antigravity.js";
import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { getThinkingLevels } from "../../open-sse/providers/thinkingLevels.js";
import { applyThinking, stripThinkingSuffix } from "../../open-sse/translator/concerns/thinkingUnified.js";
import { effortToThinkingLevel } from "../../open-sse/translator/concerns/thinking.js";
import { MODEL_PRICING } from "../../open-sse/providers/pricing.js";

const ag = antigravityRegistry.models;
const byId = (id) => ag.find((m) => m.id === id);

describe("Gemini 4 family in antigravity registry", () => {
  const expected = [
    ["gemini-helium", "gemini-helium-high(high)"],
    ["gemini-helium-low", "gemini-helium-low(low)"],
    ["gemini-helium-medium", "gemini-helium-medium(medium)"],
    ["gemini-helium-high", "gemini-helium-high(high)"],
    ["gemini-helium-xhigh", "gemini-helium-xhigh(xhigh)"],
    ["gemini-4-neon", "gemini-4-neon-high(high)"],
    ["gemini-4-neon-low", "gemini-4-neon-low(low)"],
    ["gemini-4-neon-medium", "gemini-4-neon-medium(medium)"],
    ["gemini-4-neon-high", "gemini-4-neon-high(high)"],
    ["gemini-4-neon-xhigh", "gemini-4-neon-xhigh(xhigh)"],
    ["gemini-4-hydrogen", "gemini-4-hydrogen-medium(medium)"],
    ["gemini-4-hydrogen-low", "gemini-4-hydrogen-low(low)"],
    ["gemini-4-hydrogen-medium", "gemini-4-hydrogen-medium(medium)"],
    ["gemini-4-hydrogen-high", "gemini-4-hydrogen-high(high)"],
    ["gemini-4-hydrogen-xhigh", "gemini-4-hydrogen-xhigh(xhigh)"],
    ["gemini-4-carbon", "gemini-4-carbon-medium(medium)"],
    ["gemini-4-carbon-low", "gemini-4-carbon-low(low)"],
    ["gemini-4-carbon-medium", "gemini-4-carbon-medium(medium)"],
    ["gemini-4-carbon-high", "gemini-4-carbon-high(high)"],
    ["gemini-pro-orchestrator", "gemini-pro-orchestrator"],
  ];
  it.each(expected)("registers %s → upstream %s", (id, upstream) => {
    expect(byId(id)?.upstreamModelId).toBe(upstream);
  });

  it("keeps the live 3.8 flash tiered upstream (fetchAvailableModels serves -tiered ids)", () => {
    expect(byId("gemini-3.8-flash-high")?.upstreamModelId).toBe("gemini-3.8-flash-tiered(high)");
    expect(byId("gemini-3.8-flash-medium")?.upstreamModelId).toBe("gemini-3.8-flash-tiered(medium)");
    expect(byId("gemini-3.8-flash-low")?.upstreamModelId).toBe("gemini-3.8-flash-tiered(low)");
  });

  it("registers the Nano Banana 3 image model as kind=image", () => {
    expect(byId("gemini-nano-banana-3")?.kind).toBe("image");
    expect(byId("gemini-nano-banana-3")?.imageGen).toBe(true);
  });
});

describe("Gemini 4 capabilities", () => {
  it("neon models get 512K context, gemini-level thinking, xhigh advertised", () => {
    for (const id of ["gemini-4-neon", "gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"]) {
      const caps = getCapabilitiesForModel("antigravity", id);
      expect(caps.contextWindow).toBe(524288);
      expect(caps.thinkingFormat).toBe("gemini-level");
      expect(caps.thinkingCanDisable).toBe(false);
      expect(caps.reasoning).toBe(true);
    }
    expect(getThinkingLevels("antigravity", "gemini-4-neon-high")).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("helium models get 1M context, gemini-level thinking, and xhigh advertised", () => {
    for (const id of ["gemini-helium", "gemini-helium-low", "gemini-helium-medium", "gemini-helium-high", "gemini-helium-xhigh"]) {
      const caps = getCapabilitiesForModel("antigravity", id);
      expect(caps.contextWindow).toBe(1048576);
      expect(caps.thinkingFormat).toBe("gemini-level");
      expect(caps.thinkingCanDisable).toBe(false);
      expect(caps.reasoning).toBe(true);
    }
    expect(getThinkingLevels("antigravity", "gemini-helium-xhigh")).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("hydrogen models get 1M context and xhigh advertised", () => {
    const caps = getCapabilitiesForModel("antigravity", "gemini-4-hydrogen-high");
    expect(caps.contextWindow).toBe(1048576);
    expect(caps.thinkingFormat).toBe("gemini-level");
    expect(getThinkingLevels("antigravity", "gemini-4-hydrogen-xhigh")).toEqual(["low", "medium", "high", "xhigh"]);
  });

  it("carbon/argon stay 3-level (no xhigh)", () => {
    expect(getThinkingLevels("antigravity", "gemini-4-carbon-high")).toEqual(["low", "medium", "high"]);
    expect(getThinkingLevels("antigravity", "gemini-4-argon-high")).toEqual(["low", "medium", "high"]);
  });
});

describe("Gemini 4 upstream id resolution", () => {
  it("resolves xhigh tier variants (direct ids and parenthesized suffix)", () => {
    expect(getModelUpstreamId("ag", "gemini-helium")).toBe("gemini-helium-high(high)");
    expect(getModelUpstreamId("ag", "gemini-helium(xhigh)")).toBe("gemini-helium-xhigh(xhigh)");
    expect(getModelUpstreamId("ag", "gemini-helium-xhigh")).toBe("gemini-helium-xhigh(xhigh)");
    expect(getModelUpstreamId("ag", "gemini-4-neon-xhigh")).toBe("gemini-4-neon-xhigh(xhigh)");
    expect(getModelUpstreamId("ag", "gemini-4-hydrogen(xhigh)")).toBe("gemini-4-hydrogen-xhigh(xhigh)");
    expect(getModelUpstreamId("ag", "gemini-4-hydrogen-xhigh")).toBe("gemini-4-hydrogen-xhigh(xhigh)");
    expect(getModelUpstreamId("ag", "gemini-4-neon")).toBe("gemini-4-neon-high(high)");
    expect(getModelUpstreamId("ag", "gemini-4-hydrogen")).toBe("gemini-4-hydrogen-medium(medium)");
  });
});

describe("Gemini 4 thinking levels on the wire", () => {
  const makeBody = (model) => ({
    model: stripThinkingSuffix(model),
    request: { contents: [{ role: "user", parts: [{ text: "hello" }] }], generationConfig: {} },
  });

  it("passes xhigh through for helium (advertised level)", () => {
    const body = makeBody("gemini-helium-xhigh(xhigh)");
    applyThinking("antigravity", "gemini-helium-xhigh(xhigh)", body, "antigravity");
    expect(body.request.generationConfig.thinkingConfig.thinkingLevel).toBe("xhigh");
    expect(body.request.generationConfig.thinkingConfig.includeThoughts).toBe(true);
  });

  it("passes xhigh through for neon (advertised level)", () => {
    const body = makeBody("gemini-4-neon-xhigh(xhigh)");
    applyThinking("antigravity", "gemini-4-neon-xhigh(xhigh)", body, "antigravity");
    expect(body.request.generationConfig.thinkingConfig.thinkingLevel).toBe("xhigh");
    expect(body.request.generationConfig.thinkingConfig.includeThoughts).toBe(true);
  });

  it("clamps xhigh to high for models without it (gemini-3.8 flash)", () => {
    const body = makeBody("gemini-3.8-flash-tiered(xhigh)");
    applyThinking("antigravity", "gemini-3.8-flash-tiered(xhigh)", body, "antigravity");
    expect(body.request.generationConfig.thinkingConfig.thinkingLevel).toBe("high");
  });

  it("clamps xhigh to high for carbon (no xhigh tier)", () => {
    const body = makeBody("gemini-4-carbon-high(xhigh)");
    applyThinking("antigravity", "gemini-4-carbon-high(xhigh)", body, "antigravity");
    expect(body.request.generationConfig.thinkingConfig.thinkingLevel).toBe("high");
  });

  it("keeps minimal→low clamp for Gemini 4 (cannot disable thinking)", () => {
    const body = makeBody("gemini-4-hydrogen-medium(minimal)");
    applyThinking("antigravity", "gemini-4-hydrogen-medium(minimal)", body, "antigravity");
    expect(body.request.generationConfig.thinkingConfig.thinkingLevel).toBe("low");
  });

  it("effortToThinkingLevel passes xhigh through, maps max→xhigh", () => {
    expect(effortToThinkingLevel("xhigh")).toBe("xhigh");
    expect(effortToThinkingLevel("max")).toBe("xhigh");
    expect(effortToThinkingLevel("high")).toBe("high");
    expect(effortToThinkingLevel("none")).toBe("minimal");
  });

  it("AntigravityExecutor produces an xhigh thinking config end-to-end", () => {
    const body = makeBody("gemini-4-neon-xhigh(xhigh)");
    applyThinking("antigravity", "gemini-4-neon-xhigh(xhigh)", body, "antigravity");
    const executor = new AntigravityExecutor();
    const finalBody = executor.transformRequest("gemini-4-neon-xhigh", body, false, { projectId: "test-project" });
    expect(finalBody.request.generationConfig.thinkingConfig.thinkingLevel).toBe("xhigh");
    expect(finalBody.model).toBe("gemini-4-neon-xhigh");
  });
});

describe("Gemini 4 pricing entries", () => {
  it.each([
    "gemini-helium", "gemini-helium-low", "gemini-helium-medium", "gemini-helium-high", "gemini-helium-xhigh",
    "gemini-4-neon", "gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh",
    "gemini-4-hydrogen", "gemini-4-hydrogen-low", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-high", "gemini-4-hydrogen-xhigh",
    "gemini-4-carbon", "gemini-4-carbon-low", "gemini-4-carbon-medium", "gemini-4-carbon-high",
    "gemini-pro-orchestrator", "gemini-4-argon-low", "gemini-4-argon-medium", "gemini-4-argon-high",
  ])("has pricing for %s", (id) => {
    expect(MODEL_PRICING[id]).toBeTruthy();
  });
});
