import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/index.js", () => ({
  getDisabledByProvider: vi.fn(async () => []),
  getRateLimit: vi.fn(async () => null),
  disableModels: vi.fn(async () => {}),
}));

import {
  startMonitoredRequest,
  finishMonitoredRequest,
  isModelBlockedForKey,
} from "../../src/lib/requestMonitor.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("local rate-limit monitoring", () => {
  it("does not add an upstream failure block for a local guardrail rejection", async () => {
    vi.useFakeTimers();
    const requestId = `local-rate-limit-${Date.now()}`;
    const apiKey = `key-${requestId}`;

    startMonitoredRequest({
      requestId,
      apiKey,
      clientModel: "openai/gpt-test",
      provider: "openai",
      providerModel: "gpt-test",
      abortController: new AbortController(),
    });
    finishMonitoredRequest(requestId, "error", "RPM exceeded", { recordFailure: false });

    expect(await isModelBlockedForKey("openai", "gpt-test", apiKey)).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
  });
});
