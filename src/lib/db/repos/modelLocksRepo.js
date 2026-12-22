import { getAdapter } from "../driver.js";

export async function upsertModelLock(connectionId, model, lockedUntil, meta = {}) {
  if (!connectionId || !model || !lockedUntil) return;
  const db = await getAdapter();
  const isoUntil = typeof lockedUntil === "number" ? new Date(lockedUntil).toISOString() : String(lockedUntil);
  db.run(
    `INSERT INTO connectionModelLocks(connectionId, model, lockedUntil, statusCode, errorType, reason, updatedAt)
     VALUES(?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(connectionId, model) DO UPDATE SET
       lockedUntil = excluded.lockedUntil,
       statusCode = excluded.statusCode,
       errorType = excluded.errorType,
       reason = excluded.reason,
       updatedAt = excluded.updatedAt`,
    [
      connectionId,
      model,
      isoUntil,
      meta.statusCode ?? null,
      meta.errorType ?? null,
      meta.reason ? String(meta.reason).slice(0, 300) : null,
      new Date().toISOString(),
    ]
  );
}

export async function getActiveModelLocks(connectionId, nowIso = new Date().toISOString()) {
  const db = await getAdapter();
  if (connectionId) {
    return db.all(
      `SELECT connectionId, model, lockedUntil, statusCode, errorType, reason, updatedAt
       FROM connectionModelLocks WHERE connectionId = ? AND lockedUntil > ? ORDER BY lockedUntil ASC`,
      [connectionId, nowIso]
    );
  }
  return db.all(
    `SELECT connectionId, model, lockedUntil, statusCode, errorType, reason, updatedAt
     FROM connectionModelLocks WHERE lockedUntil > ? ORDER BY lockedUntil ASC`,
    [nowIso]
  );
}

export async function deleteModelLock(connectionId, model) {
  const db = await getAdapter();
  db.run(`DELETE FROM connectionModelLocks WHERE connectionId = ? AND model = ?`, [connectionId, model]);
}

export async function cleanupExpiredModelLocks(nowIso = new Date().toISOString()) {
  const db = await getAdapter();
  const res = db.run(`DELETE FROM connectionModelLocks WHERE lockedUntil <= ?`, [nowIso]);
  return res?.changes ?? 0;
}
