import REGISTRY from "../providers/registry/index.js";
import { FETCH_CONNECT_TIMEOUT_MS } from "./runtimeConfig.js";

export const DEFAULT_MODEL_LIMITS = { rpm: Infinity, tpm: Infinity, rpd: Infinity, rpdResetHour: 0, timeoutMs: FETCH_CONNECT_TIMEOUT_MS };
export const DEFAULT_RESET_TZ = "Europe/Bucharest";
// Daily quota rollover: the Google/Gemini family resets at 11:00 local time,
// every other provider at 00:00.
export const GOOGLE_FAMILY_RPD_RESET_HOUR = 11;
export const DEFAULT_RPD_RESET_HOUR = 0;
const GOOGLE_FAMILY_PROVIDERS = new Set(["gemini", "gemini-cli", "gemini-web", "antigravity", "nanobanana", "vertex", "vertex-partner", "google-pse", "google-tts"]);

// Request pacing + stale-lock auto-repair tunables shared by the SSE handler,
// the Gemini native route and the dashboard.
export const RATE_LIMIT_PACING = {
  minIntervalMs: 1000,
  maxIntervalMs: 8000,
  // Gemini shares one provider-wide FIFO queue across every connection/key.
  // A 6s start interval permits at most 10 requests in any rolling minute.
  geminiMinIntervalMs: 60 * 1000 / 10,
  // A 429 must delay the next key instead of failing over immediately.
  geminiRateLimitDelayMs: 5 * 1000,
  repairIntervalMs: 60 * 1000,
};

export function isGoogleFamilyProvider(providerId) { return GOOGLE_FAMILY_PROVIDERS.has(providerId); }
const KEY = "__hydrarouter_modelLimitOverrides__";
const LIMIT_OVERRIDES = globalThis[KEY] ??= new Map();

export function setModelLimitOverrides(overrides) {
  LIMIT_OVERRIDES.clear();
  for (const [key, value] of Object.entries(overrides || {})) if (value && typeof value === "object") LIMIT_OVERRIDES.set(key, { ...value });
}
export function getModelLimitOverrides() { return Object.fromEntries(LIMIT_OVERRIDES.entries()); }
function overrideFor(provider, model) { return { ...(LIMIT_OVERRIDES.get(`${provider}/*`) || {}), ...(LIMIT_OVERRIDES.get(`${provider}/${model}`) || {}) }; }
const REGISTRY_BY_ID = Object.fromEntries((REGISTRY || []).filter((x) => x?.id).map((x) => [x.id, x]));
function pickNum(...values) { for (const value of values) { if (value !== undefined && value !== null && value !== "") { const n = Number(value); if (Number.isFinite(n)) return n; } } return Infinity; }

export function getModelRateLimits(providerId, modelId) {
  const def = REGISTRY_BY_ID[providerId];
  const provider = def?.rateLimits || {};
  const model = (def?.models || []).find((m) => (typeof m === "string" ? m : m?.id) === modelId);
  const md = typeof model === "string" ? {} : (model || {});
  const override = overrideFor(providerId, modelId);
  const timeout = override.timeout ?? md.timeout ?? provider.timeout;
  const providerResetHour = provider.rpdResetHour ?? (GOOGLE_FAMILY_PROVIDERS.has(providerId) ? GOOGLE_FAMILY_RPD_RESET_HOUR : DEFAULT_RPD_RESET_HOUR);
  return {
    rpm: pickNum(override.rpm, md.rpm, provider.rpm),
    tpm: pickNum(override.tpm, md.tpm, provider.tpm),
    rpd: pickNum(override.rpd, md.rpd, provider.rpd),
    rpdResetHour: Number(override.rpdResetHour ?? md.rpdResetHour ?? providerResetHour) || 0,
    resetTz: override.resetTz || md.resetTz || provider.resetTz || DEFAULT_RESET_TZ,
    timeoutMs: override.timeoutMs ?? (timeout != null && timeout !== "" ? Number(timeout) * 1000 : (md.timeoutMs || FETCH_CONNECT_TIMEOUT_MS)),
  };
}
export function hasRateLimitConfig(providerId) {
  const def = REGISTRY_BY_ID[providerId];
  return !!def && ((def.rateLimits && Object.keys(def.rateLimits).length > 0) || (def.models || []).some((m) => typeof m !== "string" && [m.rpm,m.tpm,m.rpd,m.rpdResetHour].some((x) => x != null)));
}
export function getConfiguredModelsForProvider(providerId) {
  const def = REGISTRY_BY_ID[providerId];
  if (!def) return [];
  const explicit = (def.models || []).filter((m) => typeof m !== "string" && [m.rpm,m.tpm,m.rpd].some((x) => x != null));
  if (explicit.length) return explicit.map((m) => m.id);
  return def.rateLimits ? (def.models || []).map((m) => typeof m === "string" ? m : m.id).filter(Boolean) : [];
}
function tzOffsetMs(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hour12:false, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type,x.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second) - Math.floor(ms / 1000) * 1000;
}
export function getRpdResetTime(hour = 0, timeZone = DEFAULT_RESET_TZ) {
  const now = Date.now();
  const offset = tzOffsetMs(now, timeZone);
  const local = new Date(now + offset); local.setUTCHours(0,0,0,0);
  let reset = local.getTime() - offset + Number(hour) * 3600000;
  if (reset <= now) reset += 86400000;
  return new Date(reset);
}
