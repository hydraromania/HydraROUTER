// Compact logarithmic latency histogram (16 upper bounds in ms) for O(1)
// approximate p50/p95/p99 aggregation across arbitrary time ranges.
export const LATENCY_BOUNDS_MS = [
  50, 100, 200, 350, 500, 750, 1000, 1500, 2000, 3000, 4000, 6000, 8000, 15000, 30000, 60000,
];

const BUCKET_COUNT = LATENCY_BOUNDS_MS.length + 1;

export function emptyHistogram() {
  return new Array(BUCKET_COUNT).fill(0);
}

export function bucketIndex(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return -1;
  for (let i = 0; i < LATENCY_BOUNDS_MS.length; i++) {
    if (value <= LATENCY_BOUNDS_MS[i]) return i;
  }
  return LATENCY_BOUNDS_MS.length;
}

export function recordLatency(buckets, ms) {
  const next = Array.isArray(buckets) && buckets.length === BUCKET_COUNT ? buckets : emptyHistogram();
  const idx = bucketIndex(ms);
  if (idx >= 0) next[idx] += 1;
  return next;
}

export function mergeHistograms(target, source) {
  const next = Array.isArray(target) && target.length === BUCKET_COUNT ? target : emptyHistogram();
  if (!Array.isArray(source)) return next;
  const len = Math.min(BUCKET_COUNT, source.length);
  for (let i = 0; i < len; i++) {
    next[i] += Number(source[i]) || 0;
  }
  return next;
}

export function percentileFromHistogram(buckets, percentile) {
  if (!Array.isArray(buckets) || buckets.length === 0) return null;
  const total = buckets.reduce((sum, n) => sum + (Number(n) || 0), 0);
  if (total <= 0) return null;
  const targetRank = Math.max(1, Math.ceil((percentile / 100) * total));
  let cumulative = 0;
  for (let i = 0; i < buckets.length; i++) {
    cumulative += Number(buckets[i]) || 0;
    if (cumulative >= targetRank) {
      return i < LATENCY_BOUNDS_MS.length ? LATENCY_BOUNDS_MS[i] : LATENCY_BOUNDS_MS[LATENCY_BOUNDS_MS.length - 1];
    }
  }
  return LATENCY_BOUNDS_MS[LATENCY_BOUNDS_MS.length - 1];
}
