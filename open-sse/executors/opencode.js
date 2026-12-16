import crypto from "node:crypto";
import { DefaultExecutor } from "./default.js";
import { PROVIDERS } from "../config/providers.js";
import { getModelTargetFormat } from "../config/providerModels.js";
import { getThinkingLevels } from "../providers/thinkingLevels.js";
import { injectReasoningContent } from "../utils/reasoningContentInjector.js";
import { resolveSessionId } from "../utils/sessionManager.js";
import { applyFingerprintTools } from "../utils/opencodeFingerprint.js";
import { opencodeTlsFetch } from "../services/opencodeTlsClient.js";
import {
  clampResponsesCallId,
  coerceResponsesArguments,
  coerceResponsesOutput,
} from "../translator/formats/responsesApi.js";
import { FORMATS } from "../translator/formats.js";

const OPENCODE_UA = "opencode/latest/2.0.26/cli";
const OPENCODE_V2_UA_RE = /^opencode\/latest\/2\.\d+\.\d+\/(?:cli|desktop)$/i;
const BASE_URL = "https://opencode.ai/inference/v1";
const SESSION_FIELD = "_opencodeSession";
const SESSION_HEADER = "x-opencode-session";
const BASE62_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SESSION_PREFIX_MASK = (1n << 48n) - 1n;

export const OPENCODE_SESSION_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;

const translatedSessions = new Map();
const stableSessions = new Map();
const MAX_CACHED_SESSIONS = 5000;

function cacheSession(map, key, value) {
  if (map.size >= MAX_CACHED_SESSIONS) map.delete(map.keys().next().value);
  map.set(key, value);
  return value;
}

function randomBase62(length) {
  const bytes = crypto.randomBytes(length);
  let value = "";
  for (let i = 0; i < length; i += 1) value += BASE62_CHARS[bytes[i] % BASE62_CHARS.length];
  return value;
}

function descendingTimeHex(timestamp, counter = 1) {
  return (~(BigInt(timestamp) * 0x1000n + BigInt(counter)) & SESSION_PREFIX_MASK)
    .toString(16)
    .padStart(12, "0");
}

export function generateSessionId(timestamp = Date.now()) {
  return `ses_${descendingTimeHex(timestamp)}${randomBase62(14)}`;
}

export function translateSessionId(value, clientTool = "") {
  const raw = typeof value === "string" ? value.trim() : "";
  if (OPENCODE_SESSION_RE.test(raw)) return raw;
  const key = `${clientTool}\0${raw}`;
  const existing = translatedSessions.get(key);
  if (existing) return existing;
  return cacheSession(translatedSessions, key, generateSessionId());
}

export function stableSessionId(credentials = {}) {
  const headers = credentials.rawHeaders || {};
  const identity = credentials.connectionId
    || headers.authorization
    || headers["x-api-key"]
    || "anonymous";
  const key = String(identity);
  const existing = stableSessions.get(key);
  if (existing) return existing;
  return cacheSession(stableSessions, key, generateSessionId());
}

function baseModelId(model) {
  return String(model || "").replace(/\([^()]+\)\s*$/, "").trim();
}

function modelFormat(model) {
  return getModelTargetFormat("oc", baseModelId(model));
}

function isResponsesModel(model) {
  return modelFormat(model) === FORMATS.OPENAI_RESPONSES;
}

function isClaudeModel(model) {
  return modelFormat(model) === FORMATS.CLAUDE;
}

function normalizeReasoning(model, body) {
  const current = body.reasoning;
  const currentReasoning = current && typeof current === "object" && !Array.isArray(current) ? current : null;
  const requested = typeof body.reasoning_effort === "string"
    ? body.reasoning_effort
    : currentReasoning?.effort;
  if (typeof requested !== "string") return;

  const supported = getThinkingLevels("opencode", baseModelId(model));
  let effort = requested.toLowerCase().trim();
  if ((effort === "max" || effort === "ultra") && supported?.length && !supported.includes(effort)) {
    if (effort === "ultra" && supported.includes("max")) effort = "max";
    else if (supported.includes("xhigh")) effort = "xhigh";
  }
  body.reasoning = { ...currentReasoning, effort };
  if (!body.reasoning.summary) body.reasoning.summary = "auto";
  delete body.reasoning_effort;
}

function normalizeResponsesTools(tools) {
  if (!Array.isArray(tools)) return;
  for (const tool of tools) {
    if (!tool || typeof tool !== "object" || Array.isArray(tool)) continue;
    const fn = tool.function && typeof tool.function === "object" && !Array.isArray(tool.function)
      ? tool.function
      : null;
    const name = String(fn?.name || tool.name || "").trim();
    if (!name) continue;
    const description = fn?.description || tool.description;
    const parameters = fn?.parameters || tool.parameters || { type: "object", properties: {} };
    if ((parameters.type === "object" || parameters.type === "json_schema") && !parameters.properties) {
      parameters.properties = {};
    }
    for (const key of Object.keys(tool)) delete tool[key];
    tool.type = "function";
    tool.name = name.slice(0, 128);
    if (description) tool.description = description;
    tool.parameters = parameters;
  }
}

function sanitizeResponsesItems(body) {
  if (!Array.isArray(body.input)) return;
  body.input = body.input.filter((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return true;
    if (item.type === "reasoning") return false;
    delete item.encrypted_content;
    delete item.reasoning_encrypted_content;
    if (item.type === "function_call") {
      item.call_id = clampResponsesCallId(item.call_id);
      item.arguments = coerceResponsesArguments(item.arguments);
    } else if (item.type === "function_call_output") {
      item.call_id = clampResponsesCallId(item.call_id);
      item.output = coerceResponsesOutput(item.output);
    }
    return true;
  });
}

export class OpenCodeExecutor extends DefaultExecutor {
  constructor() {
    super("opencode");
    this.config = PROVIDERS.opencode;
  }

  buildUrl(model) {
    if (isResponsesModel(model)) return `${BASE_URL}/responses`;
    if (isClaudeModel(model)) return `${BASE_URL}/messages`;
    return `${BASE_URL}/chat/completions`;
  }

  buildHeaders(credentials = {}, stream = true, url = this.buildUrl("")) {
    const raw = credentials.rawHeaders || {};
    const lower = {};
    for (const [key, value] of Object.entries(raw)) lower[key.toLowerCase()] = value;
    const downstreamUa = String(lower["user-agent"] || "");
    const session = credentials[SESSION_FIELD] || stableSessionId(credentials);
    const headers = {
      "Content-Type": "application/json",
      "Authorization": "Bearer public",
      "User-Agent": OPENCODE_V2_UA_RE.test(downstreamUa) ? downstreamUa : OPENCODE_UA,
      "x-opencode-client": lower["x-opencode-client"] || "cli",
      [SESSION_HEADER]: session,
      "x-opencode-session-id": session,
      "x-session-affinity": session,
      "x-session-id": session,
      "x-opencode-project": lower["x-opencode-project"] || "global",
      "Accept": stream ? "text/event-stream" : "*/*",
    };
    if (String(url).endsWith("/messages")) headers["anthropic-version"] = "2023-06-01";
    return headers;
  }

  transformRequest(model, body, stream = true) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return body;
    body.stream = true;
    const responses = isResponsesModel(model);
    const claude = isClaudeModel(model);

    if (responses) {
      if (body.max_output_tokens === undefined) {
        if (body.max_completion_tokens !== undefined) body.max_output_tokens = body.max_completion_tokens;
        else if (body.max_tokens !== undefined) body.max_output_tokens = body.max_tokens;
      }
      delete body.max_tokens;
      delete body.max_completion_tokens;
      normalizeReasoning(model, body);
      normalizeResponsesTools(body.tools);
      sanitizeResponsesItems(body);
      body.store = false;
    } else if (body.reasoning_effort === "auto") {
      delete body.reasoning_effort;
    }

    applyFingerprintTools(body, responses, { claude });
    if (responses && this.config.quirks?.forceAutoToolChoiceModels?.includes(baseModelId(model))) {
      body.tool_choice = "auto";
    }
    return injectReasoningContent({ provider: this.provider, model, body });
  }

  prepareRequestCredentials({ body, credentials = {}, providerSessionId, clientTool = "" } = {}) {
    const raw = credentials.rawHeaders || {};
    const native = Object.entries(raw).find(([key, value]) => {
      return key.toLowerCase() === SESSION_HEADER && OPENCODE_SESSION_RE.test(String(value || "").trim());
    })?.[1];
    const resolved = String(native || "").trim()
      || providerSessionId
      || resolveSessionId({ headers: raw, body, connectionId: credentials.connectionId, scope: "opencode" });
    const session = native
      ? String(native).trim()
      : providerSessionId || native
        ? translateSessionId(resolved, clientTool)
        : stableSessionId(credentials);
    return { ...credentials, [SESSION_FIELD]: session };
  }

  async execute(args) {
    const credentials = this.prepareRequestCredentials(args);
    return super.execute({
      ...args,
      credentials,
      directFetch: opencodeTlsFetch,
      directFetchProxyAware: true,
    });
  }
}

export default OpenCodeExecutor;
