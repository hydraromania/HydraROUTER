// Regression: every streamed request must self-stop after a hard max duration
// so a stalled stream or an infinite repetition can never block the router.
// The default ceiling is 10 min (STREAM_MAX_DURATION_MS); the test forces a
// tiny ceiling before importing the module so the watchdog trips quickly.
import { describe, it, expect, vi, afterEach } from "vitest";

// Force a short ceiling before requestMonitor is imported so the watchdog
// trips quickly in this test file (vitest isolates module instances per file).
process.env.STREAM_MAX_DURATION_MS = "100";

vi.mock("../../src/lib/db/index.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, disableModels: vi.fn(async () => {}) };
});

const { getActiveRequests, startMonitoredRequest } = await import("../../src/lib/requestMonitor.js");

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("request max-duration ceiling", () => {
  it("aborts a request that stays active beyond MAX_STREAM_DURATION_MS", () => {
    vi.useFakeTimers();
    const abortController = new AbortController();
    const id = `max-dur-${Date.now()}`;

    startMonitoredRequest({
      requestId: id,
      apiKey: "sk-max-dur",
      clientModel: "opencode-go/deepseek-v4-flash",
      provider: "opencode-go",
      providerModel: "deepseek-v4-flash",
      abortController,
    });

    // Advance past the first 1s watchdog tick and well past the 100 ms ceiling.
    vi.advanceTimersByTime(1500);

    const entry = getActiveRequests().find((r) => r.id === id);
    expect(entry).toBeTruthy();
    expect(entry.status).toBe("error");
    expect(entry.error).toContain("Max stream duration exceeded");
    expect(abortController.signal.aborted).toBe(true);
    expect(abortController.signal.reason?.name).toBe("AbortError");
  });
});
