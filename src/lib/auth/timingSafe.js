import crypto from "node:crypto";

// Constant-time string comparison. Hash both sides first so different lengths
// neither throw nor leak length through timing, then compare fixed-size digests.
export function timingSafeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}
