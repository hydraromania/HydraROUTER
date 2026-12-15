import { buildClineHeaders } from "../shared/clineAuth.js";
import { FREE_MODEL_EVIDENCE_FIELDS } from "../config/freeModelCatalog.js";
import {
  getModelFreeFlag,
  hasPaidModelPricing,
} from "../providers/models/freeMetadata.js";

const CLINEPASS_MODELS_ENDPOINT = "https://api.cline.bot/api/v1/models";
// Cline's free tier is published here, not in /api/v1/models: the catalog
// endpoint carries no `cline-free/*` ids at all. Cline's own SDK calls this
// feed unauthenticated (sdk/packages/core/src/services/llms/cline-recommended-models.ts),
// so no Authorization header is sent — adding one would only make the request
// fail on a header the endpoint ignores.
const CLINE_RECOMMENDED_MODELS_ENDPOINT = "https://api.cline.bot/api/v1/ai/cline/recommended-models";
const FETCH_TIMEOUT_MS = 5000;

function hasExplicitPaidFlag(source) {
  return getModelFreeFlag(source) === false;
}

function hasPaidTier(source) {
  return typeof source?.tier === "string"
    && source.tier.trim().toLowerCase() === "paid";
}

/**
 * Merge free-tier evidence without discarding a contradictory paid flag or a
 * positive price from either source. The free feed is authoritative for
 * membership in the free tier; pricing remains conservative.
 */
function mergeClineModelEvidence(existing, incoming) {
  // The main catalogue keeps display ownership; the feed only contributes
  // fields the catalogue does not already publish.
  const merged = { ...incoming, ...existing };
  const explicitPaid = hasExplicitPaidFlag(existing) || hasExplicitPaidFlag(incoming);
  const existingPaidPrice = hasPaidModelPricing(existing?.pricing);
  const incomingPaidPrice = hasPaidModelPricing(incoming?.pricing);

  if (existingPaidPrice && !incomingPaidPrice && existing?.pricing) {
    merged.pricing = existing.pricing;
  } else if (incomingPaidPrice && incoming?.pricing) {
    merged.pricing = incoming.pricing;
  }

  if (explicitPaid) {
    for (const key of FREE_MODEL_EVIDENCE_FIELDS) merged[key] = false;
  } else if (existingPaidPrice || incomingPaidPrice) {
    merged.isFree = false;
  } else {
    merged.isFree = true;
  }
  if (hasPaidTier(existing) && !hasPaidTier(incoming)) merged.tier = "paid";
  return merged;
}

/**
 * Build request headers for the ClinePass /models endpoint (Cline's upstream API).
 * - API keys are sent as plain Bearer tokens.
 * - OAuth access tokens must carry the WorkOS `workos:` prefix (handled by buildClineHeaders).
 */
function buildModelListHeaders(token, isApiKey) {
  if (isApiKey) {
    return {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    };
  }
  return buildClineHeaders(token, { Accept: "application/json" });
}

/**
 * Internal: fetch the raw model list from Cline's /models endpoint.
 * Returns the parsed array or null on any failure.
 */
async function fetchClineRawModels(credentials) {
  const isApiKey = Boolean(credentials?.apiKey);
  const token = isApiKey ? credentials.apiKey : credentials?.accessToken;
  if (!token) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const headers = buildModelListHeaders(token, isApiKey);

    const response = await fetch(CLINEPASS_MODELS_ENDPOINT, {
      method: "GET",
      headers,
      signal: controller.signal,
    });

    if (!response.ok) return null;

    const json = await response.json();
    const rawList = Array.isArray(json) ? json : json?.data;
    return Array.isArray(rawList) ? rawList : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch ClinePass live model catalog from Cline's /models endpoint.
 * Returns only models with the cline-pass/ prefix.
 *
 * @param {object} credentials - Connection credentials ({ accessToken, apiKey })
 * @returns {Promise<{ models: { id: string, name: string }[] } | null>}
 */
export async function resolveClinepassModels(credentials) {
  const rawList = await fetchClineRawModels(credentials);
  if (!rawList) return null;

  const models = rawList
    .filter((m) => typeof m?.id === "string" && m.id.startsWith("cline-pass/"))
    .map((m) => ({
      id: m.id,
      name: m.name || m.id,
    }));

  return models.length ? { models } : null;
}

/**
 * Fetch Cline's recommended-models feed and return only its `free[]` tier.
 * Returns null on any failure — the free tier is additive, so a dead feed must
 * never take the /api/v1/models catalog down with it.
 * @param {{accessToken?: string, apiKey?: string}} credentials
 * @returns {Promise<{id: string, name: string}[] | null>}
 */
async function fetchClineFreeTierModels() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(CLINE_RECOMMENDED_MODELS_ENDPOINT, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!response.ok) return null;

    const json = await response.json();
    const free = Array.isArray(json?.free) ? json.free : [];
    if (!free.length) return null;

    return free
      .filter((m) => typeof m?.id === "string" && m.id.trim() !== "")
      .map((m) => mergeClineModelEvidence({}, {
        ...m,
        id: m.id.trim(),
        name: m.name || m.id,
        isFree: true,
      }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch Cline live model catalog from Cline's /models endpoint.
 * Unlike resolveClinepassModels, this returns ALL models (including
 * free-tier models like z-ai/glm-5.3-flash) without the cline-pass/ prefix filter.
 *
 * @param {object} credentials - Connection credentials ({ accessToken, apiKey })
 * @returns {Promise<{ models: { id: string, name: string }[] } | null>}
 */
export async function resolveClineModels(credentials) {
  const rawList = await fetchClineRawModels(credentials);
  if (!rawList) return null;

  const models = rawList
    .filter((m) => typeof m?.id === "string" && m.id.trim() !== "")
    .map((m) => ({
      ...m,
      id: m.id.trim(),
      name: m.name || m.id,
    }));

  // Free tier: /api/v1/models lists no `cline-free/*` ids, so merge the feed's
  // free[] in. Keep the catalogue's display metadata while preserving free
  // membership and any contradictory paid evidence from either source.
  const freeTier = await fetchClineFreeTierModels();
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const m of freeTier || []) {
    const existing = byId.get(m.id);
    byId.set(m.id, existing ? mergeClineModelEvidence(existing, m) : m);
  }
  const merged = Array.from(byId.values());

  return merged.length ? { models: merged } : null;
}
