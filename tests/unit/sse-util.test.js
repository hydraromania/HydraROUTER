import { describe, expect, it } from "vitest";
import {
  consumeSSE,
  extractTextDelta,
  iterateSSE,
  parseSSEBlock,
} from "../../src/shared/utils/sse.js";
import { HttpError } from "../../src/shared/utils/request.js";

function sseResponse(chunks) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return { status: 200, body };
}

async function collect(response, signal) {
  const events = [];
  for await (const event of iterateSSE(response, { signal })) events.push(event);
  return events;
}

describe("sse utility", () => {
  it("parses multi-line data and event metadata", () => {
    expect(parseSSEBlock("event: delta\nid: 7\ndata: line1\ndata: line2\n\n")).toEqual({
      event: "delta",
      data: "line1\nline2",
      id: "7",
      retry: undefined,
    });
  });

  it("ignores comment-only blocks", () => {
    expect(parseSSEBlock(": keep-alive\n\n")).toBeNull();
  });

  it("handles chunks split across event and line boundaries", async () => {
    const events = await collect(sseResponse([
      'data: {"a":1}\n\ndata: {"b":',
      '2}\n\n',
      "data: [DONE]\n\n",
    ]));

    expect(events).toEqual([
      { event: "message", data: '{"a":1}', id: undefined, retry: undefined },
      { event: "message", data: '{"b":2}', id: undefined, retry: undefined },
      { event: "message", data: "[DONE]", id: undefined, retry: undefined },
    ]);
  });

  it("supports CRLF separators", async () => {
    const events = await collect(sseResponse(['data: {"a":1}\r\n\r\n']));
    expect(events[0].data).toBe('{"a":1}');
  });

  it("extracts text from OpenAI and Anthropic deltas", () => {
    expect(extractTextDelta({ choices: [{ delta: { content: "hi" } }] })).toBe("hi");
    expect(extractTextDelta({ delta: { text: "there" } })).toBe("there");
    expect(extractTextDelta({ output_text: "resp" })).toBe("resp");
    expect(extractTextDelta({ choices: [{ delta: { content: [{ type: "text", text: "arr" }] } }] })).toBe("arr");
    expect(extractTextDelta({ choices: [{ delta: {} }] })).toBe("");
  });

  it("accumulates streamed text and stops at [DONE]", async () => {
    const response = sseResponse([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      "data: [DONE]\n\n",
    ]);

    const seen = [];
    const result = await consumeSSE(response, { onText: (text) => seen.push(text) });

    expect(result.text).toBe("Hello");
    expect(result.done).toBe(true);
    expect(seen).toEqual(["Hel", "Hello"]);
  });

  it("throws on streamed provider errors", async () => {
    const response = sseResponse(['data: {"error":{"message":"quota"}}\n\n']);

    await expect(consumeSSE(response)).rejects.toBeInstanceOf(HttpError);
  });

  it("stops on an aborted signal", async () => {
    const controller = new AbortController();
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(streamController) {
        streamController.enqueue(encoder.encode('data: {"a":1}\n\n'));
      },
      pull() {
        return new Promise((resolve, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      },
    });
    const response = { status: 200, body };

    setTimeout(() => controller.abort(), 10);

    await expect(collect(response, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
