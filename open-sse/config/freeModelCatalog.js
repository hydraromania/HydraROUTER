// Free-model evidence shipped with HydraROUTER.
//
// The generic id conventions (a standalone `free` segment such as `:free`,
// `-free`, or `cline-free/`) cover most free catalogues. This file records the
// small set of providers whose free models do not carry such a marker.

export const FREE_MODEL_NAMESPACES = Object.freeze([
  "cline-free/",
]);

// Provider id -> model ids known to be zero-cost. Keep provider ids (not UI
// aliases) here so callers can resolve an alias once and then use this table.
export const FREE_MODEL_CATALOG = Object.freeze({
  "opencode": Object.freeze([
    "big-pickle",
  ]),
  "opencode-zen": Object.freeze([
    "big-pickle",
  ]),
  "api-airforce": Object.freeze([
    "gpt-oss-120b",
    "gpt-oss-20b",
    "kimi-k2.7-code",
  ]),
  "perplexity-web": Object.freeze([
    "pplx-auto",
  ]),
  "veoaifree-web": Object.freeze([
    "veo",
    "seedance",
    "nano-banana",
  ]),
});

// Payload fields that carry an explicit free/paid flag. Providers spell the
// flag differently (`isFree`, `is_free`, `free`), so every reader uses this
// shared list instead of maintaining its own copy.
export const FREE_MODEL_EVIDENCE_FIELDS = Object.freeze([
  "isFree",
  "is_free",
  "free",
]);

// Payload field that carries a tier label such as "free" or "paid".
export const FREE_MODEL_TIER_FIELD = "tier";

// A standalone `free` segment covers OpenRouter's `:free`, OpenCode's
// `-free`, Cline's `cline-free/`, and variants such as `...-free-thinking`.
export const FREE_MODEL_ID_SEGMENT_PATTERN = "(?:^|[-_/:])free(?:$|[-_/:])";

// Field names whose numeric value is a monetary rate. Names are matched
// after lower-casing and removing separators (input_cost_per_token and
// inputCostPerToken normalize to the same key). Non-price fields such as
// context limits, token counts, and discount ratios are deliberately absent:
// a positive number beside a price must not turn a zero-cost model paid.
export const FREE_MODEL_PRICE_FIELDS = Object.freeze([
  // Flat per-token / per-million rate names.
  "prompt",
  "completion",
  "input",
  "output",
  "request",
  "image",
  "audio",
  "video",
  "text",
  "embedding",
  "search",
  "websearch",
  "internalreasoning",
  "inputcacheread",
  "inputcachewrite",
  "cached",
  "cacheread",
  "cachecreation",
  "cachewrite",
  "reasoning",
  // Generic monetary names.
  "price",
  "cost",
  "rate",
  // Unit-qualified names.
  "perrequest",
  "percall",
  "pertoken",
  "permilliontokens",
  "perthousandtokens",
  "perimage",
  "peraudio",
  "pervideo",
  // LiteLLM-style cost-per-token names.
  "inputcostpertoken",
  "outputcostpertoken",
  "promptcost",
  "completioncost",
  "inputprice",
  "outputprice",
  "promptprice",
  "completionprice",
  "cachedcost",
  "cachecreationcost",
  "reasoningcost",
  "costperrequest",
  "costpercall",
  "costpertoken",
  "costpermilliontokens",
  "priceperrequest",
  "pricepercall",
  "pricepertoken",
  "pricepermilliontokens",
]);
