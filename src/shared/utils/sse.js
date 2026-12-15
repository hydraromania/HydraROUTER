/**
 * Server-Sent Events streaming helpers.
 *
 * - `parseSSEBlock` parses one event block (multi-line `data:` included).
 * - `iterateSSE` yields events from a fetch Response body, tolerating chunk
 *   boundaries and both `\n` / `\r\n` line endings.
 * - `fetchEventStream` opens a stream with a connect (first-byte) timeout so a
 *   dead upstream cannot hang the UI forever.
 * - `consumeSSE` turns a provider stream into accumulated assistant text,
 *   understanding OpenAI/Anthropic-style deltas by default.
 */

import { HttpError } from "./request.js";

export function parseSSEBlock(block) {
  if (block == null) return null;

  let event = "message";
  let id;
  let retry;
  const data = [];

  for (const rawLine of String(block).split(/\r?\n/)) {
    const line = rawLine;
    if (!line || line.startsWith(":")) continue;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "data") data.push(value);
    else if (field === "event") event = value || "message";
    else if (field === "id") id = value;
    else if (field === "retry") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) retry = parsed;
    }
  }

  if (data.length === 0) return null;
  return { event, data: data.join("\n"), id, retry };
}

function findBoundary(buffer) {
  const match = /\r?\n\r?\n/.exec(buffer);
  if (!match) return null;
  return { index: match.index, length: match[0].length };
}

export async function* iterateSSE(response, { signal } = {}) {
  if (!response?.body) {
    throw new HttpError("Response has no readable stream", { status: response?.status });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");

      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let boundary = findBoundary(buffer);
      while (boundary) {
        const raw = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary.length);

        const event = parseSSEBlock(raw);
        if (event) yield event;

        boundary = findBoundary(buffer);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const event = parseSSEBlock(buffer);
      if (event) yield event;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released/aborted
    }
  }
}

function valueToText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          if (typeof part.text === "string") return part.text;
          if (typeof part.content === "string") return part.content;
        }
        return "";
      })
      .filter(Boolean)
      .join("");
  }
  if (typeof value === "object" && typeof value.text === "string") return value.text;
  return "";
}

/**
 * Extract the assistant text delta from a single streamed chunk.
 * Handles OpenAI (`choices[0].delta.content`), Anthropic
 * (`content_block_delta.delta.text`), Responses (`output_text`, `delta`) and
 * simple `{ text }` shapes.
 */
export function extractTextDelta(chunk) {
  if (!chunk || typeof chunk !== "object") return "";

  const choice = chunk.choices?.[0];
  const candidates = [
    choice?.delta?.content,
    choice?.message?.content,
    chunk.delta?.text,
    chunk.delta?.content,
    chunk.content_block_delta?.delta?.text,
    chunk.output_text,
    chunk.text,
  ];

  for (const candidate of candidates) {
    const text = valueToText(candidate);
    if (text) return text;
  }
  return "";
}

/**
 * Open an SSE request and return the raw Response.
 * The connect timeout only covers the wait for headers/stream open; once the
 * response resolves, the timer and abort listener are detached.
 */
export async function fetchEventStream(url, { signal, connectTimeout = 30000, headers = {}, ...init } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const timer = connectTimeout > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, connectTimeout)
    : null;

  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  const release = () => {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  };

  try {
    const response = await fetch(url, {
      ...init,
      headers: { Accept: "text/event-stream", ...headers },
      signal: controller.signal,
    });
    release();
    return response;
  } catch (error) {
    release();
    if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
    if (timedOut) {
      throw new HttpError(`Stream did not open within ${connectTimeout}ms`, {
        url,
        code: "ETIMEDOUT",
        retryable: true,
        cause: error,
      });
    }
    throw new HttpError(error?.message || "Failed to open stream", {
      url,
      code: "ENETWORK",
      retryable: true,
      cause: error,
    });
  }
}

/**
 * Consume an SSE response.
 *
 * @param {Response} response
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {(payload: any, event: object) => void} [options.onEvent]
 * @param {(text: string, delta: string, payload: any) => void} [options.onText]
 * @param {(chunk: any) => string} [options.extractText]
 * @returns {Promise<{ text: string, done: boolean, lastEvent: object|null }>}
 */
export async function consumeSSE(response, { signal, onEvent, onText, extractText = extractTextDelta } = {}) {
  let text = "";
  let done = false;
  let lastEvent = null;

  for await (const event of iterateSSE(response, { signal })) {
    lastEvent = event;

    if (event.data === "[DONE]") {
      done = true;
      break;
    }

    let payload = event.data;
    try {
      payload = JSON.parse(event.data);
    } catch {
      // Keep raw string payload (some providers stream plain text chunks).
    }

    if (payload && typeof payload === "object" && payload.error) {
      const message = typeof payload.error === "string" ? payload.error : payload.error.message;
      throw new HttpError(message || "Stream error", {
        status: response.status,
        data: payload,
        code: String(payload.error?.code || payload.error?.type || "ESTREAM"),
        retryable: false,
      });
    }

    if (onEvent) onEvent(payload, event);

    const delta = typeof payload === "object" ? extractText(payload) : String(payload || "");
    if (delta) {
      text += delta;
      if (onText) onText(text, delta, payload);
    }
  }

  return { text, done, lastEvent };
}
