import {
  REDACTED_VALUE,
  SENSITIVE_FIELD_NAMES,
  SENSITIVE_FIELD_SUFFIXES,
  SENSITIVE_HEADER_NAMES,
  SENSITIVE_HEADER_SUFFIXES,
  SENSITIVE_QUERY_PARAM_NAMES,
  SENSITIVE_QUERY_PARAM_SUFFIXES,
  SENSITIVE_TEXT_LABELS,
} from "../config/redaction.js";

export { REDACTED_VALUE } from "../config/redaction.js";

const HEADER_NAME_SET = new Set(SENSITIVE_HEADER_NAMES);
const HEADER_SUFFIXES = SENSITIVE_HEADER_SUFFIXES.map((suffix) => suffix.toLowerCase());
const FIELD_NAME_SET = new Set(SENSITIVE_FIELD_NAMES);
const FIELD_SUFFIXES = SENSITIVE_FIELD_SUFFIXES.map((suffix) => suffix.toLowerCase());
const QUERY_NAME_SET = new Set(
  SENSITIVE_QUERY_PARAM_NAMES.map((name) => normalizeFieldName(name)),
);
const QUERY_SUFFIXES = SENSITIVE_QUERY_PARAM_SUFFIXES.map((suffix) => normalizeFieldName(suffix));
const SENSITIVE_TEXT_ASSIGNMENT = new RegExp(
  `\\b(${SENSITIVE_TEXT_LABELS.join("|")})\\b(\\s*["']?\\s*[:=]\\s*)(?:"([^"\\r\\n]*)"|'([^'\\r\\n]*)'|([^\\s,;}\\]]+))`,
  "gi",
);

function normalizeFieldName(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True when a header name is known to carry a credential or session secret. */
export function isSensitiveHeaderName(name) {
  const lower = String(name || "").trim().toLowerCase();
  if (!lower) return false;
  if (HEADER_NAME_SET.has(lower)) return true;
  return HEADER_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** True when a structured field name is known to carry a credential. */
export function isSensitiveFieldName(name) {
  const normalized = normalizeFieldName(name);
  if (!normalized) return false;
  if (FIELD_NAME_SET.has(normalized)) return true;
  return FIELD_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function isSensitiveQueryParam(name) {
  const normalized = normalizeFieldName(name);
  if (!normalized) return false;
  if (QUERY_NAME_SET.has(normalized)) return true;
  return QUERY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function setSafeField(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function headerEntries(headers) {
  if (!headers) return [];
  if (typeof headers.entries === "function") {
    try {
      return Array.from(headers.entries());
    } catch {
      return [];
    }
  }
  if (Array.isArray(headers)) return headers.filter((entry) => Array.isArray(entry) && entry.length >= 2);
  if (typeof headers !== "object") return [];
  return Object.entries(headers);
}

function redactHeaderValue(value) {
  if (typeof value === "string") return redactSensitiveText(value);
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "string" ? redactSensitiveText(item) : item));
  }
  return value;
}

function redactMalformedUrl(input) {
  const withoutUserInfo = input.replace(
    /^([a-z][a-z\d+.-]*:\/\/|\/\/)[^/?#\s@]+@/i,
    "$1",
  );
  return withoutUserInfo.replace(
    /([?&#])([^=&#\s]+)=([^&#\s]*)/g,
    (match, separator, rawKey, value) => {
      let key = rawKey;
      try {
        key = decodeURIComponent(rawKey.replace(/\+/g, " "));
      } catch {
        // Keep the raw key when it is not valid percent-encoding.
      }
      return isSensitiveQueryParam(key)
        ? `${separator}${rawKey}=${REDACTED_VALUE}`
        : match;
    },
  );
}

/**
 * Return a copy of a header collection with credential-bearing values masked.
 * Accepts plain objects, Headers instances, and [name, value] tuples.
 */
export function redactHeaders(headers) {
  const redacted = {};
  for (const [name, value] of headerEntries(headers)) {
    if (typeof name !== "string" || !name) continue;
    setSafeField(
      redacted,
      name,
      isSensitiveHeaderName(name) ? REDACTED_VALUE : redactHeaderValue(value),
    );
  }
  return redacted;
}

/**
 * Return a copy of a JSON-like value with credential-shaped fields masked.
 * The input is never mutated. Circular references are replaced with a marker.
 */
export function redactSensitiveFields(value, options = {}) {
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0
    ? options.maxDepth
    : 20;
  const ancestors = new WeakSet();

  const visit = (current, depth) => {
    if (depth > maxDepth) return "[TRUNCATED]";
    if (typeof current === "string") return redactSensitiveText(current);
    if (current === null || typeof current !== "object") return current;
    if (ancestors.has(current)) return "[Circular]";

    if (current instanceof Date) return current.toISOString();
    if (typeof URL !== "undefined" && current instanceof URL) {
      return redactUrl(current.toString());
    }

    if (Array.isArray(current)) {
      ancestors.add(current);
      try {
        return current.map((item) => visit(item, depth + 1));
      } finally {
        ancestors.delete(current);
      }
    }

    ancestors.add(current);
    try {
      const output = {};
      // Copy enumerable fields even for class instances. JSON.stringify would
      // expose those fields too, so returning the original instance unchanged
      // would bypass this fail-safe redaction.
      for (const [key, item] of Object.entries(current)) {
        setSafeField(
          output,
          key,
          isSensitiveFieldName(key) ? REDACTED_VALUE : visit(item, depth + 1),
        );
      }
      return output;
    } finally {
      ancestors.delete(current);
    }
  };

  return visit(value, 0);
}

/**
 * Mask credentials embedded in a URL's userinfo or query string.
 * Relative URLs keep their relative form.
 */
export function redactUrl(value) {
  if (value === null || value === undefined) return value;
  const input = String(value);
  const absolute = /^[a-z][a-z\d+.-]*:\/\//i.test(input);

  let parsed;
  try {
    parsed = new URL(input, "http://redaction.invalid/");
  } catch {
    return redactMalformedUrl(input);
  }

  parsed.username = "";
  parsed.password = "";

  const params = new URLSearchParams();
  for (const [key, paramValue] of parsed.searchParams) {
    params.append(key, isSensitiveQueryParam(key) ? REDACTED_VALUE : paramValue);
  }
  parsed.search = params.toString();

  // OAuth implicit-flow responses put credentials in the fragment rather than
  // the query string. Treat a fragment shaped like key=value pairs as a query,
  // while leaving ordinary anchors (for example "#results") untouched.
  if (parsed.hash) {
    const fragment = parsed.hash.slice(1);
    if (fragment.includes("=")) {
      const fragmentParams = new URLSearchParams();
      let fragmentChanged = false;
      for (const [key, paramValue] of new URLSearchParams(fragment)) {
        const sensitive = isSensitiveQueryParam(key);
        fragmentChanged ||= sensitive;
        fragmentParams.append(key, sensitive ? REDACTED_VALUE : paramValue);
      }
      if (fragmentChanged) parsed.hash = `#${fragmentParams.toString()}`;
    }
  }

  return absolute ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/** Mask common credential shapes in free-form diagnostic text. */
export function redactSensitiveText(value) {
  if (value === null || value === undefined) return value;
  return String(value)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED_VALUE}`)
    .replace(
      SENSITIVE_TEXT_ASSIGNMENT,
      (match, label, separator, doubleQuoted, singleQuoted, plain) => {
        const captured = doubleQuoted ?? singleQuoted ?? plain ?? "";
        // Keep short numeric status codes ("status code: 500") readable while
        // still masking opaque values such as OAuth authorization codes.
        if (String(label).toLowerCase() === "code" && /^\d{1,4}$/.test(captured)) {
          return match;
        }
        const quote = doubleQuoted !== undefined
          ? '"'
          : singleQuoted !== undefined ? "'" : "";
        return `${label}${separator}${quote}${REDACTED_VALUE}${quote}`;
      },
    )
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (url) => redactUrl(url));
}

export const __test__ = {
  isSensitiveHeaderName,
  isSensitiveFieldName,
};
