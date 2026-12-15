import { describe, expect, it } from "vitest";
import { createStreamController } from "../../open-sse/utils/streamHandler.js";
import { startMonitoredRequest, getActiveRequests } from "../../src/lib/requestMonitor.js";

describe("stream controller terminal states", () => {
  it("marks the monitored request error on client disconnect", () => {
    const requestId = "test-stream-disconnect-" + Date.now();
    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
      abortController: new AbortController(),
    });

    const controller = createStreamController({ requestId, provider: "openai", model: "gpt-4o" });
    controller.handleDisconnect("client_closed");

    const req = getActiveRequests().find((r) => r.id === requestId);
    expect(req.status).toBe("error");
    expect(req.error).toBe("Client disconnected (client_closed)");
    expect(typeof req.endTime).toBe("number");
  });

  it("marks the monitored request error on transport stall", () => {
    const requestId = "test-stream-stall-" + Date.now();
    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "openai/gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
      abortController: new AbortController(),
    });

    const controller = createStreamController({ requestId, provider: "openai", model: "gpt-4o" });
    controller.handleError(new Error("stream stall timeout"));

    const req = getActiveRequests().find((r) => r.id === requestId);
    expect(req.status).toBe("error");
    expect(req.error).toBe("stream stall timeout");
    expect(typeof req.endTime).toBe("number");
  });
});
