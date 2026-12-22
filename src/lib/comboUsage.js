/**
 * Aggregates per-model usage stats into a single combo entry.
 *
 * `usageStats` comes from GET /api/usage/stats: `byModel` is keyed as
 * "<model> (<provider display name>)" and each entry carries
 * { rawModel, provider, requests, promptTokens, completionTokens, cost, lastUsed }.
 * A combo routes a request to one of its models, so its usage is the sum of
 * the matching byModel entries.
 */
const EMPTY_USAGE = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0, lastUsed: null };

function comboModelTargets(combo) {
  return (combo?.models || [])
    .map((entry) => {
      const raw = String(entry || "").trim().toLowerCase();
      const slash = raw.indexOf("/");
      return slash < 0
        ? { model: raw, provider: null }
        : { model: raw.slice(slash + 1), provider: raw.slice(0, slash) };
    })
    .filter((target) => target.model);
}

export function getComboUsage(usageStats, combo) {
  // Prefer exact comboName attribution from Schema v4 stats.byCombo (resolves B4).
  const exact = combo?.name && usageStats?.byCombo?.[combo.name];
  if (exact && typeof exact === "object") {
    return {
      requests: Number(exact.requests) || 0,
      promptTokens: Number(exact.promptTokens) || 0,
      completionTokens: Number(exact.completionTokens) || 0,
      cost: Number(exact.cost) || 0,
      lastUsed: exact.lastUsed || null,
    };
  }
  // Fallback for legacy pre-v4 usage rows without comboName.
  const byModel = usageStats?.byModel;
  const targets = comboModelTargets(combo);
  if (!byModel || typeof byModel !== "object" || !targets.length) return { ...EMPTY_USAGE };

  const usage = { ...EMPTY_USAGE };
  for (const entry of Object.values(byModel)) {
    if (!entry || typeof entry !== "object") continue;
    const rawModel = String(entry.rawModel || "").toLowerCase();
    const provider = String(entry.provider || "").toLowerCase();
    const matched = targets.some((target) => (
      target.model === rawModel
      && (!target.provider
        || target.provider === provider
        || provider.includes(target.provider)
        || target.provider.includes(provider))
    ));
    if (!matched) continue;
    usage.requests += Number(entry.requests) || 0;
    usage.promptTokens += Number(entry.promptTokens) || 0;
    usage.completionTokens += Number(entry.completionTokens) || 0;
    usage.cost += Number(entry.cost) || 0;
    if (entry.lastUsed && (!usage.lastUsed || entry.lastUsed > usage.lastUsed)) usage.lastUsed = entry.lastUsed;
  }
  return usage;
}
