// Connection model-lock helpers shared by the rate-limits API, the Gemini
// auto-repair job and the single-row unblock actions.
import { getProviderConnections, updateProviderConnection } from "@/lib/db/index.js";

export const MODEL_LOCK_PREFIX = "modelLock_";

// Clears connection model locks. With a model filter, that model's lock and the
// provider-wide "__all" lock go away (the historical single-row behavior). With
// no filter (bulk unblock), every model lock for the connection is released.
export async function clearModelLocksForConnection(connection, modelFilter = null) {
  if (!connection) return false;
  const updates = {};
  for (const key of Object.keys(connection)) {
    if (!key.startsWith(MODEL_LOCK_PREFIX) || !connection[key]) continue;
    const lockedModel = key.slice(MODEL_LOCK_PREFIX.length);
    if (modelFilter && lockedModel !== modelFilter && lockedModel !== "__all") continue;
    updates[key] = null;
  }
  if (!Object.keys(updates).length) return false;
  const now = Date.now();
  const stillLocked = Object.keys(connection).some((key) => (
    key.startsWith(MODEL_LOCK_PREFIX)
    && !(key in updates)
    && connection[key]
    && new Date(connection[key]).getTime() > now
  ));
  if (!stillLocked) {
    Object.assign(updates, { testStatus: "active", lastError: null, errorCode: null, lastErrorAt: null, backoffLevel: 0 });
  }
  await updateProviderConnection(connection.id, updates);
  return true;
}

export async function clearConnectionModelLock(provider, keyId, model) {
  if (!provider || !keyId || !model) return false;
  const connections = await getProviderConnections({ provider });
  const connection = connections.find((c) => c.id === keyId);
  return clearModelLocksForConnection(connection, model);
}

// Drops modelLocks whose expiry already passed (used by the auto-repair job).
export async function clearExpiredModelLocks(provider, now = Date.now()) {
  const connections = await getProviderConnections({ provider });
  let cleared = 0;
  for (const connection of connections) {
    const expired = Object.keys(connection).filter((key) => {
      if (!key.startsWith(MODEL_LOCK_PREFIX) || !connection[key]) return false;
      const expiry = new Date(connection[key]).getTime();
      return Number.isFinite(expiry) && expiry <= now;
    });
    if (!expired.length) continue;
    const updates = Object.fromEntries(expired.map((key) => [key, null]));
    const stillLocked = Object.keys(connection).some((key) => (
      key.startsWith(MODEL_LOCK_PREFIX)
      && !expired.includes(key)
      && connection[key]
      && new Date(connection[key]).getTime() > now
    ));
    if (!stillLocked) {
      Object.assign(updates, { testStatus: "active", lastError: null, errorCode: null, lastErrorAt: null, backoffLevel: 0 });
    }
    await updateProviderConnection(connection.id, updates);
    cleared += expired.length;
  }
  return cleared;
}
