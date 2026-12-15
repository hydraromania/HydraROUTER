import { describe, expect, it } from "vitest";
import {
  IMAGE_TOKEN_ESTIMATE,
  estimateMessageTokens,
  estimateMessagesTokens,
  estimateTokens,
  trimMessagesForContext,
} from "../../src/shared/utils/chatContext.js";

describe("chat context utility", () => {
  it("estimates tokens from text length and word count", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcdefgh")).toBe(2);
    expect(estimateTokens("one two three four five")).toBe(7);
  });

  it("counts image parts and attachments", () => {
    const message = {
      role: "user",
      content: [
        { type: "text", text: "describe" },
        { type: "image_url", image_url: { url: "data:image/png;base64,xxx" } },
      ],
    };
    expect(estimateMessageTokens(message)).toBeGreaterThan(IMAGE_TOKEN_ESTIMATE);
    expect(estimateMessageTokens({ role: "user", attachments: [{ dataUrl: "x" }] }))
      .toBeGreaterThanOrEqual(IMAGE_TOKEN_ESTIMATE);
  });

  it("keeps system prompts and the newest turns", () => {
    const messages = [
      { role: "system", content: "You are a helpful assistant." },
      ...Array.from({ length: 20 }, (_, index) => ({
        role: index % 2 === 0 ? "user" : "assistant",
        content: `message ${index} `.repeat(40),
      })),
      { role: "user", content: "latest question" },
    ];

    const result = trimMessagesForContext(messages, {
      maxTokens: 400,
      reserveTokens: 0,
      minRecentMessages: 2,
    });

    expect(result.trimmed).toBe(true);
    expect(result.droppedCount).toBeGreaterThan(0);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
    expect(result.estimatedTokens).toBeLessThanOrEqual(result.budget + 120);
  });

  it("does not trim a small conversation", () => {
    const messages = [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ];

    const result = trimMessagesForContext(messages, { maxTokens: 1000 });
    expect(result.trimmed).toBe(false);
    expect(result.messages).toEqual(messages);
  });

  it("always keeps at least one message when the budget is tiny", () => {
    const messages = [
      { role: "user", content: "first ".repeat(500) },
      { role: "assistant", content: "second ".repeat(500) },
    ];

    const result = trimMessagesForContext(messages, { maxTokens: 10, reserveTokens: 0, minRecentMessages: 1 });
    expect(result.messages.length).toBeGreaterThan(0);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
  });

  it("drops orphan tool messages at the trim boundary", () => {
    const messages = [
      { role: "user", content: "u".repeat(4000) },
      { role: "assistant", content: "", tool_calls: [{ id: "1" }, { id: "2" }] },
      { role: "tool", content: "a".repeat(2000) },
      { role: "tool", content: "b".repeat(2000) },
      { role: "assistant", content: "final" },
    ];

    const result = trimMessagesForContext(messages, { maxTokens: 510, reserveTokens: 0, minRecentMessages: 1 });

    expect(result.messages.length).toBe(1);
    expect(result.messages[0]).toEqual({ role: "assistant", content: "final" });
  });

  it("sums message tokens", () => {
    expect(estimateMessagesTokens([
      { role: "user", content: "abcd" },
      { role: "assistant", content: "efgh" },
    ])).toBeGreaterThan(4);
  });
});
