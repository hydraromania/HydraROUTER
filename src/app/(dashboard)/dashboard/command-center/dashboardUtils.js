import { AI_PROVIDERS } from "@/shared/constants/providers";

// Providers known to have long queue times before first token (NVIDIA free tier, etc.)
const SLOW_QUEUE_PROVIDERS = new Set(["nvidia"]);

// Threshold after which "connecting" becomes "queued" (30 seconds)
const QUEUE_STAGE_THRESHOLD_MS = 30 * 1000;

export const REQUEST_TONES = {
  connecting: { color: "var(--color-primary, #4f46e5)", label: "Connecting", icon: "cloud_sync" },
  queued: { color: "var(--color-warning, #b45309)", label: "Queued", icon: "schedule" },
  waiting: { color: "var(--color-info, #0369a1)", label: "Waiting on provider", icon: "hourglass_top" },
  thinking: { color: "#7c3aed", label: "Thinking", icon: "psychology" },
  streaming: { color: "var(--color-success, #047857)", label: "Streaming", icon: "stream" },
  completed: { color: "var(--color-success, #047857)", label: "Completed", icon: "check_circle" },
  error: { color: "var(--color-danger, #be123c)", label: "Error", icon: "error" },
};

export function formatCompact(value) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

export function formatNumber(value) {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(value || 0);
}

export function formatCost(value) {
  const amount = Number(value) || 0;
  return `$${amount < 0.01 && amount > 0 ? amount.toFixed(4) : amount.toFixed(2)}`;
}

export function formatDuration(milliseconds) {
  const ms = Math.max(0, Number(milliseconds) || 0);
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function formatClock(timestamp) {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatRequestModel(request) {
  if (!request) return "—";
  if (!request.providerModel) return request.clientModel || "—";
  const provider = request.provider || "";
  const model = provider && request.providerModel.startsWith(`${provider}/`)
    ? request.providerModel
    : provider
      ? `${provider}/${request.providerModel}`
      : request.providerModel;
  return request.providerKeyName ? `${model} · ${request.providerKeyName}` : model;
}

export function getRequestStage(request, now = Date.now()) {
  if (!request) return "waiting";
  if (request.status === "error") return "error";
  if (request.status === "completed") return "completed";
  if (request.hasStreamStarted) return "streaming";
  if (request.isThinking) return "thinking";
  if (request.hasResponded) return "waiting";
  // Active but no response headers yet — upstream connection in progress
  const elapsed = now - (request.startTime || now);
  // For providers known to have long queues, show "queued" after threshold
  if (SLOW_QUEUE_PROVIDERS.has(request.provider) && elapsed > QUEUE_STAGE_THRESHOLD_MS) {
    return "queued";
  }
  return "connecting";
}

const ROUTING_LABELS = {
  fallback: "Priority",
  "fill-first": "Priority",
  smart: "Smart",
  "round-robin": "Round robin",
  fusion: "Fusion",
  single: "Single",
};

export function getComboRoutingPresentation(request) {
  if (!request?.comboName || request.isCombo === false) return null;
  const configured = request.strategy || request.effectiveStrategy || null;
  const effective = request.effectiveStrategy || configured;
  const configuredLabel = ROUTING_LABELS[configured] || configured || "Routing";
  const effectiveLabel = ROUTING_LABELS[effective] || effective || "Routing";
  const bypassedSmart = configured === "smart" && effective !== "smart";
  return {
    comboName: request.comboName,
    configured,
    effective,
    label: bypassedSmart ? `${configuredLabel} → ${effectiveLabel}` : effectiveLabel,
    bypassedSmart,
  };
}

export function getDecisionPresentation(request) {
  if (!request?.decisionUsed) return null;
  const model = request.decisionModel || null;
  return {
    model,
    label: model ? `Decision: ${model}` : "Decision",
    title: `Decision model used${model ? `: ${model}` : ""}${request.decisionChoice ? ` → ${request.decisionChoice}` : ""}${typeof request.decisionConfidence === "number" ? ` (confidence ${request.decisionConfidence.toFixed(2)})` : ""}`,
  };
}

export function getExitIpPresentation(request) {
  if (!request?.exitIp) return null;
  const via = request.exitVia || "direct";
  const direct = via === "direct";
  return {
    ip: request.exitIp,
    via,
    label: direct ? "Direct" : request.exitIp,
    title: direct ? "Direct connection (no proxy)" : `Exit IP: ${request.exitIp} (${via})`,
  };
}

export function getRequestTone(request, now = Date.now()) {
  return REQUEST_TONES[getRequestStage(request, now)] || REQUEST_TONES.waiting;
}

export function flattenMonitoringSnapshot(snapshot) {
  return (snapshot?.keys || []).flatMap((group) =>
    (group.requests || []).map((request) => ({
      ...request,
      keyId: group.id,
      keyName: group.name || request.keyName || "Local",
      maskedKey: group.maskedKey || null,
      keyIsActive: group.isActive,
      restricted: group.restricted,
    }))
  );
}

export function providerName(providerId, providers = []) {
  const match = providers.find((provider) => provider.provider === providerId);
  return match?.nodeName || match?.name || AI_PROVIDERS[providerId]?.name || providerId || "Unknown";
}

export function providerColor(providerId) {
  return AI_PROVIDERS[providerId]?.color || "#818cf8";
}

export function getUniqueProviders(providers = [], requests = []) {
  const map = new Map();
  for (const provider of providers) {
    if (!provider?.provider || map.has(provider.provider)) continue;
    map.set(provider.provider, {
      provider: provider.provider,
      name: providerName(provider.provider, providers),
      nodeName: provider.nodeName || null,
    });
  }
  for (const request of requests) {
    if (!request?.provider || map.has(request.provider)) continue;
    map.set(request.provider, {
      provider: request.provider,
      name: providerName(request.provider, providers),
      nodeName: null,
    });
  }
  return [...map.values()].sort((a, b) => {
    const aActive = requests.some((request) => request.provider === a.provider && request.status === "active") ? 1 : 0;
    const bActive = requests.some((request) => request.provider === b.provider && request.status === "active") ? 1 : 0;
    return bActive - aActive || a.name.localeCompare(b.name);
  });
}

function percentile(values, percentileValue) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1));
  return sorted[index];
}

export function buildProviderHealth(providers, requests, stats, history) {
  const uniqueProviders = getUniqueProviders(providers, requests);
  return uniqueProviders.map((provider) => {
    const id = provider.provider;
    const live = requests.filter((request) => request.provider === id && request.status === "active");
    const errors = requests.filter((request) => request.provider === id && request.status === "error");
    const aggregate = stats?.byProvider?.[id] || {};
    const records = (history || []).filter((detail) => detail.provider === id);
    const successful = records.filter((detail) => !["error", "failed", "failure"].includes(String(detail.status || "").toLowerCase()));
    const ttftLatencies = records.map((detail) => Number(detail.latency?.ttft)).filter((value) => value > 0);
    const totalLatencies = records.map((detail) => Number(detail.latency?.total)).filter((value) => value > 0);
    const tpsValues = records
      .map((detail) => {
        const out = Number(detail.tokens?.completion_tokens ?? detail.tokens?.output_tokens ?? 0);
        const totalMs = Number(detail.latency?.total ?? 0);
        return out > 0 && totalMs > 0 ? out / (totalMs / 1000) : 0;
      })
      .filter((value) => value > 0);
    const ttftP50 = percentile(ttftLatencies, 50);
    const ttftP95 = percentile(ttftLatencies, 95);
    const totalP50 = percentile(totalLatencies, 50);
    const totalP95 = percentile(totalLatencies, 95);
    const lastDetail = records.reduce((latest, detail) => {
      if (!detail.timestamp) return latest;
      return !latest || new Date(detail.timestamp) > new Date(latest) ? detail.timestamp : latest;
    }, null);
    const recentLive = requests.find((request) => request.provider === id);
    const successRate = records.length ? (successful.length / records.length) * 100 : null;
    const status = errors.length || stats?.errorProvider === id
      ? "degraded"
      : live.length
        ? "active"
        : successRate !== null && successRate < 90
          ? "degraded"
          : "ready";

    return {
      ...provider,
      active: live.length,
      requests: aggregate.requests || 0,
      tokens: (aggregate.promptTokens || 0) + (aggregate.completionTokens || 0),
      cost: aggregate.cost || 0,
      successRate,
      ttftP50,
      ttftP95,
      totalP50,
      totalP95,
      tpsP50: percentile(tpsValues, 50),
      p50: ttftP50 ?? totalP50,
      p95: ttftP95 ?? totalP95,
      lastActivity: lastDetail || recentLive?.startTime || null,
      status,
    };
  }).sort((a, b) => b.active - a.active || b.requests - a.requests || a.name.localeCompare(b.name));
}
