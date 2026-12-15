import { describe, expect, it } from "vitest";
import { startMonitoredRequest, finishMonitoredRequest } from "../../src/lib/requestMonitor.js";

// NVIDIA free-tier endpoints can queue for minutes before the first token.
// The registry declares per-model watchdog budgets; the monitor must honor them
// instead of applying the generic 120s/60s defaults.
describe("nvidia slow model monitor timeouts", () => {
  it("uses the per-model no-response/thinking budgets declared in the registry", () => {
    const req = startMonitoredRequest({
      requestId: "nv-slow-" + Date.now(),
      provider: "nvidia",
      providerModel: "z-ai/glm-5-3-flash",
      clientModel: "nvidia/z-ai/glm-5-3-flash",
      abortController: new AbortController(),
    });

    expect(req.noResponseTimeoutMs).toBe(300000);
    expect(req.thinkingTimeoutMs).toBe(180000);
    finishMonitoredRequest(req.id);
  });

  it("keeps the generic defaults for models without an override", () => {
    const req = startMonitoredRequest({
      requestId: "generic-" + Date.now(),
      provider: "gemini",
      providerModel: "gemini-3.6-flash",
      clientModel: "gemini/gemini-3.6-flash",
      abortController: new AbortController(),
    });

    expect(req.noResponseTimeoutMs).toBe(120000);
    expect(req.thinkingTimeoutMs).toBe(60000);
    finishMonitoredRequest(req.id);
  });
});
