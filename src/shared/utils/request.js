/**
 * Resilient HTTP client.
 *
 * Goals:
 *  - one normalized error type (`HttpError`) with status/code/data;
 *  - timeouts that do not leak timers or listeners;
 *  - exponential backoff with jitter, only for safe/idempotent retries;
 *  - in-flight dedupe so duplicate effects / double clicks share one request;
 *  - caller `AbortSignal` support (stop button, navigation).
 *
 * This module is framework-agnostic and safe to import from client or server.
 */

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export class HttpError extends Error {
  constructor(message, { status = 0, code = "", data = null, url = "", retryable = false, cause } = {}) {
    super(message || "Request failed", cause ? { cause } : undefined);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.data = data;
    this.url = url;
    this.retryable = retryable;
  }
}

export function isRetryable(error) {
  if (!error) return false;
  if (error.name === "AbortError") return false;
  if (error instanceof HttpError) return error.retryable;
  // fetch rejects with TypeError on network failures/DNS/offline.
  return true;
}

export function buildQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value == null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else {
      search.append(key, String(value));
    }
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

const inflight = new Map();

/**
 * Share a single promise between concurrent callers with the same key.
 * Failed promises are not cached, so a retry after a failure still runs.
 */
export function dedupeRequest(key, factory) {
  if (!key) return Promise.resolve().then(factory);
  const existing = inflight.get(key);
  if (existing) return existing;

  const promise = Promise.resolve()
    .then(factory)
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

export function clearDedupeCache() {
  inflight.clear();
}

function abortError(signal) {
  return signal?.reason || new DOMException("Aborted", "AbortError");
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError(signal));
    };
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function toText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join("\n");
  if (typeof value === "object") {
    if (typeof value.message === "string") return value.message;
    if (typeof value.text === "string") return value.text;
  }
  return "";
}

function extractErrorMessage(data) {
  if (!data) return "";
  if (typeof data === "string") return data.slice(0, 500);
  if (Array.isArray(data)) return toText(data.map(extractErrorMessage).filter(Boolean));
  const candidates = [
    data.error?.message,
    data.error,
    data.message,
    data.detail,
    data.title,
    data.reason,
  ];
  for (const candidate of candidates) {
    const text = toText(candidate);
    if (text.trim()) return text.trim();
  }
  return "";
}

function extractErrorCode(data) {
  if (!data || typeof data !== "object") return "";
  return String(data.code || data.error?.code || data.type || data.error?.type || "");
}

async function parseResponse(response, responseType) {
  if (responseType === "response") return response;
  if (response.status === 204) return null;

  const contentType = response.headers.get("content-type") || "";
  if (responseType === "text" || (!contentType.includes("application/json") && responseType === "auto")) {
    return response.text();
  }

  if (responseType === "json" || contentType.includes("application/json") || /\bjson\b/i.test(contentType)) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  return response.text();
}

async function executeOnce(url, { timeout, responseType, signal, ...init }) {
  const controller = new AbortController();
  let timedOut = false;

  const timer = timeout > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout)
    : null;

  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const data = await parseResponse(response, responseType);

    if (!response.ok) {
      const message = extractErrorMessage(data) || `Request failed with status ${response.status}`;
      throw new HttpError(message, {
        status: response.status,
        code: extractErrorCode(data),
        data,
        url,
        retryable: RETRYABLE_STATUS.has(response.status),
      });
    }

    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (signal?.aborted) throw abortError(signal);
    if (timedOut) {
      throw new HttpError(`Request timed out after ${timeout}ms`, {
        url,
        code: "ETIMEDOUT",
        retryable: true,
        cause: error,
      });
    }
    throw new HttpError(error?.message || "Network request failed", {
      url,
      code: "ENETWORK",
      retryable: true,
      cause: error,
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Perform an HTTP request with timeout + optional retry/dedupe.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {number} [options.timeout=20000] hard per-attempt timeout (ms), 0 disables
 * @param {number} [options.retries=2] max retries for idempotent/retryable failures
 * @param {number} [options.retryDelay=350] base backoff delay (ms)
 * @param {number} [options.retryFactor=2] backoff multiplier
 * @param {number} [options.retryMaxDelay=5000] backoff cap (ms)
 * @param {boolean|null} [options.retryOn=null] null => only idempotent methods, true => always
 * @param {"json"|"text"|"response"|"auto"} [options.responseType="json"]
 * @param {boolean} [options.dedupe=false] share an in-flight request
 * @param {string} [options.dedupeKey] override the dedupe key
 * @param {AbortSignal} [options.signal]
 */
export async function request(url, options = {}) {
  const {
    timeout = 20000,
    retries = 2,
    retryDelay = 350,
    retryFactor = 2,
    retryMaxDelay = 5000,
    retryOn = null,
    responseType = "json",
    dedupe = false,
    dedupeKey,
    signal,
    ...init
  } = options;

  const method = String(init.method || "GET").toUpperCase();
  const maxRetries = Number.isFinite(retries) ? Math.max(0, retries) : 0;
  const allowRetry = retryOn === true || (retryOn === null && IDEMPOTENT_METHODS.has(method));

  const run = async () => {
    let attempt = 0;

    for (;;) {
      try {
        return await executeOnce(url, { ...init, method, timeout, responseType, signal });
      } catch (error) {
        const canRetry = allowRetry && attempt < maxRetries && isRetryable(error) && !signal?.aborted;
        if (!canRetry) throw error;

        const base = Math.min(retryMaxDelay, retryDelay * retryFactor ** attempt);
        const jitter = base * (0.5 + Math.random() * 0.5);
        await sleep(jitter, signal);
        attempt += 1;
      }
    }
  };

  if (dedupe) return dedupeRequest(dedupeKey || `${method} ${url}`, run);
  return run();
}

export function get(url, options = {}) {
  return request(url, { ...options, method: "GET" });
}

export function getJson(url, options = {}) {
  return request(url, { retries: 1, timeout: 15000, ...options, method: "GET" });
}

export function post(url, data, options = {}) {
  const { rawBody = false, headers, ...rest } = options;
  return request(url, {
    ...rest,
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: rawBody ? data : JSON.stringify(data),
  });
}

export function put(url, data, options = {}) {
  const { rawBody = false, headers, ...rest } = options;
  return request(url, {
    ...rest,
    method: "PUT",
    headers: { "Content-Type": "application/json", ...headers },
    body: rawBody ? data : JSON.stringify(data),
  });
}

export function del(url, options = {}) {
  return request(url, { ...options, method: "DELETE" });
}

const client = { request, get, getJson, post, put, del, HttpError };
export default client;
