// Request pacing for providers with aggressive per-minute quotas.
// The default policy is per-key with adaptive backoff. Gemini uses one
// provider-wide queue and a fixed post-429 delay so key rotation cannot burst.
import { RATE_LIMIT_PACING } from "../config/modelRateLimits.js";

export class RatePacer {
  constructor(defaultMinIntervalMs = RATE_LIMIT_PACING.minIntervalMs, options = {}) {
    this.defaultMinIntervalMs = defaultMinIntervalMs;
    this.maxMinIntervalMs = options.maxMinIntervalMs ?? RATE_LIMIT_PACING.maxIntervalMs;
    this.rateLimitDelayMs = options.rateLimitDelayMs ?? 0;
    this.queues = new Map();
    this.lastRunTimes = new Map();
    this.penalties = new Map();
    this.retryNotBefore = new Map();
  }

  intervalFor(key) {
    return Math.max(this.defaultMinIntervalMs, this.penalties.get(key) || 0);
  }

  async acquire(key, minIntervalMs = this.intervalFor(key)) {
    if (!key) return;
    const previous = this.queues.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      const now = Date.now();
      const intervalWait = minIntervalMs - (now - (this.lastRunTimes.get(key) || 0));
      const retryWait = (this.retryNotBefore.get(key) || 0) - now;
      const wait = Math.max(intervalWait, retryWait);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastRunTimes.set(key, Date.now());
      if ((this.retryNotBefore.get(key) || 0) <= Date.now()) this.retryNotBefore.delete(key);
    });
    this.queues.set(key, task);
    try { await task; } finally { if (this.queues.get(key) === task) this.queues.delete(key); }
  }

  // A 429 normally widens a key's adaptive gap. With a fixed retry delay,
  // hold the whole queue instead, while still honoring a longer upstream hint.
  noteRateLimit(key, retryAfterMs = 0) {
    if (!key) return;
    const hinted = Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0;
    if (this.rateLimitDelayMs > 0) {
      const delay = Math.max(this.rateLimitDelayMs, hinted);
      const notBefore = Date.now() + delay;
      this.retryNotBefore.set(key, Math.max(this.retryNotBefore.get(key) || 0, notBefore));
      return;
    }
    const current = this.penalties.get(key) || this.defaultMinIntervalMs;
    const doubled = current * 2;
    const adaptiveHint = hinted > 0 ? Math.max(this.defaultMinIntervalMs, hinted) : 0;
    this.penalties.set(key, Math.min(Math.max(doubled, adaptiveHint), this.maxMinIntervalMs));
  }

  // Success relaxes the penalty gradually; a settled key falls back to 1 req/s.
  noteSuccess(key) {
    if (!key) return;
    const current = this.penalties.get(key) || 0;
    if (!current) return;
    const next = current / 2;
    if (next <= this.defaultMinIntervalMs) this.penalties.delete(key);
    else this.penalties.set(key, next);
  }

  reset(key) {
    if (key) {
      this.penalties.delete(key);
      this.retryNotBefore.delete(key);
      this.lastRunTimes.delete(key);
      return;
    }
    this.penalties.clear();
    this.retryNotBefore.clear();
    this.lastRunTimes.clear();
  }
}
const root = globalThis;
export const geminiRatePacer = root.__hydrarouterGeminiProviderRatePacer ||= new RatePacer(
  RATE_LIMIT_PACING.geminiMinIntervalMs,
  { rateLimitDelayMs: RATE_LIMIT_PACING.geminiRateLimitDelayMs }
);
export const nvidiaRatePacer = root.__hydrarouterNvidiaRatePacer ||= new RatePacer(RATE_LIMIT_PACING.minIntervalMs);
export const errorAnalysisRatePacer = root.__hydrarouterErrorRatePacer ||= new RatePacer(RATE_LIMIT_PACING.minIntervalMs);

// Every handler path (chat, embeddings, image, TTS, STT, search) funnels
// through these pacers. Gemini deliberately ignores connectionId in pacerKey:
// all models and API keys share one 10 RPM provider-wide dispatch queue.
const PACED_PROVIDERS = new Set(["gemini", "nvidia"]);

export function pacerForProvider(provider) {
  if (provider === "gemini") return geminiRatePacer;
  if (provider === "nvidia") return nvidiaRatePacer;
  return null;
}

export function pacerKey(provider, connectionId) {
  if (provider === "gemini") return "gemini:provider";
  return `${provider}:${connectionId || ""}`;
}

export async function paceProviderRequest(provider, connectionId) {
  const pacer = pacerForProvider(provider);
  if (!pacer || !connectionId) return;
  await pacer.acquire(pacerKey(provider, connectionId));
}

export function notePacerRateLimit(provider, connectionId, retryAfterMs = 0) {
  const pacer = pacerForProvider(provider);
  if (!pacer || !connectionId) return;
  pacer.noteRateLimit(pacerKey(provider, connectionId), retryAfterMs);
}

export function notePacerSuccess(provider, connectionId) {
  const pacer = pacerForProvider(provider);
  if (!pacer || !connectionId) return;
  pacer.noteSuccess(pacerKey(provider, connectionId));
}

export function isPacedProvider(provider) {
  return PACED_PROVIDERS.has(provider);
}
