import { describe, expect, it } from "vitest";
import { detectRequiredCapabilities, reorderByCapabilities, withWebSearchFallback } from "../../open-sse/services/combo.js";
import { openaiToGeminiRequest } from "../../open-sse/translator/request/openai-to-gemini.js";

const fallback = "gemini/gemini-2.5-flash";

describe("chat web_search fallback", () => {
  it("detects a hosted web_search tool", () => {
    const required = detectRequiredCapabilities({
      messages: [{ role: "user", content: "search this" }],
      tools: [{ type: "web_search" }],
    });
    expect(required.has("search")).toBe(true);
  });

  it("appends Gemini as the last recovery candidate", () => {
    const models = ["nvidia/moonshotai/kimi-k3"];
    expect(withWebSearchFallback(models, new Set(["search"]))).toEqual([...models, fallback]);
    expect(withWebSearchFallback(models, new Set())).toBe(models);
  });

  it("prioritizes Gemini when the requested model cannot search", () => {
    const models = ["nvidia/moonshotai/kimi-k3", fallback];
    expect(reorderByCapabilities(models, new Set(["search"]))[0]).toBe(fallback);
  });

  it("maps OpenAI web_search to Gemini google_search", () => {
    const out = openaiToGeminiRequest("gemini-2.5-flash", {
      messages: [{ role: "user", content: "search this" }],
      tools: [{ type: "web_search" }],
    });
    expect(out.tools).toEqual([{ google_search: {} }]);
  });
});
