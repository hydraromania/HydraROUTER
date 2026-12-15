import { afterEach, describe, expect, it } from "vitest";
import { POST } from "../../src/app/api/monitoring/reroute/route.js";
import {
  startMonitoredRequest,
  consumeRerouteHint,
  clearRerouteHint,
} from "../../src/lib/requestMonitor.js";

function rerouteRequest(body) {
  return new Request("http://localhost/api/monitoring/reroute", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  clearRerouteHint("sk-client");
});

describe("POST /api/monitoring/reroute", () => {
  it("aborts the active request and queues the target for the client's retry", async () => {
    const requestId = `route-reroute-${Date.now()}`;
    const abortController = new AbortController();

    startMonitoredRequest({
      requestId,
      apiKey: "sk-provider",
      clientApiKey: "sk-client",
      clientModel: "anthropic/claude-sonnet-4-5",
      provider: "anthropic",
      providerModel: "claude-sonnet-4-5",
      abortController,
    });

    const response = await POST(rerouteRequest({ requestId, targetModel: "openai/gpt-4o" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(abortController.signal.aborted).toBe(true);
    expect(consumeRerouteHint("sk-client", "anthropic", "claude-sonnet-4-5")).toBe("openai/gpt-4o");
  });

  it("rejects a missing requestId", async () => {
    const response = await POST(rerouteRequest({ targetModel: "openai/gpt-4o" }));
    expect(response.status).toBe(400);
  });

  it("returns 404 for a request that is no longer active", async () => {
    const response = await POST(rerouteRequest({ requestId: "missing-request", targetModel: "openai/gpt-4o" }));
    expect(response.status).toBe(404);
  });
});
