// Schema v4 migration: additive analytics columns, rollup/lock/health/budget tables,
// and anonymization of any legacy raw API keys in usageHistory and usageDaily.
import { createHash } from "node:crypto";
import { TABLES, buildCreateTableSql } from "../schema.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

function toApiKeyId(key) {
  if (!key || typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed || trimmed === "local-no-key") return null;
  if (trimmed.startsWith("sha256_")) return trimmed;
  return `sha256_${createHash("sha256").update(trimmed).digest("hex").slice(0, 12)}`;
}

function toMasked(key) {
  if (!key || typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed || trimmed === "local-no-key" || trimmed.startsWith("sha256_")) return null;
  if (trimmed.length <= 12) return `${trimmed.charAt(0)}***`;
  return `${trimmed.slice(0, 8)}***${trimmed.slice(-4)}`;
}

const V4_TABLES = [
  "usageRollupHourly",
  "connectionModelLocks",
  "providerHealthChecks",
  "budgets",
];

export default {
  version: 4,
  name: "analytics-v4",
  up(db) {
    // 1. Add missing columns to usageHistory
    const existingCols = new Set(db.all("PRAGMA table_info(usageHistory)").map((c) => c.name));
    for (const [col, def] of Object.entries(TABLES.usageHistory.columns)) {
      if (existingCols.has(col)) continue;
      const safeDef = def.replace(/PRIMARY KEY( AUTOINCREMENT)?/i, "").replace(/UNIQUE/i, "").trim();
      db.exec(`ALTER TABLE usageHistory ADD COLUMN ${col} ${safeDef}`);
    }
    for (const idx of TABLES.usageHistory.indexes || []) {
      db.exec(idx);
    }

    // 2. Create v4 tables
    for (const name of V4_TABLES) {
      const def = TABLES[name];
      db.exec(buildCreateTableSql(name, def));
      for (const idx of def.indexes || []) db.exec(idx);
    }

    // 3. Scrub historical raw API keys from usageHistory
    const rawRows = db.all(
      `SELECT id, apiKey, apiKeyId, apiKeyMasked, meta FROM usageHistory WHERE apiKey IS NOT NULL AND apiKey != ''`
    );
    for (const row of rawRows) {
      const trimmed = String(row.apiKey).trim();
      if (trimmed.startsWith("sha256_") && row.apiKeyId) continue;
      const keyId = row.apiKeyId || toApiKeyId(trimmed);
      if (!keyId) continue;
      const meta = parseJson(row.meta, {}) || {};
      const masked = row.apiKeyMasked || meta.apiKeyMasked || toMasked(trimmed);
      if (masked && !meta.apiKeyMasked) meta.apiKeyMasked = masked;
      db.run(
        `UPDATE usageHistory SET apiKey = ?, apiKeyId = ?, apiKeyMasked = ?, meta = ? WHERE id = ?`,
        [keyId, keyId, masked || keyId, stringifyJson(meta), row.id]
      );
    }

    // 4. Scrub historical raw API keys from usageDaily.byApiKey
    const dayRows = db.all(`SELECT dateKey, data FROM usageDaily`);
    for (const dr of dayRows) {
      const day = parseJson(dr.data, null);
      if (!day?.byApiKey || typeof day.byApiKey !== "object") continue;
      let changed = false;
      const nextByApiKey = {};
      for (const [akKey, entry] of Object.entries(day.byApiKey)) {
        const parts = akKey.split("|");
        const rawKey = entry?.apiKey || (parts[0] && parts[0] !== "local-no-key" && !parts[0].startsWith("sha256_") ? parts[0] : null);
        const keyId = entry?.apiKeyId || toApiKeyId(rawKey) || (parts[0] === "local-no-key" ? "local-no-key" : parts[0]);
        const safeKey = keyId === "local-no-key" ? "local-no-key" : [keyId, ...parts.slice(1)].join("|");
        const nextEntry = { ...entry };
        if (nextEntry.apiKey) {
          if (!nextEntry.apiKeyMasked) nextEntry.apiKeyMasked = toMasked(nextEntry.apiKey);
          delete nextEntry.apiKey;
          changed = true;
        }
        if (keyId && nextEntry.apiKeyId !== keyId) {
          nextEntry.apiKeyId = keyId;
          changed = true;
        }
        if (safeKey !== akKey) changed = true;
        if (!nextByApiKey[safeKey]) {
          nextByApiKey[safeKey] = nextEntry;
        } else {
          nextByApiKey[safeKey].requests = (nextByApiKey[safeKey].requests || 0) + (nextEntry.requests || 0);
          nextByApiKey[safeKey].promptTokens = (nextByApiKey[safeKey].promptTokens || 0) + (nextEntry.promptTokens || 0);
          nextByApiKey[safeKey].completionTokens = (nextByApiKey[safeKey].completionTokens || 0) + (nextEntry.completionTokens || 0);
          nextByApiKey[safeKey].cachedTokens = (nextByApiKey[safeKey].cachedTokens || 0) + (nextEntry.cachedTokens || 0);
          nextByApiKey[safeKey].cost = (nextByApiKey[safeKey].cost || 0) + (nextEntry.cost || 0);
        }
      }
      if (changed) {
        day.byApiKey = nextByApiKey;
        db.run(`UPDATE usageDaily SET data = ? WHERE dateKey = ?`, [stringifyJson(day), dr.dateKey]);
      }
    }
  },
};
