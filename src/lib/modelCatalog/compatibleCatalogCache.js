import { createHash } from "node:crypto";
import { CACHE_TTL, MEMORY_CONFIG } from "open-sse/config/runtimeConfig.js";

export const COMPATIBLE_MODEL_CATALOG_TTL_MS =
  (CACHE_TTL.compatibleModelCatalog || 300) * 1000;

export const COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES =
  MEMORY_CONFIG.compatibleModelCatalogMaxEntries || 64;

/** @type {Map<string, { expiresAt: number, promise: Promise<unknown[]> }>} */
const catalogCache = new Map();

function normalizeScope(scope) {
  const provider = typeof scope?.provider === "string"
    ? scope.provider.trim().toLowerCase()
    : "";
  const baseUrl = typeof scope?.baseUrl === "string"
    ? scope.baseUrl.trim().replace(/\/+$/, "")
    : "";
  const apiKey = typeof scope?.apiKey === "string" ? scope.apiKey : "";
  return { provider, baseUrl, apiKey };
}

function cacheKey(scope) {
  const normalized = normalizeScope(scope);
  // Hash the whole scope: neither a provider credential nor a base URL that
  // embeds one is ever retained in a cache key. The digest still separates
  // accounts whose catalogues may differ.
  return createHash("sha256")
    .update(normalized.provider)
    .update("\u0000")
    .update(normalized.baseUrl)
    .update("\u0000")
    .update(normalized.apiKey || "anonymous")
    .digest("hex");
}

function removeExpired(now) {
  for (const [key, entry] of catalogCache) {
    if (entry.expiresAt <= now) catalogCache.delete(key);
  }
}

function trimToLimit() {
  while (catalogCache.size > COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES) {
    const oldest = catalogCache.keys().next().value;
    if (oldest === undefined) break;
    catalogCache.delete(oldest);
  }
}

/**
 * Fetch a compatible provider's model catalogue through a bounded TTL cache.
 * Concurrent callers share one in-flight request; successful non-empty
 * catalogues are reused for the configured TTL. Empty/error responses are not
 * cached, so a transient outage cannot pin the router to an empty catalogue.
 */
export async function getCachedCompatibleModelCatalog(scope, loader) {
  const key = cacheKey(scope);
  const now = Date.now();
  removeExpired(now);

  const cached = catalogCache.get(key);
  if (cached) {
    // Refresh insertion order so the bounded map behaves as an LRU.
    catalogCache.delete(key);
    catalogCache.set(key, cached);
    return cached.promise;
  }

  const entry = {
    // An in-flight load never expires: concurrent callers must keep sharing
    // one upstream request even when the provider is slower than the TTL.
    expiresAt: Number.POSITIVE_INFINITY,
    promise: null,
  };
  entry.promise = Promise.resolve()
    .then(() => loader())
    .then((value) => {
      const catalog = Array.isArray(value) ? value : [];
      // Start the TTL when a successful catalogue becomes reusable, rather
      // than consuming part of it while the upstream request is in flight.
      if (catalog.length > 0 && catalogCache.get(key) === entry) {
        entry.expiresAt = Date.now() + COMPATIBLE_MODEL_CATALOG_TTL_MS;
      }
      return catalog;
    });
  catalogCache.set(key, entry);
  trimToLimit();

  try {
    const value = await entry.promise;
    if (value.length === 0 && catalogCache.get(key) === entry) {
      catalogCache.delete(key);
    }
    return value;
  } catch (error) {
    if (catalogCache.get(key) === entry) catalogCache.delete(key);
    throw error;
  }
}

export function clearCompatibleModelCatalogCache() {
  catalogCache.clear();
}

export function getCompatibleModelCatalogCacheStats() {
  return {
    size: catalogCache.size,
    maxEntries: COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES,
    ttlMs: COMPATIBLE_MODEL_CATALOG_TTL_MS,
  };
}

export const __test__ = {
  cacheKey,
};
