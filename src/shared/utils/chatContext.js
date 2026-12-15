/**
 * Chat context-window helpers.
 *
 * Providers reject requests that exceed their context window with a 400, which
 * is the most common "random" chat failure after a long conversation. These
 * helpers estimate tokens (no tokenizer dependency) and trim the *oldest*
 * messages while always keeping system prompts and the most recent turns.
 */

export const IMAGE_TOKEN_ESTIMATE = 1000;
export const DEFAULT_MAX_CONTEXT_TOKENS = 16000;
export const DEFAULT_RESERVE_TOKENS = 2048;
export const DEFAULT_MIN_RECENT_MESSAGES = 4;

export function estimateTokens(value) {
  if (value == null) return 0;
  if (typeof value !== "string") {
    try {
      value = JSON.stringify(value);
    } catch {
      value = String(value);
    }
  }
  if (!value) return 0;

  const chars = value.length;
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;
  // ~4 chars/token is the usual heuristic; bounding by words avoids
  // underestimating CJK/no-space text.
  return Math.max(Math.ceil(chars / 4), Math.ceil(words * 1.3));
}

function contentTokens(content) {
  if (content == null) return 0;
  if (typeof content === "string") return estimateTokens(content);
  if (Array.isArray(content)) {
    let total = 0;
    for (const part of content) {
      if (!part) continue;
      if (typeof part === "string") {
        total += estimateTokens(part);
        continue;
      }
      const type = part.type;
      if (type === "image_url" || type === "image" || type === "input_image") {
        total += IMAGE_TOKEN_ESTIMATE;
        continue;
      }
      if (typeof part.text === "string") total += estimateTokens(part.text);
      else if (typeof part.content === "string") total += estimateTokens(part.content);
    }
    return total;
  }
  return estimateTokens(content);
}

export function estimateMessageTokens(message) {
  if (!message) return 0;
  const ROLE_OVERHEAD = 4;
  let total = ROLE_OVERHEAD + contentTokens(message.content);

  if (Array.isArray(message.attachments)) {
    total += message.attachments.length * IMAGE_TOKEN_ESTIMATE;
  }
  if (Array.isArray(message.tool_calls)) {
    total += estimateTokens(message.tool_calls);
  }
  return total;
}

export function estimateMessagesTokens(messages) {
  return (messages || []).reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

function dropLeadingOrphanTools(messages) {
  let start = 0;
  while (start < messages.length && messages[start]?.role === "tool") start += 1;
  return start === 0 ? messages : messages.slice(start);
}

/**
 * Trim a conversation to a token budget.
 *
 * @param {Array} messages
 * @param {object} [options]
 * @param {number} [options.maxTokens=DEFAULT_MAX_CONTEXT_TOKENS] model context window
 * @param {number} [options.reserveTokens=DEFAULT_RESERVE_TOKENS] space left for the completion
 * @param {number} [options.minRecentMessages=4] always keep at least this many recent turns
 * @param {boolean} [options.keepSystem=true] always keep leading system messages
 * @param {boolean} [options.notice=false] prepend a short system note when trimmed
 * @returns {{ messages: Array, trimmed: boolean, droppedCount: number, estimatedTokens: number, originalTokens: number, budget: number }}
 */
export function trimMessagesForContext(messages, options = {}) {
  const {
    maxTokens = DEFAULT_MAX_CONTEXT_TOKENS,
    reserveTokens = DEFAULT_RESERVE_TOKENS,
    minRecentMessages = DEFAULT_MIN_RECENT_MESSAGES,
    keepSystem = true,
    notice = false,
  } = options;

  const list = Array.isArray(messages) ? messages : [];
  if (list.length === 0) {
    return {
      messages: [],
      trimmed: false,
      droppedCount: 0,
      estimatedTokens: 0,
      originalTokens: 0,
      budget: Math.max(0, maxTokens - reserveTokens),
    };
  }

  const originalTokens = estimateMessagesTokens(list);
  const budget = Math.max(0, maxTokens - reserveTokens);

  const systemMessages = [];
  const conversation = [];
  for (const message of list) {
    if (keepSystem && message?.role === "system" && conversation.length === 0) {
      systemMessages.push(message);
    } else {
      conversation.push(message);
    }
  }

  const systemTokens = estimateMessagesTokens(systemMessages);
  let remaining = budget - systemTokens;

  const keptReversed = [];
  for (let index = conversation.length - 1; index >= 0; index -= 1) {
    const message = conversation[index];
    const size = estimateMessageTokens(message);
    const mustKeep = keptReversed.length < Math.max(1, minRecentMessages);
    if (remaining - size >= 0 || mustKeep || keptReversed.length === 0) {
      keptReversed.push(message);
      remaining -= size;
    } else {
      break;
    }
  }

  const ordered = keptReversed.reverse();
  let kept = dropLeadingOrphanTools(ordered);
  if (kept.length === 0 && ordered.length > 0) {
    // Never emit an empty conversation: keep the newest message even if it is
    // an orphan tool result (the provider error is still clearer than a 400
    // caused by sending no messages at all).
    kept = [ordered[ordered.length - 1]];
  }
  const droppedCount = conversation.length - kept.length;

  if (notice && droppedCount > 0) {
    kept = [
      {
        role: "system",
        content: `Earlier conversation trimmed to fit the context window (${droppedCount} message${droppedCount === 1 ? "" : "s"} omitted).`,
      },
      ...kept,
    ];
  }

  const result = [...systemMessages, ...kept];
  return {
    messages: result,
    trimmed: droppedCount > 0,
    droppedCount,
    estimatedTokens: estimateMessagesTokens(result),
    originalTokens,
    budget,
  };
}

const chatContext = {
  IMAGE_TOKEN_ESTIMATE,
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_RESERVE_TOKENS,
  DEFAULT_MIN_RECENT_MESSAGES,
  estimateTokens,
  estimateMessageTokens,
  estimateMessagesTokens,
  trimMessagesForContext,
};

export default chatContext;
