// Unified Circuit Breaker (CLOSED -> OPEN -> HALF_OPEN) per connection/provider.
const STATES = { CLOSED: "CLOSED", OPEN: "OPEN", HALF_OPEN: "HALF_OPEN" };

const DEFAULT_CONFIG = {
  failureThreshold: 5,
  windowMs: 60_000,
  openDurationMs: 30_000,
  maxOpenDurationMs: 300_000,
  halfOpenMaxProbes: 1,
};

function getRegistry() {
  if (!globalThis.__hydraCircuitBreaker) {
    globalThis.__hydraCircuitBreaker = new Map();
  }
  return globalThis.__hydraCircuitBreaker;
}

function jitter(baseMs) {
  return Math.round(baseMs * (0.9 + Math.random() * 0.2));
}

function getEntry(key) {
  const reg = getRegistry();
  let entry = reg.get(key);
  if (!entry) {
    entry = {
      state: STATES.CLOSED,
      failures: [],
      openCount: 0,
      openedAt: 0,
      openUntil: 0,
      halfOpenInFlight: 0,
    };
    reg.set(key, entry);
  }
  return entry;
}

export function getCircuitState(key, now = Date.now()) {
  const entry = getRegistry().get(key);
  if (!entry) return STATES.CLOSED;
  if (entry.state === STATES.OPEN && now >= entry.openUntil) {
    entry.state = STATES.HALF_OPEN;
    entry.halfOpenInFlight = 0;
  }
  return entry.state;
}

export function canExecute(key, config = {}, now = Date.now()) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const entry = getEntry(key);
  if (entry.state === STATES.CLOSED) return true;
  if (entry.state === STATES.OPEN) {
    if (now >= entry.openUntil) {
      entry.state = STATES.HALF_OPEN;
      entry.halfOpenInFlight = 1;
      return true;
    }
    return false;
  }
  // HALF_OPEN: allow limited probe traffic
  if (entry.halfOpenInFlight < cfg.halfOpenMaxProbes) {
    entry.halfOpenInFlight += 1;
    return true;
  }
  return false;
}

export function recordCircuitSuccess(key) {
  const entry = getRegistry().get(key);
  if (!entry) return;
  entry.state = STATES.CLOSED;
  entry.failures = [];
  entry.openCount = 0;
  entry.openedAt = 0;
  entry.openUntil = 0;
  entry.halfOpenInFlight = 0;
}

export function recordCircuitFailure(key, config = {}, now = Date.now()) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const entry = getEntry(key);
  if (entry.state === STATES.HALF_OPEN) {
    entry.openCount += 1;
    const duration = Math.min(cfg.maxOpenDurationMs, cfg.openDurationMs * (2 ** Math.min(entry.openCount - 1, 5)));
    entry.state = STATES.OPEN;
    entry.openedAt = now;
    entry.openUntil = now + jitter(duration);
    entry.halfOpenInFlight = 0;
    return entry.state;
  }
  const cutoff = now - cfg.windowMs;
  entry.failures = entry.failures.filter((ts) => ts >= cutoff);
  entry.failures.push(now);
  if (entry.failures.length >= cfg.failureThreshold) {
    entry.openCount += 1;
    const duration = Math.min(cfg.maxOpenDurationMs, cfg.openDurationMs * (2 ** Math.min(entry.openCount - 1, 5)));
    entry.state = STATES.OPEN;
    entry.openedAt = now;
    entry.openUntil = now + jitter(duration);
    entry.halfOpenInFlight = 0;
  }
  return entry.state;
}

export function getCircuitSnapshot(now = Date.now()) {
  const out = {};
  for (const [key, entry] of getRegistry().entries()) {
    const state = getCircuitState(key, now);
    out[key] = {
      state,
      failureCount: entry.failures.length,
      openUntil: state === STATES.OPEN ? entry.openUntil : 0,
    };
  }
  return out;
}

export function resetCircuit(key) {
  if (key) getRegistry().delete(key);
  else getRegistry().clear();
}

export { STATES as CIRCUIT_STATES };
