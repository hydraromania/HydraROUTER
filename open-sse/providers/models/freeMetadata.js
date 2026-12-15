import {
  FREE_MODEL_CATALOG,
  FREE_MODEL_EVIDENCE_FIELDS,
  FREE_MODEL_ID_SEGMENT_PATTERN,
  FREE_MODEL_NAMESPACES,
  FREE_MODEL_PRICE_FIELDS,
  FREE_MODEL_TIER_FIELD,
} from "../../config/freeModelCatalog.js";

const NAMESPACE_SET = new Set(FREE_MODEL_NAMESPACES.map((value) => value.toLowerCase()));
const PROVIDER_CATALOG = new Map(
  Object.entries(FREE_MODEL_CATALOG).map(([provider, ids]) => [
    provider.toLowerCase(),
    new Set(ids.map((id) => id.toLowerCase())),
  ]),
);
const PRICE_FIELD_SET = new Set(FREE_MODEL_PRICE_FIELDS);

// A standalone `free` segment covers OpenRouter's `:free`, OpenCode's
// `-free`, Cline's `cline-free/`, and variants such as `...-free-thinking`.
const FREE_ID_SEGMENT = new RegExp(FREE_MODEL_ID_SEGMENT_PATTERN, "i");

function normalizeId(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function candidateId(candidate) {
  if (typeof candidate === "string") return candidate;
  return candidate?.id || candidate?.model || candidate?.name || "";
}

/** True when a model id itself carries an established free-model marker. */
export function isFreeModelId(model, provider = "") {
  const lower = normalizeId(model);
  if (!lower) return false;

  for (const namespace of NAMESPACE_SET) {
    if (lower.startsWith(namespace)) return true;
  }
  const providerId = normalizeId(provider);
  if (providerId && PROVIDER_CATALOG.get(providerId)?.has(lower)) return true;

  return FREE_ID_SEGMENT.test(lower);
}

function numericPrice(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function normalizePriceFieldName(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isPriceFieldName(name) {
  return PRICE_FIELD_SET.has(normalizePriceFieldName(name));
}

function hasPositivePrice(value, depth = 0, inPriceContext = false) {
  if (depth > 4) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasPositivePrice(item, depth + 1, inPriceContext));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).some(([key, item]) => hasPositivePrice(
      item,
      depth + 1,
      inPriceContext || isPriceFieldName(key),
    ));
  }
  if (!inPriceContext) return false;
  const price = numericPrice(value);
  return price !== null && price > 0;
}

function pricingVerdict(pricing) {
  if (!pricing || typeof pricing !== "object" || Array.isArray(pricing)) return null;
  if (hasPositivePrice(pricing)) return "paid";

  const prompt = numericPrice(pricing.prompt);
  const completion = numericPrice(pricing.completion);
  if (prompt !== null && completion !== null) return "free";

  const input = numericPrice(pricing.input);
  const output = numericPrice(pricing.output);
  if (input !== null && output !== null) return "free";
  return null;
}

/** True when a pricing object contains a positive monetary rate. */
export function hasPaidModelPricing(pricing) {
  return pricingVerdict(pricing) === "paid";
}

function explicitFlag(source, key) {
  if (!source || typeof source !== "object") return undefined;
  const value = source[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "free" || normalized === "gratis") return true;
    if (normalized === "paid" || normalized === "false") return false;
  }
  return undefined;
}

/**
 * Read the explicit free/paid flag carried by a provider payload.
 * Returns true (free), false (paid), or undefined when no flag is present.
 * A contradictory paid flag wins over a contradictory free flag.
 */
export function getModelFreeFlag(source) {
  if (!source || typeof source !== "object") return undefined;
  let free;
  for (const key of FREE_MODEL_EVIDENCE_FIELDS) {
    const flag = explicitFlag(source, key);
    if (flag === false) return false;
    if (flag === true) free = true;
  }
  return free;
}

function isPaidTier(source) {
  return typeof source?.[FREE_MODEL_TIER_FIELD] === "string"
    && source[FREE_MODEL_TIER_FIELD].trim().toLowerCase() === "paid";
}

function isFreeTier(source) {
  return typeof source?.[FREE_MODEL_TIER_FIELD] === "string"
    && source[FREE_MODEL_TIER_FIELD].trim().toLowerCase() === "free";
}

/** Positive paid evidence vetoes an otherwise-free-looking model. */
export function hasPaidModelEvidence(candidate, suppliedPricing = null) {
  if (!candidate || typeof candidate !== "object") return false;
  const pricing = candidate.pricing && typeof candidate.pricing === "object"
    && !Array.isArray(candidate.pricing)
    ? candidate.pricing
    : null;
  const localPricing = suppliedPricing && typeof suppliedPricing === "object"
    && !Array.isArray(suppliedPricing)
    ? suppliedPricing
    : null;

  for (const source of [candidate, pricing, localPricing]) {
    if (getModelFreeFlag(source) === false) return true;
  }
  if (isPaidTier(candidate)) return true;
  return pricingVerdict(pricing) === "paid" || pricingVerdict(localPricing) === "paid";
}

/** Affirmative free evidence carried by a provider payload. */
export function hasFreeModelEvidence(candidate) {
  if (!candidate || typeof candidate !== "object") return false;
  const pricing = candidate.pricing && typeof candidate.pricing === "object"
    && !Array.isArray(candidate.pricing)
    ? candidate.pricing
    : null;

  for (const source of [candidate, pricing]) {
    if (getModelFreeFlag(source) === true) return true;
  }
  if (isFreeTier(candidate)) return true;
  return pricingVerdict(pricing) === "free";
}

function isZeroLocalPricing(pricing) {
  if (!pricing || typeof pricing !== "object") return false;
  const input = numericPrice(pricing.input);
  const output = numericPrice(pricing.output);
  if (input === null || output === null || input !== 0 || output !== 0) return false;

  return ["cached", "reasoning", "cache_creation"]
    .every((key) => {
      const rate = numericPrice(pricing[key]);
      return rate === null || rate === 0;
    });
}

/**
 * Whether the candidate is free, using conservative paid-evidence precedence.
 *
 * `pricing` is the locally configured price for this provider/model. Only
 * provider-specific rates are passed here: canonical model pricing is a
 * cross-provider estimate and must not override an explicit provider payload
 * that marks a model as free.
 */
export function isFreeModelMetadata(provider, candidate, pricing = null) {
  if (hasPaidModelEvidence(candidate, pricing)) return false;
  if (hasFreeModelEvidence(candidate)) return true;
  if (isFreeModelId(candidateId(candidate), provider)) return true;
  return isZeroLocalPricing(pricing);
}

/**
 * Metadata attached to /v1/models entries for a free model.
 * `is_free` follows the OpenRouter-style API; `isFree` keeps the camelCase
 * spelling used by the dashboard. The pricing object exposes zero in both
 * per-token and per-million conventions.
 */
export function getFreeModelMetadata(provider, candidate, pricing = null) {
  if (!isFreeModelMetadata(provider, candidate, pricing)) return {};
  return {
    is_free: true,
    isFree: true,
    pricing: {
      prompt: "0",
      completion: "0",
      input: 0,
      output: 0,
    },
  };
}
