// Stream repetition-loop breaker.
//
// Degenerate upstreams can stream the same fragment forever ("Emit.\n\nEmit.
// \n\n..."). Without a break the gateway forwards the repetition until the
// client or the stall watchdog gives up, burning upstream quota. The guard:
//   - segment repeats: the same non-empty text line >MAX_SEGMENT_REPEATS-1
//     times in a row trips the stream and forces the client-format terminal;
//   - periodicity: with no newline separators, an unterminated tail collapsing
//     into ≥MIN_UNITS copies of one short unit also trips;
//   - markdown rules / fences never trip (no letters or digits in the unit);
//   - the feature honors STREAM_LOOP_BREAK_ENABLED=off.
import { describe, expect, it, vi } from "vitest";

import { createStreamLoopBreaker } from "../../open-sse/utils/loopBreaker.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger, createPassthroughStreamWithLogger } from "../../open-sse/utils/stream.js";

async function drainStream(readable) {
  const reader = readable.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += typeof value === "string" ? value : decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function toSSE(events) {
  const encoder = new TextEncoder();
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    },
  });
}

async function translate(from, to, events) {
  const out = toSSE(events).pipeThrough(createSSETransformStreamWithLogger(from, to, "test", null, null, "loop-model"));
  return drainStream(out);
}

function openaiCount(text, name) {
  const deltas = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ") || line.slice(6).trim() === "[DONE]") continue;
    let chunk;
    try { chunk = JSON.parse(line.slice(6)); } catch { continue; }
    if (chunk.choices?.[0]?.delta?.[name] != null) deltas.push(chunk.choices[0].delta[name]);
  }
  return deltas;
}

function claudeCount(text, kind, key) {
  const values = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ") || line.slice(6).trim() === "[DONE]") continue;
    let chunk;
    try { chunk = JSON.parse(line.slice(6)); } catch { continue; }
    if (chunk?.type === kind && chunk.delta?.[key]?.length) values.push(chunk.delta[key]);
  }
  return values;
}

// Data-payload events from a (possibly `event: name` framed) SSE text.
function dataEvents(text) {
  const events = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ") || line.slice(6).trim() === "[DONE]") continue;
    try { events.push(JSON.parse(line.slice(6))); } catch { /* not a JSON data line */ }
  }
  return events;
}

describe("stream loop breaker: segment repeats", () => {
  it("stops an OpenAI-client stream stuck emitting the same line forever", async () => {
    const emit = { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Emit.\n\n" } };
    const events = [
      { type: "message_start", message: { id: "msg_loop", model: "claude-3", usage: { input_tokens: 5, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...Array.from({ length: 20 }, () => emit),
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 999 } },
      { type: "message_stop" },
    ];

    const out = await translate(FORMATS.CLAUDE, FORMATS.OPENAI, events);
    const contents = openaiCount(out, "content");
    expect(contents.length, "repeats stop at the threshold: 6 emit, then the trip").toBe(6);
    expect(contents.every((c) => c === "Emit.\n\n")).toBe(true);

    const doneLines = out.split("\n").filter((l) => l.startsWith("data: ") && l.slice(6).trim() === "[DONE]");
    expect(doneLines.length, "exactly one [DONE], emitted by the trip").toBe(1);
    expect(out.indexOf("[DONE]"), "[DONE] is the last body line").toBeGreaterThan(out.length - 20);
    expect(out, "finish_reason present exactly once").toMatch(/"finish_reason":"stop"/);

    // The stream must be readable to completion (client got a terminal; the rest
    // of the upstream is swallowed, not half-processed).
    expect(out).not.toContain('"finish_reason":null,"content":"",""');
  });

  it("does not trip below the threshold or on varied output", async () => {
    const events = [
      { type: "message_start", message: { id: "msg_ok", model: "claude-3", usage: { input_tokens: 5, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...Array.from({ length: 5 }, () => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Emit.\n\n" } })),
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "different line\n" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 20 } },
      { type: "message_stop" },
    ];
    const out = await translate(FORMATS.CLAUDE, FORMATS.OPENAI, events);
    const contents = openaiCount(out, "content");
    expect(contents[contents.length - 1]).toBe("different line\n");
    expect(contents.filter((c) => c.includes("Emit")).length).toBe(5);
    expect(out.split("\n").filter((l) => l.slice(6).trim() === "[DONE]").length).toBe(0, "no trip → normal path has no synthesized [DONE]");
    expect(out).toMatch(/"finish_reason":"stop"/);
  });

  it("never trips on repeated markdown decoration lines", async () => {
    const events = [
      { type: "message_start", message: { id: "msg_rule", model: "claude-3", usage: { input_tokens: 5, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      ...Array.from({ length: 12 }, () => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "----------\n" } })),
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 20 } },
      { type: "message_stop" },
    ];
    const out = await translate(FORMATS.CLAUDE, FORMATS.OPENAI, events);
    expect(out.split("\n").filter((l) => l.slice(6).trim() === "[DONE]").length).toBe(0, "no trip");
    expect(out).toMatch(/"finish_reason":"stop"/);
  });
});

describe("stream loop breaker: periodicity (no newline separators)", () => {
  it("trips an openai→claude stream repeating one token without newlines", async () => {
    const events = [
      { id: "c1", choices: [{ index: 0, delta: { role: "assistant", content: "Emit" } }] },
      ...Array.from({ length: 14 }, () => ({ id: "c1", choices: [{ index: 0, delta: { content: "Emit" } }] })),
      { id: "c1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ];
    const out = await translate(FORMATS.OPENAI, FORMATS.CLAUDE, events);
    const texts = claudeCount(out, "content_block_delta", "text");
    expect(texts.filter((t) => t === "Emit").length, "the trip happens during the 10th repeat").toBe(10);
    const messageDeltas = dataEvents(out).filter((e) => e?.type === "message_delta");
    expect(messageDeltas.length, "synthesized stop_reason").toBe(1);
    expect(messageDeltas[0]?.delta?.stop_reason).toBe("end_turn");
    expect(dataEvents(out).filter((e) => e?.type === "message_stop").length).toBe(1);
  });
});

describe("stream loop breaker: passthrough", () => {
  it("trips identical repeated deltas on the openai→openai passthrough path", async () => {
    const chunk = () => ({ id: "x", choices: [{ index: 0, delta: { content: "Emit.\n\n" } }] });
    const out = await drainStream(toSSE(Array.from({ length: 12 }, chunk))
      .pipeThrough(createPassthroughStreamWithLogger("openai", null, "gpt-loop")));
    const repeated = (out.match(/Emit\./g) || []).length;
    expect(repeated).toBe(6);
    expect(out.split("\n").filter((l) => l.startsWith("data: ") && l.slice(6).trim() === "[DONE]").length).toBe(1);
  });
});

describe("createStreamLoopBreaker", () => {
  it("trips exactly once above the segment threshold", () => {
    const guard = createStreamLoopBreaker();
    for (let i = 0; i < 5; i++) expect(guard.push("Emit.\n\n")).toBeNull();
    const trip = guard.push("Emit.\n\n");
    expect(trip.kind).toBe("segment");
    expect(trip.repeats).toBeGreaterThanOrEqual(6);
    expect(guard.push("Emit.\n\n")).toBeNull("tripped guard is inert");
  });

  it("skips whitespace-only and decoration segments", () => {
    const guard = createStreamLoopBreaker();
    for (let i = 0; i < 30; i++) expect(guard.push("----------\n\n")).toBeNull();
  });

  it("detects an unterminated periodic tail", () => {
    const guard = createStreamLoopBreaker();
    expect(guard.push("Emit".repeat(9))).toBeNull();
    const trip = guard.push("Emit");
    expect(trip).toMatchObject({ kind: "periodic", unit: "Emit" });
  });

  it("is disabled by STREAM_LOOP_BREAK_ENABLED=off", async () => {
    vi.stubEnv("STREAM_LOOP_BREAK_ENABLED", "off");
    vi.resetModules();
    try {
      const { createStreamLoopBreaker: freshGuard } = await import("../../open-sse/utils/loopBreaker.js");
      const guard = freshGuard();
      expect(guard.push("Emit.\n\n".repeat(30))).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
