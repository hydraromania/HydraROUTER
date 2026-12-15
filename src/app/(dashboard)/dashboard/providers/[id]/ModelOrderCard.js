"use client";

import { useState, useEffect, useMemo } from "react";
import PropTypes from "prop-types";
import { Card, Button, Badge } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

export default function ModelOrderCard({ providerId, activeModels }) {
  const [modelOrder, setModelOrder] = useState([]);
  const [baselineOrder, setBaselineOrder] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const notifySuccess = useNotificationStore((state) => state.success);
  const notifyError = useNotificationStore((state) => state.error);

  const activeIds = useMemo(
    () => (activeModels || []).map((model) => (typeof model === "string" ? model : model?.id)).filter(Boolean),
    [activeModels],
  );
  const activeIdsKey = activeIds.join("|");
  const dirty = JSON.stringify(modelOrder) !== JSON.stringify(baselineOrder);

  useEffect(() => {
    let cancelled = false;

    async function loadOrder() {
      setLoading(true);
      setLoadError("");
      try {
        const response = await fetch(`/api/providers/${providerId}/model-order`, { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Failed to load recovery order");
        const savedOrder = Array.isArray(data.order) ? data.order : [];
        const ids = activeIdsKey ? activeIdsKey.split("|") : [];
        const combined = savedOrder.filter((id) => ids.includes(id));
        for (const id of ids) if (!combined.includes(id)) combined.push(id);
        if (cancelled) return;
        setModelOrder(combined);
        setBaselineOrder(combined);
      } catch (error) {
        if (!cancelled) setLoadError(error.message || "Failed to load recovery order");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (providerId && activeIdsKey) loadOrder();
    return () => { cancelled = true; };
  }, [providerId, activeIdsKey, reloadToken]);

  const moveItem = (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= modelOrder.length) return;
    const next = [...modelOrder];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    setModelOrder(next);
  };

  const saveOrder = async () => {
    setSaving(true);
    try {
      const response = await fetch(`/api/providers/${providerId}/model-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: modelOrder }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || "Failed to save recovery order");
      setBaselineOrder(modelOrder);
      notifySuccess("Same-provider recovery order saved");
    } catch (error) {
      notifyError(error.message || "Failed to save recovery order");
    } finally {
      setSaving(false);
    }
  };

  if (!activeIds.length) return null;

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border-subtle bg-surface-2/60 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="material-symbols-outlined text-[19px] text-brand-500">format_list_numbered</span>
            <h2 className="text-sm font-semibold text-text-main">Same-provider chat recovery</h2>
            <Badge variant="secondary" size="sm">Provider level</Badge>
          </div>
          <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-text-muted">
            When a chat model is blocked, rate-limited or times out, try the next enabled LLM here before returning an error. Combo members inherit this recovery internally.
          </p>
          <p className="mt-1 text-[11px] text-text-muted">
            This does not reorder healthy direct requests and does not replace the outer Combo candidate order.
          </p>
        </div>
        <Button size="sm" icon="save" onClick={saveOrder} disabled={!dirty || loading || !!loadError} loading={saving} className="shrink-0 whitespace-nowrap">
          Save order
        </Button>
      </div>

      <div className="p-3">
        {loading ? (
          <div className="flex flex-col gap-2" aria-label="Loading recovery order">
            {[0, 1, 2].map((item) => <div key={item} className="h-10 animate-pulse rounded-lg bg-surface-2" />)}
          </div>
        ) : loadError ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-red-500/5 px-3 py-2 text-xs text-red-600 dark:text-red-400">
            <span>{loadError}</span>
            <Button size="sm" variant="ghost" icon="refresh" onClick={() => setReloadToken((value) => value + 1)}>Retry</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {modelOrder.map((modelId, index) => (
              <div key={modelId} className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-2/60 px-3 py-2 text-xs transition-colors hover:border-brand-500/25">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-500/10 font-mono text-[10px] font-bold text-brand-500">{index + 1}</span>
                  <code className="truncate font-mono text-text-main" title={modelId}>{modelId}</code>
                  {index === 0 && <Badge variant="success" size="sm">First recovery</Badge>}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button type="button" onClick={() => moveItem(index, -1)} disabled={index === 0 || saving} aria-label={`Move ${modelId} up`} title="Move up" className="rounded-md p-1.5 text-text-muted hover:bg-surface-3 hover:text-brand-500 disabled:opacity-25">
                    <span className="material-symbols-outlined text-[16px]">arrow_upward</span>
                  </button>
                  <button type="button" onClick={() => moveItem(index, 1)} disabled={index === modelOrder.length - 1 || saving} aria-label={`Move ${modelId} down`} title="Move down" className="rounded-md p-1.5 text-text-muted hover:bg-surface-3 hover:text-brand-500 disabled:opacity-25">
                    <span className="material-symbols-outlined text-[16px]">arrow_downward</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

ModelOrderCard.propTypes = {
  providerId: PropTypes.string.isRequired,
  activeModels: PropTypes.array,
};
