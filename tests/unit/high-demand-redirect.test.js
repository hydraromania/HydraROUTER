import { describe, expect, it } from "vitest";
import { isHighDemandError } from "../../open-sse/utils/error.js";

// Gemini returns 503 with this wording when a model is capacity-constrained.
// The chat handler must redirect to another model instead of rotating keys.
describe("isHighDemandError", () => {
  it("matches the Gemini 503 high-demand message", () => {
    const error = "[503]: This model is currently experiencing high demand. " +
      "Spikes in demand are usually temporary. Please try again later.";
    expect(isHighDemandError(503, error)).toBe(true);
  });

  it("matches a structured 503 UNAVAILABLE payload", () => {
    const error = JSON.stringify({
      error: { code: 503, message: "Model unavailable", status: "UNAVAILABLE" },
    });
    expect(isHighDemandError(503, error)).toBe(true);
  });

  it("does not treat a generic 503 as high demand", () => {
    expect(isHighDemandError(503, "[503]: Service Unavailable")).toBe(false);
  });

  it("requires a 503 status", () => {
    expect(isHighDemandError(429, "currently experiencing high demand")).toBe(false);
    expect(isHighDemandError(200, "currently experiencing high demand")).toBe(false);
  });

  it("handles object and empty error values", () => {
    expect(isHighDemandError(503, {
      error: { message: "This model is currently experiencing high demand." },
    })).toBe(true);
    expect(isHighDemandError(503, null)).toBe(false);
    expect(isHighDemandError(503, undefined)).toBe(false);
  });
});
