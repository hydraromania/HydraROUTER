import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HttpError,
  buildQuery,
  clearDedupeCache,
  dedupeRequest,
  get,
  post,
  request,
} from "../../src/shared/utils/request.js";

function jsonResponse(data, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json", ...headers }),
    text: async () => JSON.stringify(data),
    json: async () => data,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearDedupeCache();
});

describe("request utility", () => {
  it("parses JSON on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true })));
    await expect(get("/api/test")).resolves.toEqual({ ok: true });
  });

  it("throws a normalized HttpError with status and message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: { message: "boom" } }, { status: 400 })));

    await expect(get("/api/test")).rejects.toMatchObject({
      name: "HttpError",
      status: 400,
      message: "boom",
      retryable: false,
    });
  });

  it("retries retryable statuses for idempotent methods", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "down" }, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ value: 1 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(request("/api/test", { retries: 2, retryDelay: 1 })).resolves.toEqual({ value: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry POST by default", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: "down" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(post("/api/test", { a: 1 }, { retries: 2, retryDelay: 1 })).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports timeouts as retryable ETIMEDOUT errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url, init) => new Promise((resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      })),
    );

    await expect(request("/api/slow", { timeout: 10, retries: 0 })).rejects.toMatchObject({
      code: "ETIMEDOUT",
      retryable: true,
    });
  });

  it("dedupes concurrent identical requests", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return jsonResponse({ value: calls });
    }));

    const [a, b] = await Promise.all([
      request("/api/same", { dedupe: true }),
      request("/api/same", { dedupe: true }),
    ]);

    expect(calls).toBe(1);
    expect(a).toEqual(b);
  });

  it("shares dedupe errors are not cached", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: "nope" }, { status: 500 });
      return jsonResponse({ value: "ok" });
    }));

    await expect(dedupeRequest("k", () => request("/api/k", { retries: 0 }))).rejects.toBeInstanceOf(HttpError);
    await expect(dedupeRequest("k", () => request("/api/k", { retries: 0 }))).resolves.toEqual({ value: "ok" });
  });

  it("builds query strings and skips empty values", () => {
    expect(buildQuery({ a: 1, b: null, c: "", d: ["x", "y"] })).toBe("?a=1&d=x&d=y");
    expect(buildQuery({})).toBe("");
  });
});
