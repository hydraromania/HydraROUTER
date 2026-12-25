import { getModelRateLimits, getRpdResetTime, setModelLimitOverrides, isGoogleFamilyProvider } from "../config/modelRateLimits.js";
import { QUOTA_COOLDOWN_POLICY, MODEL_NOT_FOUND_BLOCK_THRESHOLD } from "../config/errorConfig.js";
import { parseQuotaErrorBody, isGoogleQuotaError } from "../utils/quotaError.js";
import { getSettings, getRateLimit, getRateLimitsForProvider, updateRpdCount, updateRpmCount, updateTpmCount, updateRateLimitedUntil, updateManualBlockUntil, updateQuotaCooldown, resetQuotaCooldown, increment429Count, recordQuotaDiscovery, deleteRateLimit, cleanupExpiredRateLimits } from "@/lib/db/index.js";

// RPM/TPM windows roll over on the wall-clock minute boundary, so every key
// resets at the same instant instead of on a per-request rolling timer.
const nextMinuteReset = (now = Date.now()) => Math.floor(now / 60000) * 60000 + 60000;

function stableJitter(seed, maxMs) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % (maxMs + 1);
}

function quotaMessageText(info) {
  if (!info) return "";
  if (typeof info === "string") return info;
  if (typeof info.message === "string" && info.message) return info.message;
  if (info.errorText) return String(info.errorText);
  return "";
}

// Per-model overrides live in settings, but the chat path never loads them:
// only the /api/rate-limits route did. That makes a restart fall back to the
// registry defaults (usually Infinity) until the rate-limit page is opened.
// Hydrate once, lazily, on the first tracker use. The in-memory map is shared
// through globalThis, so route handlers and the SSE handlers see the same data.
let overridesHydrated = false;
let overridesHydrating = null;
async function hydrateLimitOverrides() {
  if (overridesHydrated) return;
  overridesHydrating ||= getSettings()
    .then((settings) => {
      if (settings?.rateLimitOverrides) setModelLimitOverrides(settings.rateLimitOverrides);
      overridesHydrated = true;
    })
    .catch(() => {})
    .finally(() => { overridesHydrating = null; });
  await overridesHydrating;
}

class RateLimitTracker {
  constructor() { this.trackers = new Map(); this.cleanupInterval = setInterval(() => this.cleanup(), 60000); }
  async getModelTracker(keyId, modelId, providerId) {
    await hydrateLimitOverrides();
    const key = `${keyId}:${providerId}:${modelId}`;
    let tracker = this.trackers.get(key);
    if (tracker) {
      // Recompute every time: saving limits in the UI must take effect
      // immediately, without a restart or a manual tracker reset.
      const nextLimits = getModelRateLimits(providerId, modelId);
      const previous = tracker.limits || {};
      const resetChanged = previous.rpdResetHour !== nextLimits.rpdResetHour
        || previous.resetTz !== nextLimits.resetTz;
      tracker.limits = nextLimits;
      if (resetChanged) {
        tracker.rpd.resetAt = getRpdResetTime(nextLimits.rpdResetHour, nextLimits.resetTz).getTime();
        await updateRpdCount(keyId, modelId, providerId, tracker.rpd.count, tracker.rpd.resetAt).catch(() => {});
      }
      return tracker;
    }
    const limits = getModelRateLimits(providerId, modelId); const now = Date.now();
    const persisted = await getRateLimit(keyId, modelId, providerId).catch(() => null);
    tracker = {
      keyId, modelId, providerId, limits,
      rpm: { count: persisted?.rpmResetAt > now ? persisted.rpmCount : 0, resetAt: persisted?.rpmResetAt > now ? persisted.rpmResetAt : nextMinuteReset(now) },
      tpm: { count: persisted?.tpmResetAt > now ? persisted.tpmCount : 0, resetAt: persisted?.tpmResetAt > now ? persisted.tpmResetAt : nextMinuteReset(now) },
      rpd: { count: persisted?.rpdResetAt > now ? persisted.rpdCount : 0, resetAt: persisted?.rpdResetAt > now ? persisted.rpdResetAt : getRpdResetTime(limits.rpdResetHour, limits.resetTz).getTime() },
      rateLimitedUntil: persisted?.rateLimitedUntil > now ? persisted.rateLimitedUntil : 0,
      manualBlockUntil: persisted?.manualBlockUntil > now ? persisted.manualBlockUntil : 0,
      cooldownKind: persisted?.cooldownKind || null,
      quotaStrikes: persisted?.quotaStrikes || 0,
      count429: persisted?.count429 || 0,
      count404: persisted?.count404 || 0,
      discovery: persisted?.discoveredRpd != null || persisted?.discoveredRpm != null || persisted?.discoveredTpm != null ? { rpdLimit: persisted.discoveredRpd, rpmLimit: persisted.discoveredRpm, tpmLimit: persisted.discoveredTpm } : null,
      updatedAt: persisted?.updatedAt || null,
    };
    this.trackers.set(key, tracker); return tracker;
  }
  async checkLimit(keyId, modelId, providerId, estimatedTokens = 0) {
    if (!keyId || keyId === "noauth") return { allowed: true, limits: {} };
    const t = await this.getModelTracker(keyId, modelId, providerId); const now = Date.now();
    if (now >= t.rpm.resetAt) { t.rpm.count = 0; t.rpm.resetAt = nextMinuteReset(now); await updateRpmCount(keyId,modelId,providerId,0,t.rpm.resetAt); }
    if (now >= t.tpm.resetAt) { t.tpm.count = 0; t.tpm.resetAt = nextMinuteReset(now); await updateTpmCount(keyId,modelId,providerId,0,t.tpm.resetAt); }
    if (now >= t.rpd.resetAt) {
      t.rpd.count = 0;
      t.rpd.resetAt = getRpdResetTime(t.limits.rpdResetHour,t.limits.resetTz).getTime();
      t.quotaStrikes = 0;
      t.cooldownKind = null;
      await updateQuotaCooldown(keyId,modelId,providerId,{ rpdCount:0, rpdResetAt:t.rpd.resetAt, quotaStrikes:0, cooldownKind:null });
    }
    if (t.manualBlockUntil > now) return { allowed:false, retryAfterMs:t.manualBlockUntil-now, limits:t.limits, reason:"manual block" };
    if (t.rateLimitedUntil > now) return { allowed:false, retryAfterMs:t.rateLimitedUntil-now, limits:t.limits, reason:t.cooldownKind === "rpd" ? "daily quota" : "429 cooldown" };
    if (t.rpm.count >= t.limits.rpm) return { allowed:false, retryAfterMs:t.rpm.resetAt-now, limits:t.limits, reason:"RPM exceeded" };
    if (t.tpm.count + estimatedTokens > t.limits.tpm) return { allowed:false, retryAfterMs:t.tpm.resetAt-now, limits:t.limits, reason:"TPM exceeded" };
    if (t.rpd.count >= t.limits.rpd) return { allowed:false, retryAfterMs:t.rpd.resetAt-now, limits:t.limits, reason:"RPD exceeded" };
    return { allowed:true, limits:t.limits };
  }
  async recordRequest(keyId, modelId, providerId, tokens = 0) { const t=await this.getModelTracker(keyId,modelId,providerId); t.rpm.count++; t.tpm.count += tokens || 0; await updateRpmCount(keyId,modelId,providerId,t.rpm.count,t.rpm.resetAt); await updateTpmCount(keyId,modelId,providerId,t.tpm.count,t.tpm.resetAt); return this.getUsage(keyId,modelId,providerId); }
  async recordSuccess(keyId, modelId, providerId) {
    const t=await this.getModelTracker(keyId,modelId,providerId);
    t.rpd.count++;
    t.rateLimitedUntil=0;
    t.cooldownKind=null;
    t.quotaStrikes=0;
    t.count404=0;
    await updateQuotaCooldown(keyId,modelId,providerId,{ rpdCount:t.rpd.count, rpdResetAt:t.rpd.resetAt, rateLimitedUntil:0, cooldownKind:null, quotaStrikes:0, count404:0 });
    return this.getUsage(keyId,modelId,providerId);
  }
  async getUsage(keyId, modelId, providerId) { const t=await this.getModelTracker(keyId,modelId,providerId); this.maybeResetRpmTpm(t); return { rpm:{used:t.rpm.count,limit:t.limits.rpm,remaining:Math.max(0,t.limits.rpm-t.rpm.count),resetAt:t.rpm.resetAt}, tpm:{used:t.tpm.count,limit:t.limits.tpm,remaining:Math.max(0,t.limits.tpm-t.tpm.count),resetAt:t.tpm.resetAt}, rpd:{used:t.rpd.count,limit:t.limits.rpd,remaining:Math.max(0,t.limits.rpd-t.rpd.count),resetAt:t.rpd.resetAt} }; }
  async getAllKeysUsage(modelId, providerId) {
    const rows = await getRateLimitsForProvider(providerId);
    const out = new Map();
    const now = Date.now();
    const limits = getModelRateLimits(providerId, modelId);
    for (const row of rows.filter((x)=>x.modelId===modelId)) {
      const t = { keyId: row.keyId, rpm: { count: row.rpmCount, resetAt: row.rpmResetAt }, tpm: { count: row.tpmCount, resetAt: row.tpmResetAt }, rpd: { count: row.rpdCount, resetAt: row.rpdResetAt } };
      const didReset = this.maybeResetRpmTpm(t, now);
      const didResetRpd = now >= t.rpd.resetAt;
      if (didResetRpd) {
        t.rpd.count = 0;
        t.rpd.resetAt = getRpdResetTime(limits.rpdResetHour, limits.resetTz).getTime();
      }
      if (didReset) {
        await updateRpmCount(row.keyId, modelId, providerId, t.rpm.count, t.rpm.resetAt);
        await updateTpmCount(row.keyId, modelId, providerId, t.tpm.count, t.tpm.resetAt);
      }
      if (didResetRpd) {
        await updateQuotaCooldown(row.keyId, modelId, providerId, { rpdCount:0, rpdResetAt:t.rpd.resetAt, quotaStrikes:0, cooldownKind:null });
      }
      out.set(row.keyId,{keyId:row.keyId,rpm:{used:t.rpm.count,limit:limits.rpm,remaining:Math.max(0,limits.rpm-t.rpm.count),resetAt:t.rpm.resetAt},tpm:{used:t.tpm.count,limit:limits.tpm,remaining:Math.max(0,limits.tpm-t.tpm.count),resetAt:t.tpm.resetAt},rpd:{used:t.rpd.count,limit:limits.rpd,remaining:Math.max(0,limits.rpd-t.rpd.count),resetAt:t.rpd.resetAt},rateLimitedUntil:row.rateLimitedUntil,manualBlockUntil:row.manualBlockUntil,count429:row.count429,quotaStrikes:didResetRpd?0:(row.quotaStrikes||0),cooldownKind:didResetRpd?null:(row.cooldownKind||null),quotaMessage:row.quotaMessage||null,quotaProject:row.quotaProject||null,quotaAt:row.quotaAt||0,lastRetryAfterSec:row.lastRetryAfterSec||0,updatedAt:row.updatedAt,discovery:null});
    }
    return [...out.values()];
  }
  maybeResetRpmTpm(t, now = Date.now()) { let reset = false; if (now >= t.rpm.resetAt) { t.rpm.count = 0; t.rpm.resetAt = nextMinuteReset(now); reset = true; } if (now >= t.tpm.resetAt) { t.tpm.count = 0; t.tpm.resetAt = nextMinuteReset(now); reset = true; } return reset; }
  async recordRateLimitHit(keyId, modelId, providerId, info={}) {
    const t=await this.getModelTracker(keyId,modelId,providerId);
    const now=Date.now();
    if (now >= t.rpd.resetAt) {
      t.rpd.count=0;
      t.rpd.resetAt=getRpdResetTime(t.limits.rpdResetHour,t.limits.resetTz).getTime();
      t.quotaStrikes=0;
      t.cooldownKind=null;
    }

    const message=quotaMessageText(info);
    const parsed=parseQuotaErrorBody(message) || {};
    const google=(isGoogleQuotaError(message) || isGoogleFamilyProvider(providerId)) && Number(info.status ?? 429) === 429;
    const requestedMs=Number(info.retryAfterSec)>0 ? Number(info.retryAfterSec)*1000 : parsed.retryAfterMs;
    // A daily lock is only justified when the local RPD counter actually
    // reached the configured limit. Without this guard, a burst of per-minute
    // 429s was escalated to "daily quota" and locked models for up to 24h
    // while RPD usage was still far below the limit.
    const rpdExhausted=Number.isFinite(t.limits.rpd) && t.rpd.count >= t.limits.rpd;
    let kind=info.kind || parsed.quotaKind || null;
    let strikes=0;
    if (google) {
      if (kind === "rpm" || kind === "tpm") strikes=0;
      else if (kind === "rpd") strikes=Math.min(Math.max((t.quotaStrikes||0)+1, QUOTA_COOLDOWN_POLICY.strikeThreshold), 99);
      else strikes=Math.min((t.quotaStrikes||0)+1, 99);
    }
    let cooldownMs;

    if (kind === "rpd" && (google || info.kind === "rpd")) {
      cooldownMs=Math.max(60000,t.rpd.resetAt-now)+stableJitter(`${keyId}:${providerId}:${modelId}:rpd`, QUOTA_COOLDOWN_POLICY.dailyJitterMs);
    } else if (google && (kind === "rpm" || kind === "tpm")) {
      cooldownMs=Math.min(Math.max(requestedMs || QUOTA_COOLDOWN_POLICY.shortCooldownMs, 5000), 120000)+stableJitter(`${keyId}:${providerId}:${modelId}:${kind}:${strikes}`, QUOTA_COOLDOWN_POLICY.shortJitterMs);
    } else if (google && strikes >= QUOTA_COOLDOWN_POLICY.strikeThreshold && rpdExhausted) {
      kind="rpd";
      cooldownMs=Math.max(60000,t.rpd.resetAt-now)+stableJitter(`${keyId}:${providerId}:${modelId}:rpd`, QUOTA_COOLDOWN_POLICY.dailyJitterMs);
    } else if (google) {
      kind=kind || "quota";
      const hintedMs=requestedMs ? Math.min(requestedMs, Math.max(60000, t.rpd.resetAt-now)) : 0;
      cooldownMs=Math.max(QUOTA_COOLDOWN_POLICY.shortCooldownMs+stableJitter(`${keyId}:${providerId}:${modelId}:${kind}:${strikes}`, QUOTA_COOLDOWN_POLICY.shortJitterMs), hintedMs);
    } else {
      cooldownMs=Math.min(Math.max(requestedMs || QUOTA_COOLDOWN_POLICY.shortCooldownMs, 5000), QUOTA_COOLDOWN_POLICY.retryCapMs)+stableJitter(`${keyId}:${providerId}:${modelId}:${strikes}`, QUOTA_COOLDOWN_POLICY.shortJitterMs);
    }

    t.rateLimitedUntil=now+cooldownMs;
    t.cooldownKind=kind;
    t.quotaStrikes=strikes;
    await updateQuotaCooldown(keyId,modelId,providerId,{ rateLimitedUntil:t.rateLimitedUntil, cooldownKind:kind, quotaStrikes:strikes });
    t.count429=await increment429Count(keyId,modelId,providerId);
    const retryAfterSec=info.retryAfterSec ?? (parsed.retryAfterMs ? Math.ceil(parsed.retryAfterMs/1000) : Math.ceil(cooldownMs/1000));
    if (message || kind || parsed.quotaId || parsed.project) {
      t.discovery=await recordQuotaDiscovery(keyId,modelId,providerId,{ kind, limit:info.limit, project:info.project || parsed.project, message:message || parsed.message, retryAfterSec, quotaId:parsed.quotaId });
    }
    return { rateLimitedUntil:t.rateLimitedUntil, cooldownMs, count429:t.count429, quotaStrikes:strikes, kind, googleQuota:google };
  }
  async isRateLimited(keyId,modelId,providerId) { const t=await this.getModelTracker(keyId,modelId,providerId); return t.rateLimitedUntil>Date.now()||t.manualBlockUntil>Date.now(); }
  async recordNotFound(k,m,p,threshold=MODEL_NOT_FOUND_BLOCK_THRESHOLD) {
    const t=await this.getModelTracker(k,m,p);
    if (t.manualBlockUntil > Date.now()) return { blocked:true, count404:t.count404 };
    t.count404=(t.count404||0)+1;
    await updateQuotaCooldown(k,m,p,{ count404:t.count404 });
    if (t.count404 >= threshold) {
      await this.recordManualBlock(k,m,p);
      return { blocked:true, count404:t.count404 };
    }
    return { blocked:false, count404:t.count404 };
  }
  async recordManualBlock(k,m,p) { const t=await this.getModelTracker(k,m,p); t.manualBlockUntil=4102444800000; return updateManualBlockUntil(k,m,p,t.manualBlockUntil); }
  async clearManualBlock(k,m,p) { const t=await this.getModelTracker(k,m,p); t.manualBlockUntil=0; t.count404=0; const res=await updateManualBlockUntil(k,m,p,0); await updateQuotaCooldown(k,m,p,{ count404:0 }); return res; }
  async clearCooldown(k,m,p) { const t=await this.getModelTracker(k,m,p); t.rateLimitedUntil=0; t.cooldownKind=null; t.quotaStrikes=0; return resetQuotaCooldown(k,m,p); }
  async resetLimits(k,m,p) { this.trackers.delete(`${k}:${p}:${m}`); return deleteRateLimit(k,m,p); }
  async setRpdCount(k,m,p,v) { const t=await this.getModelTracker(k,m,p); t.rpd.count=Math.max(0,Math.floor(v)); return updateRpdCount(k,m,p,t.rpd.count,t.rpd.resetAt); }
  async setRpmCount(k,m,p,v) { const t=await this.getModelTracker(k,m,p); t.rpm.count=Math.max(0,Math.floor(v)); return updateRpmCount(k,m,p,t.rpm.count,t.rpm.resetAt); }
  async setTpmCount(k,m,p,v) { const t=await this.getModelTracker(k,m,p); t.tpm.count=Math.max(0,Math.floor(v)); return updateTpmCount(k,m,p,t.tpm.count,t.tpm.resetAt); }
  async cleanup() { await cleanupExpiredRateLimits().catch(()=>{}); }
  stop() { clearInterval(this.cleanupInterval); }
}
export const rateLimitTracker = globalThis.__hydrarouterRateLimitTracker ??= new RateLimitTracker();
export async function checkAndRecordRateLimit(connectionId, modelStr, estimatedTokens=0) { const i=modelStr.indexOf("/"); if(i<0)return {allowed:true}; const provider=modelStr.slice(0,i),model=modelStr.slice(i+1); const check=await rateLimitTracker.checkLimit(connectionId,model,provider,estimatedTokens); if(!check.allowed)return {allowed:false,retryAfterMs:check.retryAfterMs,message:`Rate limit exceeded for ${modelStr} (${check.reason}). Retry after ${Math.ceil(check.retryAfterMs/1000)}s.`,limits:check.limits}; return {allowed:true,usage:await rateLimitTracker.recordRequest(connectionId,model,provider,estimatedTokens)}; }
