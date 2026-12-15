// Auto-repair outbound request bodies on upstream HTTP 400 parameter/thinking rejections
// and cache learned repairs per (provider, model) so future requests avoid the 400.

import { getThinkingLevels } from "../../providers/thinkingLevels.js";

const MAX_LEARNED_MODELS = 500;
const learnedRepairs = new Map();

const GEMINI_LEVEL_FALLBACK = {
  none: "low",
  off: "low",
  minimal: "low",
  xhigh: "high",
  max: "high",
  ultra: "high",
  low: "high",
  medium: "high",
};

// Pick the next level the *model* declares as supported (works for every Gemini
// family/provider — flash, pro, 2.x budget, future ids). Falls back to the static
// ladder when capabilities are unknown, and returns null when nothing is left
// (caller drops thinkingConfig entirely).
function nextGeminiLevel(provider, model, current) {
  let supported = null;
  try {
    supported = getThinkingLevels(provider, model);
  } catch {
    supported = null;
  }
  const candidates = (supported || []).filter((l) => l && l !== "none");
  if (candidates.length) {
    const idx = candidates.indexOf(current);
    // Declared-current level: climb one rung. Unknown current (catalog drift):
    // start at the lowest supported level instead of the static guess.
    if (idx >= 0) return candidates[idx + 1] ?? null;
    return candidates[0];
  }
  return GEMINI_LEVEL_FALLBACK[current] ?? null;
}

const EFFORT_FALLBACK = {
  none: "low",
  off: "low",
  minimal: "low",
  auto: "medium",
  max: "xhigh",
  ultra: "xhigh",
  xhigh: "high",
};

const DROPPABLE_FIELDS = [
  "thinking",
  "reasoning_effort",
  "reasoning",
  "output_config",
  "enable_thinking",
  "thinking_budget",
  "context_management",
  "temperature",
  "top_p",
  "top_k",
  "client_metadata",
];

function makeKey(provider, model) {
  if (!provider || !model) return null;
  const base = String(model).replace(/\([^()]+\)\s*$/, "").trim();
  return base ? `${provider}:${base}` : null;
}

function getGeminiThinkingContainers(body) {
  const out = [];
  if (body?.request?.generationConfig?.thinkingConfig) out.push(body.request.generationConfig);
  if (body?.generationConfig?.thinkingConfig) out.push(body.generationConfig);
  if (body?.thinkingConfig) out.push(body);
  return out;
}

function applyRule(body, rule) {
  if (!body || typeof body !== "object" || !rule) return false;
  let changed = false;

  switch (rule.kind) {
    case "gemini_level": {
      for (const owner of getGeminiThinkingContainers(body)) {
        const tc = owner.thinkingConfig;
        if (!tc || typeof tc.thinkingLevel !== "string") continue;
        if (rule.from && tc.thinkingLevel.toLowerCase() !== rule.from) continue;
        if (rule.to) tc.thinkingLevel = rule.to;
        else delete owner.thinkingConfig;
        changed = true;
      }
      return changed;
    }
    case "gemini_budget_nonzero": {
      for (const owner of getGeminiThinkingContainers(body)) {
        if (owner.thinkingConfig?.thinkingBudget === 0) {
          owner.thinkingConfig.thinkingBudget = 1024;
          changed = true;
        }
      }
      return changed;
    }
    case "drop_gemini_thinking": {
      for (const owner of getGeminiThinkingContainers(body)) {
        delete owner.thinkingConfig;
        changed = true;
      }
      return changed;
    }
    case "drop_gemini_include_thoughts": {
      for (const owner of getGeminiThinkingContainers(body)) {
        if (!owner.thinkingConfig) continue;
        if ("includeThoughts" in owner.thinkingConfig || "include_thoughts" in owner.thinkingConfig) {
          delete owner.thinkingConfig.includeThoughts;
          delete owner.thinkingConfig.include_thoughts;
          changed = true;
        }
      }
      return changed;
    }
    case "effort_map": {
      if (typeof body.reasoning_effort === "string" && body.reasoning_effort.toLowerCase() === rule.from) {
        if (rule.to) body.reasoning_effort = rule.to;
        else delete body.reasoning_effort;
        changed = true;
      }
      if (body.reasoning && typeof body.reasoning === "object" && typeof body.reasoning.effort === "string" && body.reasoning.effort.toLowerCase() === rule.from) {
        if (rule.to) body.reasoning.effort = rule.to;
        else delete body.reasoning;
        changed = true;
      }
      return changed;
    }
    case "claude_thinking": {
      if (!body.thinking || typeof body.thinking !== "object") return false;
      if (rule.from && body.thinking.type !== rule.from) return false;
      const display = typeof body.thinking.display === "string" ? { display: body.thinking.display } : {};
      if (rule.to === "adaptive") {
        body.thinking = { type: "adaptive", ...display };
      } else if (rule.to === "enabled") {
        body.thinking = { type: "enabled", budget_tokens: 1024, ...display };
      } else {
        delete body.thinking;
      }
      return true;
    }
    case "rename_max_tokens": {
      if (body.max_tokens === undefined) return false;
      if (body.max_completion_tokens === undefined) body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
      return true;
    }
    case "drop_field": {
      if (body[rule.field] === undefined) return false;
      delete body[rule.field];
      return true;
    }
    default:
      return false;
  }
}

function detectRule(body, errorMessage, { provider, model } = {}) {
  const msg = String(errorMessage || "");
  if (!msg) return null;

  const geminiContainers = getGeminiThinkingContainers(body);
  const currentLevel = geminiContainers.find((c) => typeof c.thinkingConfig?.thinkingLevel === "string")
    ?.thinkingConfig.thinkingLevel;

  // 1. Gemini thinkingLevel unsupported (e.g. "Thinking level MINIMAL is not supported for this model.")
  // Applies to every Gemini model/provider: the next rung comes from that model's own
  // declared levels, so 3.x/pro/2.x and future ids all self-repair without new rules.
  if (currentLevel && (
    /thinking[\s_.-]*level\s+["']?([a-z0-9_-]+)["']?\s+(?:is\s+)?not\s+supported/i.test(msg)
    || /unsupported\s+thinking[\s_.-]*level/i.test(msg)
    || /invalid\s+thinking[\s_.-]*level/i.test(msg)
    || /thinking[\s_.-]*level.*(?:not\s+supported|unsupported|invalid|unknown|unrecognized|not\s+allowed)/i.test(msg)
    || (/thinking[\s_.-]*level/i.test(msg) && /(?:invalid|unsupported|unknown|unrecognized|not\s+supported)/i.test(msg))
  )) {
    const cur = currentLevel.toLowerCase();
    const next = nextGeminiLevel(provider, model, cur);
    return {
      kind: "gemini_level",
      from: cur,
      to: next,
      key: `gemini_level:${cur}->${next || "drop"}`,
      reason: `thinkingLevel ${cur}->${next || "drop"}`,
    };
  }

  // 2. Gemini thinkingBudget / thinkingConfig unsupported or disabled when prohibited
  if (geminiContainers.length > 0) {
    const hasZeroBudget = geminiContainers.some((c) => c.thinkingConfig?.thinkingBudget === 0);
    if (hasZeroBudget && (
      /budget\s*(?:0|is\s+invalid|must\s+be\s+(?:greater|positive))/i.test(msg)
      || /thinking\s+(?:is\s+required|cannot\s+be\s+(?:disabled|turned\s+off))/i.test(msg)
    )) {
      return {
        kind: "gemini_budget_nonzero",
        key: "gemini_budget_nonzero",
        reason: "thinkingBudget 0->1024",
      };
    }
    const hasIncludeThoughts = geminiContainers.some((c) =>
      c.thinkingConfig && ("includeThoughts" in c.thinkingConfig || "include_thoughts" in c.thinkingConfig));
    if (hasIncludeThoughts
      && /include[\s_.-]*thoughts/i.test(msg)
      && /(?:not\s+supported|unsupported|invalid|unknown|unrecognized|not\s+allowed|cannot\s+find)/i.test(msg)) {
      return {
        kind: "drop_gemini_include_thoughts",
        key: "drop_gemini_include_thoughts",
        reason: "drop includeThoughts",
      };
    }
    if (
      (/thinking[\s_.-]*(?:config|level|budget)/i.test(msg)
        && /(?:not\s+supported|unsupported|invalid|unknown|unrecognized|not\s+allowed|cannot\s+find)/i.test(msg))
      || /unknown\s+(?:name|field|parameter)\s+["']?(?:thinking_config|thinkingConfig|thinking_level|thinkingLevel|thinking_budget|thinkingBudget)["']?/i.test(msg)
      || /thinking\s+(?:is\s+)?not\s+(?:supported|enabled)\s+for\s+this\s+model/i.test(msg)
    ) {
      return {
        kind: "drop_gemini_thinking",
        key: "drop_gemini_thinking",
        reason: "drop thinkingConfig",
      };
    }
  }

  // 3. OpenAI max_tokens -> max_completion_tokens
  if (body.max_tokens !== undefined && /(?:use|instead).*max_completion_tokens|max_tokens.*not\s+supported.*max_completion_tokens/i.test(msg)) {
    return {
      kind: "rename_max_tokens",
      key: "rename_max_tokens",
      reason: "max_tokens->max_completion_tokens",
    };
  }

  // 4. Claude thinking.type rejections + temperature conflict with thinking
  if (body.thinking && typeof body.thinking === "object") {
    if (body.thinking.type === "enabled" && /thinking\.type\.enabled.*not\s+supported.*adaptive|use\s+["']?thinking\.type\.adaptive/i.test(msg)) {
      return {
        kind: "claude_thinking",
        from: "enabled",
        to: "adaptive",
        key: "claude_thinking:enabled->adaptive",
        reason: "thinking enabled->adaptive",
      };
    }
    if (body.thinking.type === "disabled" && /thinking\.type\.disabled.*not\s+supported|cannot\s+disable\s+thinking/i.test(msg)) {
      return {
        kind: "claude_thinking",
        from: "disabled",
        to: "adaptive",
        key: "claude_thinking:disabled->adaptive",
        reason: "thinking disabled->adaptive",
      };
    }
    if (body.thinking.type === "adaptive" && /thinking\.type\.adaptive.*(?:not\s+supported|invalid|unrecognized)/i.test(msg)) {
      return {
        kind: "claude_thinking",
        from: "adaptive",
        to: "enabled",
        key: "claude_thinking:adaptive->enabled",
        reason: "thinking adaptive->enabled",
      };
    }
    // `type: "enabled"` without a budget is rejected — supply the smallest valid one.
    if (body.thinking.type === "enabled" && !body.thinking.budget_tokens
      && /budget_tokens.*(?:required|missing|must\s+be\s+(?:set|provided|greater))/i.test(msg)) {
      return {
        kind: "claude_thinking",
        from: "enabled",
        to: "enabled",
        key: "claude_thinking:budget_default",
        reason: "thinking budget_tokens default",
      };
    }
  }
  if (body.temperature !== undefined && /temperature.*when\s+thinking\s+is\s+enabled/i.test(msg)) {
    return {
      kind: "drop_field",
      field: "temperature",
      key: "drop_field:temperature",
      reason: "drop temperature",
    };
  }

  // 5. OpenAI reasoning_effort / reasoning.effort value unsupported
  const rawEffort = body.reasoning_effort ?? (typeof body.reasoning === "object" ? body.reasoning?.effort : null);
  const flaggedValue = msg.match(/(?:unsupported|invalid)\s+(?:value|option)\s*[:=]?\s*["']?([a-z0-9_-]+)["']?/i)?.[1]?.toLowerCase() || null;
  if (typeof rawEffort === "string" && rawEffort && (
    /(?:reasoning[._]effort|effort)\b.*(?:not\s+supported|invalid\s+(?:option|value|enum)|unsupported|must\s+be\s+one\s+of)/i.test(msg)
    || /(?:unsupported|invalid)\s+(?:value|option).*reasoning[._]effort/i.test(msg)
    || (flaggedValue && flaggedValue === rawEffort.toLowerCase())
  )) {
    const cur = rawEffort.toLowerCase();
    const next = EFFORT_FALLBACK[cur] ?? null;
    return {
      kind: "effort_map",
      from: cur,
      to: next,
      key: `effort_map:${cur}->${next || "drop"}`,
      reason: `reasoning_effort ${cur}->${next || "drop"}`,
    };
  }

  // 6. Unknown / unsupported optional field named in error message
  if (/(?:unknown\s+(?:field|parameter|name)|unrecognized\s+(?:field|key|parameter)|extra\s+inputs\s+are\s+not\s+permitted|unsupported\s+parameter|is\s+not\s+supported|not\s+allowed\s+for\s+this\s+model)/i.test(msg)) {
    for (const field of DROPPABLE_FIELDS) {
      if (body[field] !== undefined && new RegExp(`\\b${field}\\b`, "i").test(msg)) {
        return {
          kind: "drop_field",
          field,
          key: `drop_field:${field}`,
          reason: `drop ${field}`,
        };
      }
    }
  }

  return null;
}

function recordLearned(provider, model, rule) {
  const k = makeKey(provider, model);
  if (!k) return;
  let rules = learnedRepairs.get(k);
  if (!rules) {
    if (learnedRepairs.size >= MAX_LEARNED_MODELS) {
      learnedRepairs.delete(learnedRepairs.keys().next().value);
    }
    rules = [];
    learnedRepairs.set(k, rules);
  }
  // Escalation chains (e.g. thinkingLevel minimal -> low -> high -> drop):
  // when a rule starts where an earlier one landed, retarget the earlier rule so
  // future requests jump straight to the newest known-safe value instead of
  // replaying every rung of the ladder.
  if (rule.from !== undefined && "to" in rule) {
    for (const existing of rules) {
      if (existing.kind === rule.kind && existing.to === rule.from) {
        existing.to = rule.to;
        existing.key = `${rule.kind}:${existing.from}->${existing.to || "drop"}`;
      }
    }
  }
  // Keep one rule per (kind, from, field) — newest target wins — plus dedupe by key.
  const same = rules.findIndex((r) => r.kind === rule.kind && r.from === rule.from && r.field === rule.field);
  if (same >= 0) {
    rules[same] = { ...rules[same], to: rule.to, key: rule.key, reason: rule.reason };
    return;
  }
  if (!rules.some((r) => r.key === rule.key)) rules.push(rule);
}

// Proactively apply previously learned 400 repairs for (provider, model).
// Only the first matching rule of each kind is applied: learned rules form an
// escalation ladder, so applying the whole chain would over-repair (e.g. a body
// that already matches the first rung must not then be pushed to the last one).
export function applyLearnedRepairs(body, { provider, model } = {}) {
  const k = makeKey(provider, model);
  if (!k || !body || typeof body !== "object") return false;
  const rules = learnedRepairs.get(k);
  if (!rules?.length) return false;
  const appliedKinds = new Set();
  let applied = false;
  for (const rule of rules) {
    const kindKey = rule.field ? `${rule.kind}:${rule.field}` : rule.kind;
    if (appliedKinds.has(kindKey)) continue;
    if (applyRule(body, rule)) {
      applied = true;
      appliedKinds.add(kindKey);
    }
  }
  return applied;
}

// Attempt to repair body from an upstream 400 error message.
// Returns { key, reason } when modified (and caches the rule), else null.
export function repairRequestBody(body, errorMessage, { provider, model } = {}) {
  if (!body || typeof body !== "object") return null;
  const rule = detectRule(body, errorMessage, { provider, model });
  if (!rule) return null;
  if (!applyRule(body, rule)) return null;
  recordLearned(provider, model, rule);
  return { key: rule.key, reason: rule.reason };
}

export function clearLearnedRepairs() {
  learnedRepairs.clear();
}
