import { describe, expect, it } from "vitest";
import { createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";
import { startMonitoredRequest, getActiveRequests } from "../../src/lib/requestMonitor.js";

describe("passthrough stream monitoring", () => {
  it("updates hasStreamStarted when receiving chunks in passthrough mode", async () => {
    const requestId = "test-passthrough-req-" + Date.now();
    startMonitoredRequest({
      requestId,
      apiKey: "sk-test",
      clientModel: "gpt-4o",
      provider: "openai",
      providerModel: "gpt-4o",
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
        controller.close();
      },
    });

    const passthroughStream = createPassthroughStreamWithLogger(
      "openai", null, "gpt-4o", "conn-1", null, null, "sk-test", null, requestId
    );

    const output = stream.pipeThrough(passthroughStream);
    const reader = output.getReader();
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }

    const active = getActiveRequests();
    const req = active.find((r) => r.id === requestId);
    expect(req).toBeDefined();
    expect(req.hasStreamStarted).toBe(true);
    expect(req.streamContent).toBe("Hello");
  });
});
