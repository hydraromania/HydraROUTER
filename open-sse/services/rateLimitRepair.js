// Automatic repair for rate-limit state.
//
// Two failure modes caused "models blocked for 24h" even though local RPD
// usage was far below the configured limit:
//   1. Google quota errors were escalated to a daily lock after repeated
//      per-minute 429s (the escalation is now gated on the RPD counter).
//   2. Locks created before that fix stayed persisted until the next reset.
//
// This job clears daily cooldowns whose own RPD counter does not support them,
// drops expired modelLocks and reactivates connections that have no lock left.
// It runs lazily (throttled per provider) and can be forced from the dashboard.
import { getModelRateLimits, RATE_LIMIT_PACING } from "../config/modelRateLimits.js";
import { getRateLimitsForProvider } from "@/lib/db/index.js";
import { parseQuotaErrorBody } from "../utils/quotaError.js";
import { rateLimitTracker } from "./rateLimitTracker.js";
import { clearConnectionModelLock, clearExpiredModelLocks } from "./connectionLocks.js";

const lastRunAt = globalThis.__hydrarouterRateLimitRepairAt ??= new Map();

// A real "requests per day" quota error is Google telling us the key is done
// for the day: keep it even when the local counter lags. Everything else that
// ended up as a daily lock was an escalation from per-minute 429s.
function isExplicitDailyQuota(row) {
  const parsed = parseQuotaErrorBody(row.quotaMessage || "");
  return parsed?.quotaKind === "rpd";
}

export async function repairRateLimitState(provider, { force = false } = {}) {
  if (!provider) return { skipped: true, repairedCooldowns: 0, clearedLocks: 0 };
  const now = Date.now();
  if (!force && now - (lastRunAt.get(provider) || 0) < RATE_LIMIT_PACING.repairIntervalMs) {
    return { skipped: true, repairedCooldowns: 0, clearedLocks: 0 };
  }
  lastRunAt.set(provider, now);

  const rows = await getRateLimitsForProvider(provider);
  let repairedCooldowns = 0;
  for (const row of rows) {
    const lockUntil = Number(row.rateLimitedUntil) || 0;
    if (lockUntil <= now) continue;
    // Only daily locks are suspicious: shorter cooldowns expire on their own.
    if (row.cooldownKind !== "rpd") continue;
    if (isExplicitDailyQuota(row)) continue;
    const limits = getModelRateLimits(provider, row.modelId);
    const rpdExhausted = Number.isFinite(limits.rpd) && (Number(row.rpdCount) || 0) >= limits.rpd;
    if (rpdExhausted) continue;
    await rateLimitTracker.clearCooldown(row.keyId, row.modelId, provider);
    await clearConnectionModelLock(provider, row.keyId, row.modelId);
    repairedCooldowns += 1;
  }

  const clearedLocks = await clearExpiredModelLocks(provider, now);
  return { skipped: false, repairedCooldowns, clearedLocks };
}
