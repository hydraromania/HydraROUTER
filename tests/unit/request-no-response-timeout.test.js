import { describe, expect, it, vi } from "vitest";
import { startMonitoredRequest, getActiveRequests, finishMonitoredRequest } from "../../src/lib/requestMonitor.js";

describe("requestMonitor timeouts", () => {
  it("triggers timeout and reroute when upstream does not respond within NO_RESPONSE_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    const onReroute = vi.fn();
    const abortController = new AbortController();
    const requestId = "test-no-response-" + Date.now();

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "gemini-3.6-flash",
      provider: "gemini",
      providerModel: "gemini-3.6-flash",
      abortController,
      onReroute,
    });

    // Advance timers by 121 seconds
    await vi.advanceTimersByTimeAsync(121000);

    const req = getActiveRequests().find((r) => r.id === requestId);
    expect(req.status).toBe("error");
    expect(req.error).toBe("No response timeout (>120s)");
    expect(abortController.signal.aborted).toBe(true);
    expect(onReroute).toHaveBeenCalled();

    finishMonitoredRequest(requestId);
    vi.useRealTimers();
  });
});
