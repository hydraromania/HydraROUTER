// ⚠️ AGENT/DEV: Bump this by +1 EVERY TIME you change the schema below
// (add/remove/alter a table, column, or index in TABLES). It drives the
// pre-change safety backup in migrate.js: when the stored version is lower,
// one lightweight DB backup is taken before applying schema changes. Forgetting
// to bump only skips that backup — it does NOT break the additive auto-sync.
export const SCHEMA_VERSION = 6;

export const PRAGMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA mmap_size = 30000000;
PRAGMA cache_size = -64000;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
`;

// Declarative current schema. Used by syncSchemaFromTables() to
// auto-add missing tables/columns/indexes after versioned migrations.
// For destructive changes (drop/rename/type-change), write a migration file.
export const TABLES = {
  _meta: {
    columns: {
      key: "TEXT PRIMARY KEY",
      value: "TEXT NOT NULL",
    },
  },
  settings: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      data: "TEXT NOT NULL",
    },
  },
  providerConnections: {
    columns: {
      id: "TEXT PRIMARY KEY",
      provider: "TEXT NOT NULL",
      authType: "TEXT NOT NULL",
      name: "TEXT",
      email: "TEXT",
      priority: "INTEGER",
      isActive: "INTEGER DEFAULT 1",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pc_provider ON providerConnections(provider)",
      "CREATE INDEX IF NOT EXISTS idx_pc_provider_active ON providerConnections(provider, isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pc_priority ON providerConnections(provider, priority)",
    ],
  },
  providerNodes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      type: "TEXT",
      name: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_pn_type ON providerNodes(type)"],
  },
  proxyPools: {
    columns: {
      id: "TEXT PRIMARY KEY",
      isActive: "INTEGER DEFAULT 1",
      testStatus: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pp_active ON proxyPools(isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pp_status ON proxyPools(testStatus)",
    ],
  },
  apiKeys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      name: "TEXT",
      machineId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      // Per-key access control. Additive columns, picked up by
      // syncSchemaFromTables() on boot; existing rows read as unrestricted (0).
      accessRestricted: "INTEGER DEFAULT 0",
      accessAllow: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_ak_key ON apiKeys(key)"],
  },
  combos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT UNIQUE NOT NULL",
      kind: "TEXT",
      models: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_combo_name ON combos(name)"],
  },
  kv: {
    columns: {
      scope: "TEXT NOT NULL",
      key: "TEXT NOT NULL",
      value: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (scope, key)",
    indexes: ["CREATE INDEX IF NOT EXISTS idx_kv_scope ON kv(scope)"],
  },
  usageHistory: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      apiKey: "TEXT",
      endpoint: "TEXT",
      promptTokens: "INTEGER DEFAULT 0",
      completionTokens: "INTEGER DEFAULT 0",
      cost: "REAL DEFAULT 0",
      status: "TEXT",
      tokens: "TEXT",
      meta: "TEXT",
      // Schema v4 analytics columns (additive)
      requestId: "TEXT",
      apiKeyId: "TEXT",
      apiKeyMasked: "TEXT",
      comboName: "TEXT",
      strategy: "TEXT",
      attemptCount: "INTEGER DEFAULT 1",
      failoverFrom: "TEXT",
      statusCode: "INTEGER",
      errorType: "TEXT",
      ttftMs: "INTEGER",
      latencyMs: "INTEGER",
      stream: "INTEGER DEFAULT 0",
      cachedTokens: "INTEGER DEFAULT 0",
      cacheWriteTokens: "INTEGER DEFAULT 0",
      reasoningTokens: "INTEGER DEFAULT 0",
      rtkSavedTokens: "INTEGER DEFAULT 0",
      cacheSavedUsd: "REAL DEFAULT 0",
      pricingSnapshot: "TEXT",
      // Schema v5 exit tracking (additive)
      exitIp: "TEXT",
      exitVia: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_uh_ts ON usageHistory(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_provider ON usageHistory(provider)",
      "CREATE INDEX IF NOT EXISTS idx_uh_model ON usageHistory(model)",
      "CREATE INDEX IF NOT EXISTS idx_uh_conn ON usageHistory(connectionId)",
      "CREATE INDEX IF NOT EXISTS idx_uh_ts_provider ON usageHistory(timestamp DESC, provider)",
      "CREATE INDEX IF NOT EXISTS idx_uh_combo ON usageHistory(comboName, timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_status ON usageHistory(statusCode, timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_apikey_id ON usageHistory(apiKeyId, timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_exit_ip ON usageHistory(exitIp)",
    ],
  },
  usageRollupHourly: {
    columns: {
      bucketStart: "TEXT NOT NULL",
      provider: "TEXT NOT NULL",
      model: "TEXT NOT NULL",
      connectionId: "TEXT NOT NULL DEFAULT ''",
      apiKeyId: "TEXT NOT NULL DEFAULT 'local'",
      comboName: "TEXT NOT NULL DEFAULT ''",
      endpoint: "TEXT NOT NULL DEFAULT 'Unknown'",
      requests: "INTEGER NOT NULL DEFAULT 0",
      errorCount: "INTEGER NOT NULL DEFAULT 0",
      rateLimit429Count: "INTEGER NOT NULL DEFAULT 0",
      failoverCount: "INTEGER NOT NULL DEFAULT 0",
      emptyStreamCount: "INTEGER NOT NULL DEFAULT 0",
      promptTokens: "INTEGER NOT NULL DEFAULT 0",
      completionTokens: "INTEGER NOT NULL DEFAULT 0",
      cachedTokens: "INTEGER NOT NULL DEFAULT 0",
      reasoningTokens: "INTEGER NOT NULL DEFAULT 0",
      rtkSavedTokens: "INTEGER NOT NULL DEFAULT 0",
      costUsd: "REAL NOT NULL DEFAULT 0",
      cacheSavedUsd: "REAL NOT NULL DEFAULT 0",
      ttftSumMs: "INTEGER NOT NULL DEFAULT 0",
      ttftCount: "INTEGER NOT NULL DEFAULT 0",
      latencySumMs: "INTEGER NOT NULL DEFAULT 0",
      latencyCount: "INTEGER NOT NULL DEFAULT 0",
      latencyBuckets: "TEXT",
    },
    primaryKey: "PRIMARY KEY (bucketStart, provider, model, connectionId, apiKeyId, comboName, endpoint)",
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_urh_bucket ON usageRollupHourly(bucketStart DESC)",
      "CREATE INDEX IF NOT EXISTS idx_urh_provider ON usageRollupHourly(provider, bucketStart DESC)",
    ],
  },
  connectionModelLocks: {
    columns: {
      connectionId: "TEXT NOT NULL",
      model: "TEXT NOT NULL",
      lockedUntil: "TEXT NOT NULL",
      statusCode: "INTEGER",
      errorType: "TEXT",
      reason: "TEXT",
      updatedAt: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (connectionId, model)",
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_cml_until ON connectionModelLocks(lockedUntil)",
    ],
  },
  providerHealthChecks: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      connectionId: "TEXT NOT NULL",
      provider: "TEXT NOT NULL",
      model: "TEXT",
      valid: "INTEGER NOT NULL",
      statusCode: "INTEGER",
      latencyMs: "INTEGER",
      errorType: "TEXT",
      errorMessage: "TEXT",
      checkedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_phc_conn_ts ON providerHealthChecks(connectionId, checkedAt DESC)",
    ],
  },
  budgets: {
    columns: {
      id: "TEXT PRIMARY KEY",
      scopeType: "TEXT NOT NULL",
      scopeId: "TEXT NOT NULL",
      period: "TEXT NOT NULL",
      limitUsd: "REAL NOT NULL",
      warnPct: "INTEGER NOT NULL DEFAULT 80",
      action: "TEXT NOT NULL DEFAULT 'warn'",
      enabled: "INTEGER NOT NULL DEFAULT 1",
      updatedAt: "TEXT NOT NULL",
    },
  },
  usageDaily: {
    columns: {
      dateKey: "TEXT PRIMARY KEY",
      data: "TEXT NOT NULL",
    },
  },
  rateLimits: {
    columns: {
      keyId: "TEXT NOT NULL",
      modelId: "TEXT NOT NULL",
      providerId: "TEXT NOT NULL",
      rpdCount: "INTEGER NOT NULL DEFAULT 0",
      rpdResetAt: "INTEGER NOT NULL DEFAULT 0",
      rpmCount: "INTEGER NOT NULL DEFAULT 0",
      rpmResetAt: "INTEGER NOT NULL DEFAULT 0",
      tpmCount: "INTEGER NOT NULL DEFAULT 0",
      tpmResetAt: "INTEGER NOT NULL DEFAULT 0",
      rateLimitedUntil: "INTEGER NOT NULL DEFAULT 0",
      manualBlockUntil: "INTEGER NOT NULL DEFAULT 0",
      count429: "INTEGER NOT NULL DEFAULT 0",
      count404: "INTEGER NOT NULL DEFAULT 0",
      quotaStrikes: "INTEGER NOT NULL DEFAULT 0",
      cooldownKind: "TEXT",
      discoveredRpd: "INTEGER",
      discoveredRpm: "INTEGER",
      discoveredTpm: "INTEGER",
      quotaProject: "TEXT",
      quotaMessage: "TEXT",
      quotaAt: "INTEGER NOT NULL DEFAULT 0",
      lastRetryAfterSec: "INTEGER NOT NULL DEFAULT 0",
      updatedAt: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (keyId, modelId, providerId)",
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rl_provider ON rateLimits(providerId)",
      "CREATE INDEX IF NOT EXISTS idx_rl_key ON rateLimits(keyId)",
      "CREATE INDEX IF NOT EXISTS idx_rl_reset ON rateLimits(rpdResetAt, rpmResetAt, tpmResetAt)",
    ],
  },
  requestDetails: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      status: "TEXT",
      data: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rd_ts ON requestDetails(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_rd_provider ON requestDetails(provider)",
      "CREATE INDEX IF NOT EXISTS idx_rd_model ON requestDetails(model)",
      "CREATE INDEX IF NOT EXISTS idx_rd_conn ON requestDetails(connectionId)",
    ],
  },
};

export function buildCreateTableSql(name, def) {
  const cols = Object.entries(def.columns).map(([k, v]) => `${k} ${v}`);
  if (def.primaryKey) cols.push(def.primaryKey);
  return `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(", ")})`;
}
