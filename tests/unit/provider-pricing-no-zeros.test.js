import { describe, it, expect } from "vitest";
import { MODEL_PRICING, PROVIDER_PRICING, getPricingForModel } from "../../open-sse/providers/pricing.js";
import nvidiaRegistry from "../../open-sse/providers/registry/nvidia.js";

// Rates are $/1M tokens. Product rule: no model may carry an explicit zero —
// free-in-test models still show their channel rate (OpenRouter etc.).
const allRates = Object.values({ ...MODEL_PRICING, ...Object.fromEntries(Object.values(PROVIDER_PRICING).flatMap((m) => Object.entries(m))) });

describe("pricing has no zero rates", () => {
  it("MODEL_PRICING and PROVIDER_PRICING contain no 0 or negative field", () => {
    for (const rates of allRates) {
      for (const [field, value] of Object.entries(rates)) {
        expect(value, `${field}=${value}`).toBeGreaterThan(0);
      }
    }
  });

  it("every NVIDIA NIM registry id resolves to positive pricing", () => {
    expect(nvidiaRegistry.models.length).toBeGreaterThan(0);
    for (const model of nvidiaRegistry.models) {
      const pricing = getPricingForModel("nvidia", model.id);
      expect(pricing, `nvidia/${model.id}`).toBeTruthy();
      expect(pricing.input, `nvidia/${model.id} input`).toBeGreaterThan(0);
      expect(pricing.output, `nvidia/${model.id} output`).toBeGreaterThan(0);
    }
  });
});