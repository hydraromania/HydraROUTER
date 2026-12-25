import { getAdapter } from "../driver.js";

export async function getRateLimit(keyId, modelId, providerId) {
  if (!keyId) return null;
  const db = await getAdapter();
  return db.get("SELECT * FROM rateLimits WHERE keyId=? AND modelId=? AND providerId=?", [keyId, modelId, providerId]);
}

export async function getRateLimitsForProvider(providerId) {
  const db = await getAdapter();
  return db.all("SELECT * FROM rateLimits WHERE providerId=?", [providerId]);
}

async function update(keyId, modelId, providerId, fields) {
  if (!keyId) return;
  const db = await getAdapter();
  const current = db.get("SELECT * FROM rateLimits WHERE keyId=? AND modelId=? AND providerId=?", [keyId, modelId, providerId]);
  const next = {
    keyId, modelId, providerId, rpdCount: 0, rpdResetAt: (fields?.rpdResetAt || current?.rpdResetAt || 0), rpmCount: 0, rpmResetAt: 0,
    tpmCount: 0, tpmResetAt: 0, rateLimitedUntil: 0, manualBlockUntil: 0, count429: 0, count404: 0,
    quotaStrikes: 0, cooldownKind: null,
    discoveredRpd: null, discoveredRpm: null, discoveredTpm: null, quotaProject: null,
    quotaMessage: null, quotaAt: 0, lastRetryAfterSec: 0, ...(current || {}), ...fields,
    updatedAt: new Date().toISOString(),
  };
  db.run(`INSERT INTO rateLimits(keyId,modelId,providerId,rpdCount,rpdResetAt,rpmCount,rpmResetAt,tpmCount,tpmResetAt,rateLimitedUntil,manualBlockUntil,count429,count404,quotaStrikes,cooldownKind,discoveredRpd,discoveredRpm,discoveredTpm,quotaProject,quotaMessage,quotaAt,lastRetryAfterSec,updatedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(keyId,modelId,providerId) DO UPDATE SET rpdCount=excluded.rpdCount,rpdResetAt=excluded.rpdResetAt,rpmCount=excluded.rpmCount,rpmResetAt=excluded.rpmResetAt,tpmCount=excluded.tpmCount,tpmResetAt=excluded.tpmResetAt,rateLimitedUntil=excluded.rateLimitedUntil,manualBlockUntil=excluded.manualBlockUntil,count429=excluded.count429,count404=excluded.count404,quotaStrikes=excluded.quotaStrikes,cooldownKind=excluded.cooldownKind,discoveredRpd=excluded.discoveredRpd,discoveredRpm=excluded.discoveredRpm,discoveredTpm=excluded.discoveredTpm,quotaProject=excluded.quotaProject,quotaMessage=excluded.quotaMessage,quotaAt=excluded.quotaAt,lastRetryAfterSec=excluded.lastRetryAfterSec,updatedAt=excluded.updatedAt`,
    [next.keyId,next.modelId,next.providerId,next.rpdCount,next.rpdResetAt,next.rpmCount,next.rpmResetAt,next.tpmCount,next.tpmResetAt,next.rateLimitedUntil,next.manualBlockUntil,next.count429,next.count404,next.quotaStrikes,next.cooldownKind,next.discoveredRpd,next.discoveredRpm,next.discoveredTpm,next.quotaProject,next.quotaMessage,next.quotaAt,next.lastRetryAfterSec,next.updatedAt]);
  return next;
}

export const updateRpdCount = (k,m,p,v,r) => update(k,m,p,{ rpdCount:v, rpdResetAt:r });
export const updateRpmCount = (k,m,p,v,r) => update(k,m,p,{ rpmCount:v, rpmResetAt:r });
export const updateTpmCount = (k,m,p,v,r) => update(k,m,p,{ tpmCount:v, tpmResetAt:r });
export const updateRateLimitedUntil = (k,m,p,v) => update(k,m,p,{ rateLimitedUntil:v });
export const updateManualBlockUntil = (k,m,p,v) => update(k,m,p,{ manualBlockUntil:v });
export const updateQuotaCooldown = (k,m,p,fields) => update(k,m,p,fields);
export const resetQuotaCooldown = (k,m,p) => update(k,m,p,{ rateLimitedUntil: 0, quotaStrikes: 0, cooldownKind: null });

export async function increment429Count(keyId, modelId, providerId) {
  const row = await getRateLimit(keyId, modelId, providerId);
  const next = await update(keyId, modelId, providerId, { count429: (row?.count429 || 0) + 1 });
  return next?.count429 || 0;
}

export async function recordQuotaDiscovery(keyId, modelId, providerId, d) {
  const row = await getRateLimit(keyId, modelId, providerId) || {};
  const fields = {
    discoveredRpd: d.kind === "rpd" && d.limit != null ? d.limit : row.discoveredRpd ?? null,
    discoveredRpm: d.kind === "rpm" && d.limit != null ? d.limit : row.discoveredRpm ?? null,
    discoveredTpm: d.kind === "tpm" && d.limit != null ? d.limit : row.discoveredTpm ?? null,
    quotaProject: d.project || row.quotaProject || null,
    quotaMessage: String(d.message || row.quotaMessage || "").slice(0, 300),
    quotaAt: Date.now(), lastRetryAfterSec: Number(d.retryAfterSec) || 0,
  };
  const next = await update(keyId, modelId, providerId, fields);
  return { ...fields, at: next.quotaAt, retryAfterSec: next.lastRetryAfterSec };
}

export async function deleteRateLimit(keyId, modelId, providerId) {
  const db = await getAdapter();
  db.run("DELETE FROM rateLimits WHERE keyId=? AND modelId=? AND providerId=?", [keyId, modelId, providerId]);
}

export async function cleanupExpiredRateLimits(now = Date.now()) {
  const db = await getAdapter();
  db.run("DELETE FROM rateLimits WHERE rpdResetAt < ? AND rpmResetAt < ? AND tpmResetAt < ? AND rateLimitedUntil < ? AND manualBlockUntil < ?", [now,now,now,now,now]);
}

export async function getAllRateLimits() {
  const db = await getAdapter();
  return db.all("SELECT * FROM rateLimits");
}
