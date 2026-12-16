// Regression tests for the dashboard "Stop" button.
//
// Before the fix, aborting with a plain string reason made fetch reject with that
// string (error.name === undefined), so chatCore treated a stop as a generic 502
// provider failure: it cooled the account down and rerouted the request to another
// account/model instead of returning an error to the client. The combo handler
// likewise advanced to the next member on 499.
//
// The stop flow must: abort the in-flight upstream request, mark the monitor entry
// stopped, and surface a 499 "Request stopped by user" error to the client — never
// reroute, never cool down the credential, never block the model.
import { describe, it, expect, vi, afterEach } from "vitest";

const { executeMock, disableModelsMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
  disableModelsMock: vi.fn(async () => {}),
}));

vi.mock("../../src/lib/db/index.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    disableModels: disableModelsMock,
    getDisabledByProvider: vi.fn(async () => []),
    getRateLimit: vi.fn(async () => null),
    getSettings: vi.fn(async () => ({})),
  };
});

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: () => ({ noAuth: true, execute: executeMock }),
}));

vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: async () => ({
    logClientRawRequest: vi.fn(),
    logRawRequest: vi.fn(),
    logTargetRequest: vi.fn(),
    logProviderResponse: vi.fn(),
    logConvertedResponse: vi.fn(),
    logError: vi.fn(),
  }),
}));

vi.mock("../../open-sse/utils/stream.js", () => ({
  COLORS: { red: "", reset: "" },
  createPassthroughStreamWithLogger: vi.fn(() => new TransformStream()),
}));

vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
  saveRequestUsage: vi.fn(async () => {}),
}));

vi.mock("../../open-sse/translator/concerns/image.js", () => ({
  encodeDataUri: (mimeType, base64) => `data:${mimeType};base64,${base64}`,
  parseDataUri: () => null,
  fetchImageAsBase64: async () => null,
}));

const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");
const {
  getActiveRequests,
  startMonitoredRequest,
  stopMonitoredRequest,
  isModelBlockedForKey,
} = await import("../../src/lib/requestMonitor.js");
const { createStreamController, pipeWithDisconnect } = await import("../../open-sse/utils/streamHandler.js");
const { buildStreamErrorBytes } = await import("../../open-sse/utils/streamHelpers.js");
const { FORMATS } = await import("../../open-sse/translator/formats.js");

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("stopMonitoredRequest", () => {
  it("aborts with an AbortError-named reason carrying stoppedByUser", () => {
    const abortController = new AbortController();
    const id = `stop-unit-${Date.now()}-1`;
    startMonitoredRequest({
      requestId: id,
      apiKey: "sk-stop-test",
      clientModel: "opencode-go/deepseek-v4-flash",
      provider: "opencode-go",
      providerModel: "deepseek-v4-flash",
      abortController,
    });

    expect(stopMonitoredRequest(id)).toBe(true);

    const reason = abortController.signal.reason;
    expect(reason).toBeInstanceOf(Error);
    expect(reason?.name).toBe("AbortError");
    expect(reason?.message).toBe("Request stopped by user");
    expect(reason?.stoppedByUser).toBe(true);

    const entry = getActiveRequests().find((r) => r.id === id);
    expect(entry?.status).toBe("error");
    expect(entry?.error).toBe("Request stopped by user");

    // Stopping twice is a no-op
    expect(stopMonitoredRequest(id)).toBe(false);
  });

  it("does not block the model/key or the model globally after a manual stop", async () => {
    const abortController = new AbortController();
    const id = `stop-unit-${Date.now()}-2`;
    startMonitoredRequest({
      requestId: id,
      apiKey: "sk-stop-block-test",
      clientModel: "opencode-go/deepseek-v4-flash",
      provider: "opencode-go",
      providerModel: "deepseek-v4-flash",
      abortController,
    });

    stopMonitoredRequest(id);

    await expect(isModelBlockedForKey("opencode-go", "deepseek-v4-flash", "sk-stop-block-test")).resolves.toBe(false);
    expect(disableModelsMock).not.toHaveBeenCalled();
  });
});

describe("handleChatCore + stopMonitoredRequest (executor in flight)", () => {
  it("returns 499 with the stop reason instead of retrying or rerouting", async () => {
    // Executor that hangs until the caller aborts — mimics a slow upstream.
    // Mimics fetch: rejects immediately if the signal is already aborted,
    // otherwise rejects when it aborts.
    executeMock.mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));

    const resultPromise = handleChatCore({
      body: {
        model: "opencode-go/deepseek-v4-flash",
        stream: false,
        max_tokens: 16,
        messages: [{ role: "user", content: "hi" }],
      },
      modelInfo: { provider: "opencode-go", model: "deepseek-v4-flash" },
      credentials: { apiKey: "sk-stop-e2e", providerSpecificData: {} },
      connectionId: "stop-e2e-conn",
      sourceFormatOverride: "openai",
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn() },
    });

    // Wait until the request registers in the monitor, then press Stop.
    let active;
    for (let i = 0; i < 100 && !active; i++) {
      active = getActiveRequests().find((r) => r.apiKey === "sk-stop-e2e" && r.status === "active");
      if (!active) await new Promise((r) => setImmediate(r));
    }
    expect(active).toBeTruthy();
    expect(stopMonitoredRequest(active.id)).toBe(true);

    const result = await resultPromise;
    expect(result.status).toBe(499);
    expect(result.success).toBe(false);
    expect(result.stoppedByUser).toBe(true);
    expect(result.error).toBe("Request stopped by user");
    expect(executeMock).toHaveBeenCalledTimes(1); // no retry/reroute after stop

    const body = await result.response.json();
    expect(result.response.status).toBe(499);
    expect(body.error.message).toBe("Request stopped by user");
    expect(body.error.code).toBe("request_stopped");
  });
});

describe("mid-stream stop terminal frame", () => {
  it("emits the stop reason as an SSE error frame (499 / request_stopped)", async () => {
    const ctrl = createStreamController({ provider: "test", model: "test" });
    const upstream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\n"));
        ctrl.signal.addEventListener("abort", () => controller.error(ctrl.signal.reason), { once: true });
      },
    });

    let seen = null;
    const out = pipeWithDisconnect(
      { body: upstream },
      new TransformStream(),
      ctrl,
      (message, status) => {
        seen = { message, status };
        return buildStreamErrorBytes(status, message, FORMATS.OPENAI);
      },
      60_000,
    );

    const reader = out.getReader();
    const decoder = new TextDecoder();
    let text = "";

    // Simulate the dashboard Stop button aborting with the stoppedByUser marker.
    ctrl.controller.abort(Object.assign(new Error("Request stopped by user"), { name: "AbortError", stoppedByUser: true }));

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }

    expect(seen).toEqual({ message: "Request stopped by user", status: 499 });
    expect(text).toContain("request_stopped");
    expect(text).toContain("Request stopped by user");
    expect(text).toContain("data: [DONE]");
  });
});
