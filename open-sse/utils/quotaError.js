const GOOGLE_RPC_PREFIX = "type.googleapis.com/google.rpc.";
const QUOTA_HINT_RE = /RESOURCE_EXHAUSTED|resource has been exhausted|quota exceeded|exceeded your (?:current )?quota/i;

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findJson(text) {
  const direct = safeJson(text);
  if (direct) return direct;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return safeJson(text.slice(start, end + 1));
}

function parseDelayMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value * 1000;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] || "s").toLowerCase();
  const factor = unit === "ms" ? 1 : unit === "m" ? 60000 : unit === "h" ? 3600000 : 1000;
  return Math.round(amount * factor);
}

function classifyKind(quotaId, message) {
  const text = `${quotaId || ""} ${message || ""}`.toLowerCase();
  if (/per\s*day|perday|daily|\brpd\b/.test(text)) return "rpd";
  if (/tokens?\s*per|tokenper|\btpm\b/.test(text)) return "tpm";
  if (/per\s*minute|perminute|\brpm\b|rate\s*per\s*minute/.test(text)) return "rpm";
  return null;
}

function cleanMessage(message) {
  if (typeof message !== "string") return null;
  const cleaned = message.replace(/^\s*\[\d{3}\]:\s*/, "").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

function detailsArray(error) {
  const details = error?.details;
  return Array.isArray(details) ? details : [];
}

export function isGoogleQuotaError(text) {
  if (!text) return false;
  const str = typeof text === "string" ? text : JSON.stringify(text);
  return /RESOURCE_EXHAUSTED|google\.rpc\.QuotaFailure|google\.rpc\.RetryInfo/i.test(str);
}

export function parseQuotaErrorBody(bodyText) {
  const text = typeof bodyText === "string" ? bodyText : JSON.stringify(bodyText || "");
  if (!text || !QUOTA_HINT_RE.test(text)) return null;

  const json = findJson(text);
  const error = json?.error && typeof json.error === "object" ? json.error : json;
  const details = detailsArray(error);
  const quotaFailure = details.find((d) => String(d?.["@type"] || "").startsWith(`${GOOGLE_RPC_PREFIX}QuotaFailure`));
  const retryInfo = details.find((d) => String(d?.["@type"] || "").startsWith(`${GOOGLE_RPC_PREFIX}RetryInfo`));
  const violation = Array.isArray(quotaFailure?.violations) ? quotaFailure.violations[0] : null;
  const quotaId = violation?.quotaId || violation?.quotaMetric || null;
  const dimensions = violation?.quotaDimensions || null;
  const message = cleanMessage(error?.message || json?.message) || cleanMessage(text);
  const retryAfterMs = parseDelayMs(retryInfo?.retryDelay ?? error?.retryDelay ?? error?.retry_after);

  return {
    code: Number(error?.code) || 429,
    status: error?.status || null,
    message,
    quotaId,
    quotaKind: classifyKind(quotaId, message),
    retryAfterMs,
    project: dimensions?.project_id || dimensions?.project || error?.projectId || null,
  };
}
