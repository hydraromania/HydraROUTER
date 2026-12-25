import { NextResponse } from "next/server";
import { getProviderConnections, getSettings, updateSettings, getRateLimitsForProvider, getDisabledModels, getCustomModels, getModelAliases, getProxyPools } from "@/lib/db/index.js";
import { getProviderAlias, FREE_PROVIDERS } from "@/shared/constants/providers";
import { getModelRateLimits, getConfiguredModelsForProvider, getRpdResetTime, hasRateLimitConfig, setModelLimitOverrides } from "open-sse/config/modelRateLimits.js";
import { getModelsByProviderId } from "open-sse/config/providerModels.js";
import { rateLimitTracker } from "open-sse/services/rateLimitTracker.js";
import { clearConnectionModelLock, clearModelLocksForConnection } from "open-sse/services/connectionLocks.js";
import { repairRateLimitState } from "open-sse/services/rateLimitRepair.js";
import { geminiRatePacer, nvidiaRatePacer, pacerKey } from "open-sse/utils/ratePacer.js";

export const dynamic = "force-dynamic";

// Rate-limit rows should mirror the models the provider actually exposes:
// configured models plus custom/aliased ones, minus models the user disabled.
// Persisted usage for models that no longer exist must not keep the list growing.
function visibleModelIds(provider, hasConfig, overrideModels, persistedModels, disabledByAlias, customModels, modelAliases) {
  const alias = getProviderAlias(provider);
  const disabled = new Set([...(disabledByAlias[alias] || []), ...(disabledByAlias[provider] || [])]);
  const isLlm = (m) => { const k = m?.kind || m?.type; return !k || k === "llm"; };
  const registryEntries = getModelsByProviderId(provider) || [];
  const registryModels = registryEntries.filter(isLlm).map((m) => m.id).filter(Boolean);
  // ponytail: matches the Models tab (LLM only); pass ?kind=... when non-LLM rate limits need their own view.
  const nonLlmOnly = new Set(registryEntries.filter((m) => m?.id && !isLlm(m)).map((m) => m.id));
  for (const id of registryModels) nonLlmOnly.delete(id);
  const configured = getConfiguredModelsForProvider(provider).filter((id) => !nonLlmOnly.has(id));
  const available = new Set([...configured, ...registryModels]);
  for (const model of customModels || []) {
    if (!model?.id || !isLlm(model)) continue;
    if (model.providerAlias === alias || model.providerAlias === provider) available.add(model.id);
  }
  for (const target of Object.values(modelAliases || {})) {
    if (typeof target !== "string") continue;
    const prefix = target.startsWith(`${alias}/`) ? `${alias}/` : target.startsWith(`${provider}/`) ? `${provider}/` : null;
    if (!prefix) continue;
    const id = target.slice(prefix.length);
    if (!nonLlmOnly.has(id)) available.add(id);
  }
  const all = new Set([...available, ...overrideModels, ...persistedModels]);
  return [...all]
    .filter((modelId) => !disabled.has(modelId))
    .filter((modelId) => !hasConfig || available.has(modelId));
}

// Mirror auth.js virtual connections for noAuth providers so Rate Limits never
// shows "Public (Direct)" when requests actually exit through proxy pools.
async function resolveRateLimitConnections(provider, settings = null) {
  const connections = await getProviderConnections({ provider });
  if (connections.length || !FREE_PROVIDERS[provider]?.noAuth) return connections;

  const resolvedSettings = settings || await getSettings();
  const override = (resolvedSettings?.providerStrategies || {})[provider] || {};
  const strategy = override.rotateStrategy || "none";
  const allPools = await getProxyPools({ isActive: true });
  const activePools = allPools.filter((p) => String(p.proxyUrl || "").trim());
  const toVirtual = (pools) => pools.map((p) => ({ id: `proxy:${p.id}`, name: p.name || p.id, isActive: true }));

  if (strategy !== "none" && activePools.length > 0) return toVirtual(activePools);
  const selected = override.proxyPoolId ? activePools.find((p) => p.id === override.proxyPoolId) : null;
  if (selected) return toVirtual([selected]);
  if (provider === "opencode" && activePools.length > 0) return toVirtual(activePools);
  return [{ id: "noauth", name: "Public (Direct)", isActive: true }];
}

export async function GET(request) {
  try {
    const provider = new URL(request.url).searchParams.get("provider");
    if (!provider) return NextResponse.json({ error: "Provider is required" }, { status: 400 });
    const settings = await getSettings();
    const overrides = settings.rateLimitOverrides || {};
    setModelLimitOverrides(overrides);
    const repair = await repairRateLimitState(provider);
    const hasConfig = hasRateLimitConfig(provider);
    const connections = await resolveRateLimitConnections(provider, settings);

    const persisted = await getRateLimitsForProvider(provider);
    const [disabledByAlias, customModels, modelAliases] = await Promise.all([getDisabledModels(), getCustomModels(), getModelAliases()]);
    const overrideModels = Object.keys(overrides).filter((k) => k.startsWith(`${provider}/`) && !k.endsWith("/*")).map((k) => k.slice(provider.length + 1));
    const models = visibleModelIds(provider, hasConfig, overrideModels, persisted.map((r) => r.modelId), disabledByAlias, customModels, modelAliases);
    const pacer = provider === "gemini" ? geminiRatePacer : provider === "nvidia" ? nvidiaRatePacer : null;
    const rows = [];
    for (const modelId of models) {
      const limits = getModelRateLimits(provider, modelId);
      const usage = new Map((await rateLimitTracker.getAllKeysUsage(modelId, provider)).map((x) => [x.keyId, x]));
      for (const connection of connections) {
        const current = usage.get(connection.id);
        rows.push({ keyId: connection.id, connectionName: connection.name || connection.id, isActive: connection.isActive, modelId, limits: { rpm: limits.rpm, tpm: limits.tpm, rpd: limits.rpd, rpdResetHour: limits.rpdResetHour, resetTz: limits.resetTz, timeoutSeconds: Number.isFinite(limits.timeoutMs) ? limits.timeoutMs / 1000 : Infinity }, nextRpdReset: getRpdResetTime(limits.rpdResetHour, limits.resetTz).toISOString(), rpm: current?.rpm || { used: 0, limit: limits.rpm }, tpm: current?.tpm || { used: 0, limit: limits.tpm }, rpd: current?.rpd || { used: 0, limit: limits.rpd }, rateLimitedUntil: current?.rateLimitedUntil || 0, manualBlockUntil: current?.manualBlockUntil || 0, count429: current?.count429 || 0, quotaStrikes: current?.quotaStrikes || 0, cooldownKind: current?.cooldownKind || null, quotaMessage: current?.quotaMessage || null, quotaProject: current?.quotaProject || null, quotaAt: current?.quotaAt || 0, lastRetryAfterSec: current?.lastRetryAfterSec || 0, modelLockUntil: connection[`modelLock_${modelId}`] || connection.modelLock___all || null, lastCheck: current?.updatedAt || null, paceIntervalMs: pacer ? pacer.intervalFor(pacerKey(provider, connection.id)) : null });
      }
    }
    const providerRpdResetHour = models.length ? getModelRateLimits(provider, models[0]).rpdResetHour : (getModelRateLimits(provider, "").rpdResetHour);
    return NextResponse.json({ provider, hasConfig, rows, autoRepair: repair, providerDefaults: { rpdResetHour: providerRpdResetHour } });
  } catch (error) { return NextResponse.json({ error: error.message }, { status: 500 }); }
}

// Models that currently have an active block/cooldown or a connection model
// lock. Used by the provider-wide bulk unblock so it does not touch idle rows.
async function modelsWithState(provider, connections) {
  const now = Date.now();
  const persisted = await getRateLimitsForProvider(provider);
  return [...new Set([
    ...persisted
      .filter((row) => row.manualBlockUntil > now || row.rateLimitedUntil > now)
      .map((row) => row.modelId),
    ...connections.flatMap((connection) => Object.keys(connection)
      .filter((key) => key.startsWith("modelLock_") && connection[key])
      .map((key) => key.slice("modelLock_".length))),
  ])].filter((modelId) => modelId && modelId !== "__all");
}

export async function POST(request) {
  try {
    const { provider, model, keyId, action, value, counter, limits } = await request.json();
    if (!provider || !action) return NextResponse.json({ error: "Provider and action are required" }, { status: 400 });
    if (action === "setLimits") {
      const settings = await getSettings(); const overrides = { ...(settings.rateLimitOverrides || {}) }; const key = `${provider}/${model}`;
      overrides[key] = Object.fromEntries(Object.entries(limits || {}).filter(([, v]) => v !== "" && v != null).map(([k, v]) => [k, k === "resetTz" ? String(v) : Number(v)]));
      const discarded = Object.values(overrides[key]).length === 0;
      if (discarded) delete overrides[key];
      await updateSettings({ rateLimitOverrides: overrides }); setModelLimitOverrides(overrides); return NextResponse.json({ success: true });
    }
    if (action === "autoRepair") {
      const result = await repairRateLimitState(provider, { force: true });
      return NextResponse.json({ success: true, ...result });
    }
    if (action === "unblockAll") {
      const connections = await resolveRateLimitConnections(provider);
      // Virtual proxy-IP keys (e.g. OpenCode) live in rateLimits, not providerConnections.
      const models = model ? [model] : await modelsWithState(provider, connections);
      await Promise.all([
        ...connections.flatMap((connection) => models.map(async (modelId) => {
          await rateLimitTracker.clearManualBlock(connection.id, modelId, provider);
          await rateLimitTracker.clearCooldown(connection.id, modelId, provider);
        })),
        ...connections
          .filter((connection) => connection.id !== "noauth" && !String(connection.id).startsWith("proxy:"))
          .map((connection) => clearModelLocksForConnection(connection, model || null)),
      ]);
      return NextResponse.json({ success: true, models: models.length, connections: connections.length });
    }
    if (!model) return NextResponse.json({ error: "Model is required" }, { status: 400 });
    if (action === "blockManualAll") {
      const connections = await resolveRateLimitConnections(provider);
      await Promise.all(connections.map((c) => rateLimitTracker.recordManualBlock(c.id, model, provider)));
    }
    else if (action === "unblockManualAll") {
      const connections = await resolveRateLimitConnections(provider);
      await Promise.all(connections.map((c) => rateLimitTracker.clearManualBlock(c.id, model, provider)));
    }
    else if (!keyId) return NextResponse.json({ error: "KeyId is required" }, { status: 400 });
    else if (action === "setCounter") await ({ rpm: rateLimitTracker.setRpmCount, tpm: rateLimitTracker.setTpmCount, rpd: rateLimitTracker.setRpdCount }[counter] || rateLimitTracker.setRpdCount).call(rateLimitTracker, keyId, model, provider, Number(value));
    else if (action === "unblock429") {
      await rateLimitTracker.clearCooldown(keyId, model, provider);
      await clearConnectionModelLock(provider, keyId, model);
    }
    else if (action === "unblockManual") await rateLimitTracker.clearManualBlock(keyId, model, provider);
    else if (action === "reset") {
      await rateLimitTracker.resetLimits(keyId, model, provider);
      await clearConnectionModelLock(provider, keyId, model);
    }
    else if (action === "blockManual") await rateLimitTracker.recordManualBlock(keyId, model, provider);
    else return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    return NextResponse.json({ success: true });
  } catch (error) { return NextResponse.json({ error: error.message }, { status: 500 }); }
}
