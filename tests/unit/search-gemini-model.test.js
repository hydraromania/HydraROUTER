import { afterEach, describe, expect, it, vi } from "vitest";
import { handleChatSearch } from "../../open-sse/handlers/search/chatSearch.js";
import { needsSearchFallback, parseSearchModel } from "../../src/sse/handlers/search.js";

afterEach(() => {
  vi.unstubAllGlobals();
  delete global.fetch;
});

describe("Gemini web-search model", () => {
  it("parses provider + exact model", () => {
    expect(parseSearchModel("gemini")).toEqual({ providerId: "gemini", model: null });
    expect(parseSearchModel("gemini/gemini-2.5-flash")).toEqual({
      providerId: "gemini",
      model: "gemini-2.5-flash",
    });
    expect(parseSearchModel("gemini/search")).toEqual({ providerId: "gemini", model: "search" });
  });

  it.each([
    [{ status: 400 }, true],
    [{ status: 200, headers: { "content-type": "application/json" }, json: { results: [], answer: { text: "" } } }, true],
    [{ status: 200, headers: { "content-type": "application/json" }, json: { results: [{ url: "x" }], answer: { text: "a" } } }, false],
    [{ status: 200, headers: { "content-type": "text/plain" } }, false],
  ])("flags fallback for %j", async (init, expected) => {
    const response = new Response(init.json ? JSON.stringify(init.json) : "", { status: init.status, headers: init.headers });
    expect(await needsSearchFallback(response)).toBe(expected);
  });

  it("sends requests to gemini-2.5-flash and returns answer/citations", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: "answer" }] },
              groundingMetadata: {
                groundingChunks: [{ web: { uri: "https://example.com", title: "Example" } }],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 3 },
        }),
        { headers: { "content-type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await handleChatSearch({
      provider: "gemini",
      query: "hydrarouter",
      model: "gemini-2.5-flash",
      credentials: { apiKey: "test-key" },
    });

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("models/gemini-2.5-flash:generateContent");
    expect(JSON.parse(init.body).tools).toEqual([{ google_search: {} }]);
    expect(result.data.results[0]).toMatchObject({ url: "https://example.com", title: "Example" });
    expect(result.data.answer.text).toBe("answer");
  });

  it("falls back to gemini-2.5-flash-lite when gemini-2.5-flash returns 429", async () => {
    let callCount = 0;
    const fetchMock = vi.fn(async (url) => {
      callCount++;
      if (String(url).includes("gemini-2.5-flash:")) {
        return new Response(JSON.stringify({ error: { code: 429, message: "Quota exceeded" } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: "lite answer" }] },
              groundingMetadata: {
                groundingChunks: [{ web: { uri: "https://lite.example.com", title: "Lite Example" } }],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 5 },
        }),
        { headers: { "content-type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await handleChatSearch({
      provider: "gemini",
      query: "hydrarouter",
      model: "gemini-2.5-flash",
      credentials: { apiKey: "test-key" },
    });

    expect(result.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("models/gemini-2.5-flash:generateContent");
    expect(String(fetchMock.mock.calls[1][0])).toContain("models/gemini-2.5-flash-lite:generateContent");
    expect(result.data.answer.model).toBe("gemini-2.5-flash-lite");
    expect(result.data.answer.text).toBe("lite answer");
  });
});
