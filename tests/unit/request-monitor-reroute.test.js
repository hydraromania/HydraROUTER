import { afterEach, describe, expect, it, vi } from "vitest";
import {
  startMonitoredRequest,
  updateMonitoredRequest,
  finishMonitoredRequest,
  manualRerouteRequest,
  consumeRerouteHint,
  clearRerouteHint,
  getActiveRequests,
} from "../../src/lib/requestMonitor.js";

function findRequest(id) {
  return getActiveRequests().find((request) => request.id === id);
}

afterEach(() => {
  vi.useRealTimers();
  clearRerouteHint(null);
  clearRerouteHint("sk-client");
});

describe("requestMonitor reroute and watchdog", () => {
  it("keeps the thinking watchdog armed after a role-only chunk", async () => {
    vi.useFakeTimers();
    const onReroute = vi.fn();
    const abortController = new AbortController();
    const requestId = `thinking-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
      abortController,
      onReroute,
    });

    updateMonitoredRequest(requestId, { hasStreamStarted: false, isThinking: false });
    updateMonitoredRequest(requestId, { hasStreamStarted: true, isThinking: false });
    updateMonitoredRequest(requestId, { isThinking: true });

    await vi.advanceTimersByTimeAsync(61000);

    const request = findRequest(requestId);
    expect(request.status).toBe("error");
    expect(request.error).toBe("Thinking timeout (>60s)");
    expect(request.isThinking).toBe(false);
    expect(abortController.signal.aborted).toBe(true);
    expect(onReroute).toHaveBeenCalled();
  });

  it("times out when headers arrived but no token was ever produced", async () => {
    vi.useFakeTimers();
    const abortController = new AbortController();
    const requestId = `headers-only-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
      abortController,
    });

    updateMonitoredRequest(requestId, { hasResponded: true });
    await vi.advanceTimersByTimeAsync(121000);

    const request = findRequest(requestId);
    expect(request.status).toBe("error");
    expect(request.error).toBe("No response timeout (>120s)");
    expect(abortController.signal.aborted).toBe(true);
  });

  it("does not let a late completion overwrite a timeout", async () => {
    vi.useFakeTimers();
    const requestId = `late-complete-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
      abortController: new AbortController(),
    });

    await vi.advanceTimersByTimeAsync(121000);
    finishMonitoredRequest(requestId, "completed");

    const request = findRequest(requestId);
    expect(request.status).toBe("error");
  });

  it("aborts the upstream and records the manual target on reroute", async () => {
    vi.useFakeTimers();
    const abortController = new AbortController();
    const requestId = `manual-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      providerModel: "claude-sonnet-4-5",
      abortController,
    });

    const success = manualRerouteRequest(requestId, "openai/gpt-4o");
    expect(success).toBe(true);
    expect(abortController.signal.aborted).toBe(true);

    const request = findRequest(requestId);
    expect(request.status).toBe("error");
    expect(request.targetModel).toBe("openai/gpt-4o");
    expect(request.manualRerouted).toBe(true);

    await vi.advanceTimersByTimeAsync(1100);
  });

  it("reports failure when the request cannot be aborted or rerouted", () => {
    const requestId = `no-abort-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
    });

    expect(manualRerouteRequest(requestId, "openai/gpt-4o-mini")).toBe(false);
    finishMonitoredRequest(requestId, "completed");
  });

  it("applies the manual target to the client's next request for the same source model", () => {
    const requestId = `manual-hint-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-provider",
      clientApiKey: "sk-client",
      clientModel: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      providerModel: "claude-sonnet-4-5",
      abortController: new AbortController(),
    });

    expect(manualRerouteRequest(requestId, "openai/gpt-4o")).toBe(true);

    expect(consumeRerouteHint("sk-client", "anthropic", "claude-sonnet-4-5")).toBe("openai/gpt-4o");
    expect(consumeRerouteHint("sk-client", "anthropic", "claude-sonnet-4-5")).toBeNull();
  });

  it("keeps the reroute hint scoped to its client and source model", () => {
    const requestId = `manual-hint-scope-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-provider",
      clientApiKey: "sk-client",
      clientModel: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      providerModel: "claude-sonnet-4-5",
      abortController: new AbortController(),
    });

    manualRerouteRequest(requestId, "openai/gpt-4o");

    expect(consumeRerouteHint("other-client", "anthropic", "claude-sonnet-4-5")).toBeNull();
    expect(consumeRerouteHint("sk-client", "openai", "gpt-4o")).toBeNull();
    expect(consumeRerouteHint("sk-client", "anthropic", "claude-sonnet-4-5")).toBe("openai/gpt-4o");
  });

  it("expires the reroute hint after two minutes", async () => {
    vi.useFakeTimers();
    const requestId = `manual-hint-expiry-${Date.now()}`;

    startMonitoredRequest({
      requestId,
      apiKey: "sk-provider",
      clientApiKey: "sk-client",
      clientModel: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      providerModel: "claude-sonnet-4-5",
      abortController: new AbortController(),
    });

    manualRerouteRequest(requestId, "openai/gpt-4o");
    await vi.advanceTimersByTimeAsync(121000);

    expect(consumeRerouteHint("sk-client", "anthropic", "claude-sonnet-4-5")).toBeNull();
  });
});
