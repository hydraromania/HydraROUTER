import { getProviderConnections, validateApiKey, updateProviderConnection, getSettings, getProxyPools } from "@/lib/localDb";
import { resolveConnectionProxyConfig, pickProxyPoolId } from "@/lib/network/connectionProxy";
import { formatRetryAfter, checkFallbackError, isModelLockActive, buildModelLockUpdate, getEarliestModelLockUntil } from "open-sse/services/accountFallback.js";
import { rateLimitTracker } from "open-sse/services/rateLimitTracker.js";
import { MAX_RATE_LIMIT_COOLDOWN_MS } from "open-sse/config/errorConfig.js";
import { isGoogleFamilyProvider } from "open-sse/config/modelRateLimits.js";
import { canExecute as canExecuteCircuit } from "open-sse/services/circuitBreaker.js";
import {
  isModelAllowedForConnection,
  selectByStrategy,
  recordConnectionUse,
} from "open-sse/services/selectionStrategies.js";
import { resolveProviderId, FREE_PROVIDERS } from "@/shared/constants/providers.js";
import { getAntigravityQuotaCache, getAntigravityModelQuota } from "./antigravityQuota.js";
import * as log from "../utils/logger.js";

// Per-provider selection mutex to avoid blocking unrelated providers.
const providerMutexes = new Map();

function withProviderMutex(providerId, fn) {
  const key = providerId || "__default__";
  const prev = providerMutexes.get(key) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => { release = resolve; });
  providerMutexes.set(key, prev.then(() => next));
  return prev.then(() => fn()).finally(() => release());
}

const GITHUB_MONTHLY_USAGE_LIMIT = "you've reached your additional usage limit for your plan";

// The shared tracker is keyed by connection id (not by the provider API key).
// Check it during credential selection as well as in chatCore: a combo must never
// dispatch to a connection whose target model is manually blocked or cooling down.
async function checkConnectionLimit(connectionId, providerId, model) {
  if (!connectionId || !model) return null;
  try {
    return await rateLimitTracker.checkLimit(connectionId, model, providerId);
  } catch {
    // Preserve the existing chatCore guard as the authoritative check if the
    // selection-time preflight cannot read its persisted state.
    return null;
  }
}

/**
 * Return whether at least one active connection can serve a provider model.
 * Used by provider-order recovery so it does not redirect into another model
 * that is blocked on every connection. Account rotation remains per-model: one
 * blocked connection does not make the model unavailable to the others.
 */
export async function hasAvailableProviderConnection(provider, model) {
  const providerId = resolveProviderId(provider);
  if (FREE_PROVIDERS[providerId]?.noAuth) return true;

  const connections = await getProviderConnections({ provider: providerId, isActive: true });
  for (const connection of connections) {
    if (isModelLockActive(connection, model)) continue;
    const enabled = connection.providerSpecificData?.enabledModels;
    if (providerId === "codex" && Array.isArray(enabled) && enabled.length && !enabled.includes(model)) continue;
    const check = await checkConnectionLimit(connection.id, providerId, model);
    if (!check || check.allowed) return true;
  }
  return false;
}

function githubMonthlyResetMs(status, errorText, provider) {
  if (resolveProviderId(provider) !== "github" || Number(status) !== 402) return null;
  if (!String(errorText || "").toLowerCase().includes(GITHUB_MONTHLY_USAGE_LIMIT)) return null;
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
}

/**
 * Get provider credentials from localDb
 * Filters out unavailable accounts and returns the selected account based on strategy
 * @param {string} provider - Provider name
 * @param {Set<string>|string|null} excludeConnectionIds - Connection ID(s) to exclude (for retry with next account)
 * @param {string|null} model - Model name for per-model rate limit filtering
 */
export async function getProviderCredentials(provider, excludeConnectionIds = null, model = null, options = {}) {
  // Normalize to Set for consistent handling
  const excludeSet = excludeConnectionIds instanceof Set
    ? excludeConnectionIds
    : (excludeConnectionIds ? new Set([excludeConnectionIds]) : new Set());
  const preferredConnectionId = options?.preferredConnectionId || null;
  const pinnedOnly = options?.pinPreferredConnection === true && !!preferredConnectionId;
  const requestedModel = options?.requestedModel || model;
  // Acquire per-provider mutex so unrelated providers never block each other.
  const providerKey = resolveProviderId(provider) || provider || "__default__";
  const prevMutex = providerMutexes.get(providerKey) || Promise.resolve();
  let resolveMutex;
  const nextMutex = new Promise(resolve => { resolveMutex = resolve; });
  providerMutexes.set(providerKey, prevMutex.then(() => nextMutex));

  try {
    await prevMutex;

    // Resolve alias to provider ID (e.g., "kc" -> "kilocode")
    const providerId = resolveProviderId(provider);

    // Inject a virtual connection for no-auth free providers (with optional proxy pool from settings)
    if (FREE_PROVIDERS[providerId]?.noAuth) {
      const settings = await getSettings();
      const override = (settings.providerStrategies || {})[providerId] || {};
      const strategy = override.rotateStrategy || "none";
      const allPools = await getProxyPools({ isActive: true });
      const activePools = allPools.filter((p) => String(p.proxyUrl || "").trim());

      // OpenCode rotates exits by proxy IP: treat each active pool as a rate-limit key
      // so blocked/exhausted IPs are skipped during rotation and fallback.
      let pickedId = override.proxyPoolId || null;
      let pickedPool = pickedId ? activePools.find((p) => p.id === pickedId) : null;
      if (providerId === "opencode" && (strategy !== "none" || activePools.length > 0)) {
        const candidates = strategy !== "none" ? activePools : (pickedPool ? [pickedPool] : activePools);
        const available = [];
        const localLimitChecks = new Map();
        for (const pool of candidates) {
          const virtualId = `proxy:${pool.id}`;
          if (excludeSet.has(virtualId)) continue;
          const check = await checkConnectionLimit(virtualId, providerId, model);
          if (check && !check.allowed) {
            localLimitChecks.set(virtualId, check);
            continue;
          }
          available.push(pool);
        }
        if (candidates.length > 0 && available.length === 0) {
          const firstLimit = localLimitChecks.values().next().value;
          const retryAfter = firstLimit?.retryAfterMs > 0 ? new Date(Date.now() + firstLimit.retryAfterMs).toISOString() : null;
          return {
            allRateLimited: true,
            retryAfter,
            retryAfterHuman: retryAfter ? formatRetryAfter(retryAfter) : "rate limited",
            lastError: firstLimit?.reason || "All proxy exit IPs unavailable",
            lastErrorCode: 429,
          };
        }
        pickedId = strategy !== "none"
          ? pickProxyPoolId(available.map((p) => p.id), strategy, providerId)
          : available[0]?.id || pickedId;
        pickedPool = available.find((p) => p.id === pickedId) || pickedPool;
      } else if (strategy !== "none") {
        pickedId = pickProxyPoolId(activePools.map((p) => p.id), strategy, providerId);
        pickedPool = activePools.find((p) => p.id === pickedId) || null;
      }

      const resolvedProxy = await resolveConnectionProxyConfig({ proxyPoolId: pickedId || "" });
      const virtualId = pickedId ? `proxy:${pickedId}` : "noauth";
      const pickedName = pickedPool?.name || pickedId || "Public";

      return {
        id: virtualId,
        connectionId: virtualId,
        connectionName: pickedName,
        isActive: true,
        accessToken: "public",
        providerSpecificData: {
          connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
          connectionProxyUrl: resolvedProxy.connectionProxyUrl,
          connectionNoProxy: resolvedProxy.connectionNoProxy,
          connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
          vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
          strictProxy: resolvedProxy.strictProxy === true,
        },
      };
    }

    const allConnections = await getProviderConnections({ provider: providerId, isActive: true });
    const connections = pinnedOnly ? allConnections.filter((c) => c.id === preferredConnectionId) : allConnections;
    log.debug("AUTH", `${provider} | total connections: ${connections.length}, excludeIds: ${excludeSet.size > 0 ? [...excludeSet].join(",") : "none"}, model: ${model || "any"}`);

    if (connections.length === 0) {
      log.warn("AUTH", `No credentials for ${provider}`);
      return null;
    }

    // Antigravity quota cache is lazy: only populated after that account returns 409/429.
    const isAntigravity = providerId === "antigravity";
    const antigravityQuotaCache = isAntigravity && model ? getAntigravityQuotaCache() : null;

    // Filter out model-locked, circuit-open, excluded, disabled-model, and Antigravity quota-exhausted connections.
    const candidateConnections = connections.filter(c => {
      if (excludeSet.has(c.id)) return false;
      if (isModelLockActive(c, model)) return false;
      if (!canExecuteCircuit(c.id)) return false;
      if (!isModelAllowedForConnection({
        enabledModels: c.providerSpecificData?.enabledModels,
        disabledModels: c.providerSpecificData?.disabledModels,
      }, requestedModel)) return false;
      // Antigravity: skip if live quota exhausted for this model
      if (isAntigravity && model && antigravityQuotaCache) {
        const connQuotas = antigravityQuotaCache.get(c.id);
        const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
        if (quota && quota.remainingPercentage <= 0 && quota.resetAt && new Date(quota.resetAt).getTime() > Date.now()) {
          const account = c.id?.slice(0, 8) || "unknown";
          log.info("AG_QUOTA", `${account} | CACHE_BLOCK ${model} — skip upstream until ${quota.resetAt}`);
          return false;
        }
      }
      return true;
    });

    const localLimitChecks = new Map();
    const availableConnections = [];
    for (const connection of candidateConnections) {
      const check = await checkConnectionLimit(connection.id, providerId, model);
      if (check && !check.allowed) {
        localLimitChecks.set(connection.id, check);
        log.debug("AUTH", `${provider} | skip ${connection.id?.slice(0, 8)} for ${model}: ${check.reason || "local rate limit"}`);
        continue;
      }
      availableConnections.push(connection);
    }

    log.debug("AUTH", `${provider} | available: ${availableConnections.length}/${connections.length}`);
    connections.forEach(c => {
      const excluded = excludeSet.has(c.id);
      const locked = isModelLockActive(c, model);
      if (excluded || locked) {
        const lockUntil = getEarliestModelLockUntil(c);
        log.debug("AUTH", `  → ${c.id?.slice(0, 8)} | ${excluded ? "excluded" : ""} ${locked ? `modelLocked(${model}) until ${lockUntil}` : ""}`);
      }
    });

    if (availableConnections.length === 0) {
      // Find earliest persistent lock or lazy Antigravity quota-cache reset for retry timing.
      const lockedConns = connections.filter(c => isModelLockActive(c, model));
      const expiries = lockedConns.map(c => getEarliestModelLockUntil(c)).filter(Boolean);
      if (isAntigravity && model && antigravityQuotaCache) {
        connections.forEach((c) => {
          const connQuotas = antigravityQuotaCache.get(c.id);
          const quota = getAntigravityModelQuota(connQuotas, model) || connQuotas?.[model];
          const resetAt = quota?.resetAt;
          if (resetAt && new Date(resetAt).getTime() > Date.now()) expiries.push(resetAt);
        });
      }
      for (const check of localLimitChecks.values()) {
        if (check.retryAfterMs > 0) expiries.push(new Date(Date.now() + check.retryAfterMs).toISOString());
      }
      const earliest = expiries.sort()[0] || null;
      if (earliest || localLimitChecks.size > 0) {
        const firstLocalLimit = localLimitChecks.values().next().value;
        const earliestConn = lockedConns[0] || candidateConnections.find((c) => localLimitChecks.has(c.id));
        const lastError = earliestConn?.lastError || firstLocalLimit?.reason || null;
        log.warn("AUTH", `${provider} | all ${connections.length} accounts locked for ${model || "all"} (${earliest ? formatRetryAfter(earliest) : lastError || "local rate limit"}) | lastError=${String(lastError || "").slice(0, 50)}`);
        return {
          allRateLimited: true,
          retryAfter: earliest,
          retryAfterHuman: earliest ? formatRetryAfter(earliest) : "rate limited",
          lastError,
          lastErrorCode: earliestConn?.errorCode || 429
        };
      }
      log.warn("AUTH", `${provider} | all ${connections.length} accounts unavailable`);
      return null;
    }

    const settings = await getSettings();
    // Per-provider strategy overrides global setting
    const providerOverride = (settings.providerStrategies || {})[providerId] || {};
    const strategy = providerOverride.fallbackStrategy || settings.fallbackStrategy || "fill-first";

    let connection;
    // Pin to preferred connection if specified and available
    if (preferredConnectionId) {
      connection = availableConnections.find((c) => c.id === preferredConnectionId);
      if (connection) {
        log.info("AUTH", `${provider} | pinned to ${connection.id?.slice(0, 8)} (${connection.name || connection.email || "unnamed"})`);
      }
    }
    if (connection) {
      // skip strategy
    } else if (strategy === "round-robin") {
      const stickyLimit = providerOverride.stickyRoundRobinLimit || settings.stickyRoundRobinLimit || 3;

      // Sort by lastUsed (most recent first) to find current candidate
      const byRecency = [...availableConnections].sort((a, b) => {
        if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
        if (!a.lastUsedAt) return 1;
        if (!b.lastUsedAt) return -1;
        return new Date(b.lastUsedAt) - new Date(a.lastUsedAt);
      });

      const current = byRecency[0];
      const currentCount = current?.consecutiveUseCount || 0;

      if (current && current.lastUsedAt && currentCount < stickyLimit) {
        // Stay with current account
        connection = current;
        // Update lastUsedAt and increment count (await to ensure persistence)
        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: (connection.consecutiveUseCount || 0) + 1
        });
      } else {
        // Pick the least recently used (excluding current if possible)
        const sortedByOldest = [...availableConnections].sort((a, b) => {
          if (!a.lastUsedAt && !b.lastUsedAt) return (a.priority || 999) - (b.priority || 999);
          if (!a.lastUsedAt) return -1;
          if (!b.lastUsedAt) return 1;
          return new Date(a.lastUsedAt) - new Date(b.lastUsedAt);
        });

        connection = sortedByOldest[0];

        // Update lastUsedAt and reset count to 1 (await to ensure persistence)
        await updateProviderConnection(connection.id, {
          lastUsedAt: new Date().toISOString(),
          consecutiveUseCount: 1
        });
      }
    } else if (["weighted-rr", "least-used", "lowest-latency-ewma", "quota-aware", "cost-aware"].includes(strategy)) {
      const normalizedCandidates = availableConnections.map((c) => ({
        ...c,
        weight: c.weight ?? c.providerSpecificData?.weight ?? 10,
        costTier: c.costTier ?? c.providerSpecificData?.costTier ?? "subscription",
      }));
      connection = selectByStrategy(normalizedCandidates, strategy, {
        provider: providerId,
        model: requestedModel || model || "*",
        stream: options?.stream !== false,
        quotaRemainingFn: (c, m) => {
          if (isAntigravity && m && antigravityQuotaCache) {
            const q = getAntigravityModelQuota(antigravityQuotaCache.get(c.id), m);
            if (q?.remainingPercentage != null) return q.remainingPercentage;
          }
          return c.providerSpecificData?.quotaRemainingPct ?? 100;
        },
      }) || availableConnections[0];
    } else {
      // Default: fill-first (already sorted by priority in getProviderConnections)
      connection = availableConnections[0];
    }
    if (connection?.id) recordConnectionUse(connection.id);

    const resolvedProxy = await resolveConnectionProxyConfig(connection.providerSpecificData || {});

    return {
      authType: connection.authType,
      apiKey: connection.apiKey,
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      idToken: connection.idToken,
      expiresAt: connection.expiresAt,
      expiresIn: connection.expiresIn,
      lastRefreshAt: connection.lastRefreshAt,
      projectId: connection.projectId,
      connectionName: connection.displayName || connection.name || connection.email || connection.id,
      copilotToken: connection.providerSpecificData?.copilotToken,
      providerSpecificData: {
        ...(connection.providerSpecificData || {}),
        connectionProxyEnabled: resolvedProxy.connectionProxyEnabled,
        connectionProxyUrl: resolvedProxy.connectionProxyUrl,
        connectionNoProxy: resolvedProxy.connectionNoProxy,
        connectionProxyPoolId: resolvedProxy.proxyPoolId || null,
        vercelRelayUrl: resolvedProxy.vercelRelayUrl || "",
        strictProxy: resolvedProxy.strictProxy === true,
      },
      connectionId: connection.id,
      // Include current status for optimization check
      testStatus: connection.testStatus,
      lastError: connection.lastError,
      // Pass full connection for clearAccountError to read modelLock_* keys
      _connection: connection
    };
  } finally {
    if (resolveMutex) resolveMutex();
  }
}

/**
 * Mark account+model as unavailable — locks modelLock_${model} in DB.
 * All errors (429, 401, 5xx, etc.) lock per model, not per account.
 * @param {string} connectionId
 * @param {number} status - HTTP status code from upstream
 * @param {string} errorText
 * @param {string|null} provider
 * @param {string|null} model - The specific model that triggered the error
 * @returns {{ shouldFallback: boolean, cooldownMs: number }}
 */
export async function markAccountUnavailable(connectionId, status, errorText, provider = null, model = null, resetsAtMs = null, isCombo = false) {
  if (!connectionId || connectionId === "noauth") return { shouldFallback: false, cooldownMs: 0 };
  const providerId = resolveProviderId(provider);

  // Virtual proxy-IP keys (e.g. OpenCode) live in rateLimits, not providerConnections.
  if (String(connectionId).startsWith("proxy:")) {
    if (Number(status) === 429 && provider) {
      const hit = await rateLimitTracker.recordRateLimitHit(connectionId, model || "__all__", providerId, {
        status: Number(status),
        message: errorText,
        retryAfterSec: resetsAtMs && resetsAtMs > Date.now() ? Math.ceil((resetsAtMs - Date.now()) / 1000) : undefined,
      }).catch(() => null);
      return { shouldFallback: true, cooldownMs: hit?.cooldownMs || 0 };
    }
    const { shouldFallback, cooldownMs } = checkFallbackError(status, errorText, 0, providerId);
    return { shouldFallback, cooldownMs: cooldownMs || 0 };
  }

  const connections = await getProviderConnections({ provider });
  const conn = connections.find(c => c.id === connectionId);
  const backoffLevel = conn?.backoffLevel || 0;

  // GitHub premium-request exhaustion is account-wide until the next UTC month.
  const githubResetAtMs = githubMonthlyResetMs(status, errorText, provider);

  // Record the 429 against the model tracker for every handler. Google-family
  // quota errors get a strike-based cooldown (short retries, then daily reset).

  // A Gemini-family key can be valid while lacking access to a specific model;
  // upstream answers 404. After repeated 404s for the same key+model, block that
  // pair permanently (until the user unblocks it), not the whole model.
  if (Number(status) === 404 && model && isGoogleFamilyProvider(providerId)) {
    const { blocked, count404 } = await rateLimitTracker.recordNotFound(connectionId, model, providerId);
    if (blocked) {
      const connName = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
      log.warn("AUTH", `${connName} manually blocked for ${model} after ${count404} 404s`);
      return { shouldFallback: true, cooldownMs: 0 };
    }
  }

  const quotaHit = Number(status) === 429 && provider
    ? await rateLimitTracker.recordRateLimitHit(connectionId, model || "__all__", providerId, {
        status: Number(status),
        message: errorText,
        retryAfterSec: resetsAtMs && resetsAtMs > Date.now() ? Math.ceil((resetsAtMs - Date.now()) / 1000) : undefined,
      }).catch(() => null)
    : null;

  // Provider-specific precise cooldown (e.g. codex usage_limit_reached resets_at) overrides backoff
  let shouldFallback, cooldownMs, newBackoffLevel;
  if (githubResetAtMs) {
    shouldFallback = true;
    cooldownMs = githubResetAtMs - Date.now();
    newBackoffLevel = 0;
  } else if (quotaHit?.googleQuota) {
    shouldFallback = true;
    const providerResetMs = resetsAtMs && resetsAtMs > Date.now() ? resetsAtMs - Date.now() : 0;
    cooldownMs = Math.max(quotaHit.cooldownMs || 0, providerResetMs);
    newBackoffLevel = 0;
  } else if (resetsAtMs && resetsAtMs > Date.now()) {
    shouldFallback = true;
    // Antigravity quota API provides exact per-model resetAt. Do not truncate it.
    cooldownMs = resolveProviderId(provider) === "antigravity"
      ? resetsAtMs - Date.now()
      : Math.min(resetsAtMs - Date.now(), MAX_RATE_LIMIT_COOLDOWN_MS);
    newBackoffLevel = 0;
  } else {
    ({ shouldFallback, cooldownMs, newBackoffLevel } = checkFallbackError(status, errorText, backoffLevel, resolveProviderId(provider)));
  }
  if (!shouldFallback) return { shouldFallback: false, cooldownMs: 0 };

  const reason = typeof errorText === "string" ? errorText.slice(0, 200) : "Provider error";
  const lockUpdate = buildModelLockUpdate(githubResetAtMs ? null : model, cooldownMs);

  await updateProviderConnection(connectionId, {
    ...lockUpdate,
    ...(!isCombo ? {
        testStatus: "unavailable",
        lastError: reason,
        errorCode: status,
        lastErrorAt: new Date().toISOString(),
    } : {}),
    backoffLevel: newBackoffLevel ?? backoffLevel
  });

  const lockKey = Object.keys(lockUpdate)[0];
  const connName = conn?.displayName || conn?.name || conn?.email || connectionId.slice(0, 8);
  log.warn("AUTH", `${connName} locked ${lockKey} for ${Math.round(cooldownMs / 1000)}s [${status}]`);

  if (provider && status && reason) {
    console.error(`❌ ${provider} [${status}]: ${reason}`);
  }

  return { shouldFallback: true, cooldownMs };
}

/**
 * Clear account error status on successful request.
 * - Clears modelLock_${model} (the model that just succeeded)
 * - Lazy-cleans any other expired modelLock_* keys
 * - Resets error state only if no active locks remain
 * @param {string} connectionId
 * @param {object} currentConnection - credentials object (has _connection) or raw connection
 * @param {string|null} model - model that succeeded
 */
export async function clearAccountError(connectionId, currentConnection, model = null) {
  if (!connectionId || connectionId === "noauth" || String(connectionId).startsWith("proxy:")) return;
  const conn = currentConnection._connection || currentConnection;
  const now = Date.now();
  const allLockKeys = Object.keys(conn).filter(k => k.startsWith("modelLock_"));

  if (!conn.testStatus && !conn.lastError && allLockKeys.length === 0) return;

  // Keys to clear: current model's lock + all expired locks
  const keysToClear = allLockKeys.filter(k => {
    if (model && k === `modelLock_${model}`) return true; // succeeded model
    if (model && k === "modelLock___all") return true;    // account-level lock
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() <= now;   // expired
  });

  if (keysToClear.length === 0 && conn.testStatus !== "unavailable" && !conn.lastError) return;

  // Check if any active locks remain after clearing
  const remainingActiveLocks = allLockKeys.filter(k => {
    if (keysToClear.includes(k)) return false;
    const expiry = conn[k];
    return expiry && new Date(expiry).getTime() > now;
  });

  const clearObj = Object.fromEntries(keysToClear.map(k => [k, null]));

  // Only reset error state if no active locks remain
  if (remainingActiveLocks.length === 0) {
    Object.assign(clearObj, {
      testStatus: "active",
      lastError: null,
      errorCode: null,
      lastErrorAt: null,
      backoffLevel: 0
    });
  }

  await updateProviderConnection(connectionId, clearObj);
}

/**
 * Extract API key from request headers
 */
export function extractApiKey(request) {
  // Check Authorization header first
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  // Check Anthropic x-api-key header
  const xApiKey = request.headers.get("x-api-key");
  if (xApiKey) {
    return xApiKey;
  }

  return null;
}

/**
 * Validate API key (optional - for local use can skip)
 */
export async function isValidApiKey(apiKey) {
  if (!apiKey) return false;
  return await validateApiKey(apiKey);
}
