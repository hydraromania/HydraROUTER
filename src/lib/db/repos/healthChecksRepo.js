import { getAdapter } from "../driver.js";

export async function recordHealthCheck(check) {
  if (!check?.connectionId || !check?.provider) return;
  const db = await getAdapter();
  db.run(
    `INSERT INTO providerHealthChecks(connectionId, provider, model, valid, statusCode, latencyMs, errorType, errorMessage, checkedAt)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      check.connectionId,
      check.provider,
      check.model || null,
      check.valid ? 1 : 0,
      check.statusCode ?? null,
      check.latencyMs != null ? Math.round(Number(check.latencyMs)) : null,
      check.errorType || null,
      check.errorMessage ? String(check.errorMessage).slice(0, 300) : null,
      check.checkedAt || new Date().toISOString(),
    ]
  );
}

export async function getHealthChecks(connectionId, sinceIso = null, limit = 100) {
  const db = await getAdapter();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  if (sinceIso) {
    return db.all(
      `SELECT id, connectionId, provider, model, valid, statusCode, latencyMs, errorType, errorMessage, checkedAt
       FROM providerHealthChecks WHERE connectionId = ? AND checkedAt >= ? ORDER BY checkedAt DESC LIMIT ?`,
      [connectionId, sinceIso, safeLimit]
    );
  }
  return db.all(
    `SELECT id, connectionId, provider, model, valid, statusCode, latencyMs, errorType, errorMessage, checkedAt
     FROM providerHealthChecks WHERE connectionId = ? ORDER BY checkedAt DESC LIMIT ?`,
    [connectionId, safeLimit]
  );
}

export async function getUptimeSummary(connectionId, hours = 24) {
  const db = await getAdapter();
  const sinceIso = new Date(Date.now() - Math.max(1, hours) * 3600000).toISOString();
  const row = db.get(
    `SELECT COUNT(*) AS total, SUM(valid) AS ok, AVG(latencyMs) AS avgLatencyMs
     FROM providerHealthChecks WHERE connectionId = ? AND checkedAt >= ?`,
    [connectionId, sinceIso]
  );
  const total = row?.total || 0;
  const ok = row?.ok || 0;
  return {
    total,
    ok,
    uptimePct: total > 0 ? (ok / total) * 100 : null,
    avgLatencyMs: row?.avgLatencyMs != null ? Math.round(row.avgLatencyMs) : null,
  };
}
