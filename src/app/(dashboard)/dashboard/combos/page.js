"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { restrictToVerticalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { Card, Button, Input, CardSkeleton, ConfirmModal, CapacityBadges, Select, Toggle, Badge, StatusBadge, PageHeader, PageTabs, StatTileCard, StatProgressCard } from "@/shared/components";
import { cn } from "@/shared/utils/cn";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { resolveProviderId, AI_PROVIDERS } from "@/shared/constants/providers";
import { getComboUsage } from "@/lib/comboUsage";
import { useNotificationStore } from "@/store/notificationStore";

const ModelSelectModal = dynamic(() => import("@/shared/components/ModelSelectModal"));
const ComboFormModal = dynamic(() => import("@/shared/components/ComboFormModal"));
const SmartPolicyModal = dynamic(() => import("@/shared/components/SmartPolicyModal"));

const EMPTY_USAGE = { requests: 0, promptTokens: 0, completionTokens: 0, cost: 0, lastUsed: null };

async function readJson(response, fallbackMessage) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || fallbackMessage);
  return data;
}

// Capacity adapter: global fallback pools of models per input-modality capability.
// A request needing a capability the target model/combo lacks switches straight
// to the first enabled model here instead of erroring or dropping the data.
const CAPACITY_ADAPTER_CAPS = [
  { key: "vision", label: "Vision", icon: "visibility", desc: "images (png, jpg, webp, …)" },
  // pdf, videoInput temporarily hidden — no translator support yet for those blocks.
  { key: "audioInput", label: "Audio", icon: "graphic_eq", desc: "audio input" },
];
const DEFAULT_FALLBACK_MODEL = "oc/mimo-v2.6-flash-free";
const EMPTY_CAP_ENTRY = { enabled: true, roundRobin: false, models: [] };
const EMPTY_CAPACITY_ADAPTER = {
  vision: { ...EMPTY_CAP_ENTRY },
  pdf: { ...EMPTY_CAP_ENTRY },
  audioInput: { ...EMPTY_CAP_ENTRY },
  videoInput: { ...EMPTY_CAP_ENTRY },
};
const upgradeLegacyModel = (m) => (m === "oc/mimo-v2.5-free" ? DEFAULT_FALLBACK_MODEL : m);

// Backward-compat: legacy stored form was an array of {model, enabled}.
function normalizeCapEntry(entry) {
  if (Array.isArray(entry)) {
    return { enabled: true, roundRobin: false, models: entry.map((e) => upgradeLegacyModel(e?.model || e)).filter(Boolean) };
  }
  if (entry && typeof entry === "object") {
    return {
      enabled: entry.enabled !== false,
      roundRobin: !!entry.roundRobin,
      models: Array.isArray(entry.models) ? entry.models.map(upgradeLegacyModel).filter(Boolean) : [],
    };
  }
  return { ...EMPTY_CAP_ENTRY };
}

const STRATEGY_OPTIONS = [
  { value: "fallback", label: "Fallback — try in order" },
  { value: "round-robin", label: "Round Robin — rotate" },
  { value: "smart", label: "Smart Router — System One" },
  { value: "fusion", label: "Fusion — panel + judge" },
];

const STRATEGY_CARDS = [
  { value: "fallback", label: "Priority fallback", icon: "stairs", description: "Try each model in order until one succeeds." },
  { value: "round-robin", label: "Round robin", icon: "cycle", description: "Rotate models across requests to spread load." },
  { value: "smart", label: "Smart", icon: "psychology", description: "Let System One choose the best model for each request." },
  { value: "fusion", label: "Fusion", icon: "join_inner", description: "Run a model panel, then synthesize with a judge." },
];

const STRATEGY_LABELS = {
  fallback: "Priority fallback",
  "round-robin": "Round robin",
  smart: "Smart",
  fusion: "Fusion",
};

const PRESET_OPTIONS = [
  { value: "cursor", label: "Cursor presets" },
  { value: "claude", label: "Claude presets" },
];

function getPolicyBadgeLabel(strategy = {}) {
  const policy = strategy.smartPolicy || (strategy.sessionSticky === false ? "per-turn" : "smart");
  if (policy === "strict") return "Strict Lock";
  if (policy === "per-turn") return "Per-Turn";
  if (policy === "custom") {
    const raw = strategy.confidenceThreshold;
    const pct = Math.round((raw || 0.8) * (raw && raw <= 1 ? 100 : 1));
    return `Custom (≥${pct || 80}%)`;
  }
  return "Smart (≥80%)";
}

export default function CombosPage() {
  const [combos, setCombos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCombo, setEditingCombo] = useState(null);
  const [activeProviders, setActiveProviders] = useState([]);
  const [comboStrategies, setComboStrategies] = useState({});
  const [comboDefaultStrategy, setComboDefaultStrategy] = useState("fallback");
  const [comboStickyLimit, setComboStickyLimit] = useState(1);
  const [capacityAdapter, setCapacityAdapter] = useState(EMPTY_CAPACITY_ADAPTER);
  const { getCaps } = useModelCaps();
  const [confirmState, setConfirmState] = useState(null);
  const [presetLoading, setPresetLoading] = useState(null); // "cursor" | "claude" | null
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedComboId, setSelectedComboId] = useState(null);
  const [activeTab, setActiveTab] = useState("models");
  const [usagePeriod, setUsagePeriod] = useState("all");
  const [usageStats, setUsageStats] = useState(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [editorDirty, setEditorDirty] = useState(false);
  const requestSequence = useRef(0);
  const usageRequestSequence = useRef(0);
  const initialLoadStarted = useRef(false);
  const { copied, copy } = useCopyToClipboard();
  const notifySuccess = useNotificationStore((state) => state.success);
  const notifyError = useNotificationStore((state) => state.error);
  const notifyInfo = useNotificationStore((state) => state.info);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCombos = useMemo(() => combos.filter((combo) => selectedIdSet.has(combo.id)), [combos, selectedIdSet]);
  const someSelected = selectedIds.length > 0;
  const selectedCombo = combos.find((combo) => combo.id === selectedComboId) || null;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredCombos = useMemo(() => {
    if (!normalizedQuery) return combos;
    return combos.filter((combo) => {
      if (String(combo.name || "").toLowerCase().includes(normalizedQuery)) return true;
      return (combo.models || []).some((model) => String(model).toLowerCase().includes(normalizedQuery));
    });
  }, [combos, normalizedQuery]);
  const usageByCombo = useMemo(() => {
    if (!usageStats) return new Map();
    return new Map(combos.map((combo) => [combo.id, getComboUsage(usageStats, combo)]));
  }, [combos, usageStats]);

  // Select-all follows the search: with a query active it must only reach the
  // rows on screen, otherwise the bulk Delete would take out hidden combos.
  const allSelected = filteredCombos.length > 0 && filteredCombos.every((c) => selectedIds.includes(c.id));

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ));
  };

  const toggleSelectAll = () => {
    const visibleIds = new Set(filteredCombos.map((combo) => combo.id));
    setSelectedIds((prev) => (
      allSelected
        ? prev.filter((id) => !visibleIds.has(id))
        : [...new Set([...prev, ...visibleIds])]
    ));
  };

  const clearSelection = () => {
    setSelectedIds([]);
    setSelectionMode(false);
  };

  const handleGeneratePresets = async (source) => {
    const label = source === "cursor" ? "Cursor Default" : "Claude Default";
    setPresetLoading(source);
    try {
      const previewRes = await fetch(`/api/combos/presets?source=${source}`);
      const preview = await previewRes.json();
      if (!previewRes.ok) {
        notifyError(preview.error || `Failed to preview ${label}`);
        return;
      }

      const toCreate = preview.toCreate ?? (preview.items || []).filter((i) => !i.exists).length;
      const toSkip = preview.toSkip ?? (preview.items || []).filter((i) => i.exists).length;
      const total = (preview.items || []).length;

      if (total === 0) {
        notifyInfo(`No ${label} models available to generate.`);
        return;
      }

      if (toCreate === 0) {
        notifyInfo(`All ${total} ${label} combos already exist. Nothing to create.`);
        return;
      }

      setConfirmState({
        title: `Generate ${label}`,
        message: `Create ${toCreate} combo${toCreate === 1 ? "" : "s"} named like ${source === "cursor" ? "Cursor" : "Claude"} model IDs (seeded with cu/… or cc/…). ${toSkip} already exist and will be skipped. You can edit any combo afterward to add fallbacks.`,
        confirmText: "Generate",
        variant: "primary",
        onConfirm: async () => {
          setConfirmState((prev) => prev ? { ...prev, loading: true } : null);
          try {
            const res = await fetch("/api/combos/presets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ source }),
            });
            const data = await res.json();
            if (!res.ok) {
              notifyError(data.error || `Failed to generate ${label}`);
              setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
              return;
            }
            await fetchData();
            setConfirmState(null);
            notifySuccess(`${label} presets generated`);
          } catch (error) {
            console.log(`Error generating ${label}:`, error);
            notifyError(`Failed to generate ${label}`);
            setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
          }
        },
      });
    } catch (error) {
      console.log(`Error previewing ${label}:`, error);
      notifyError(`Failed to preview ${label}`);
    } finally {
      setPresetLoading(null);
    }
  };

  const fetchData = useCallback(async () => {
    const sequence = ++requestSequence.current;
    setLoadError("");
    try {
      const [combosRes, providersRes, settingsRes] = await Promise.all([
        fetch("/api/combos", { cache: "no-store" }),
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
      ]);
      const combosData = await readJson(combosRes, "Failed to load combos");
      const providersData = providersRes.ok ? await providersRes.json() : { connections: [] };
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      if (sequence !== requestSequence.current) return;

      const nextCombos = (combosData.combos || []).filter((combo) => !combo.kind || combo.kind === "llm");
      const alive = new Set(nextCombos.map((combo) => combo.id));
      setCombos(nextCombos);
      setSelectedIds((prev) => prev.filter((id) => alive.has(id)));
      setSelectedComboId((prev) => prev && alive.has(prev) ? prev : nextCombos[0]?.id || null);
      setActiveProviders((providersData.connections || []).filter((connection) => connection.isActive !== false));
      setComboStrategies(settingsData.comboStrategies || {});
      setComboDefaultStrategy(settingsData.comboStrategy || "fallback");
      setComboStickyLimit(Number(settingsData.comboStickyRoundRobinLimit) || 1);

      const rawAdapter = settingsData.capacityAdapter || {};
      const normalized = {};
      for (const cap of CAPACITY_ADAPTER_CAPS) normalized[cap.key] = normalizeCapEntry(rawAdapter[cap.key]);
      setCapacityAdapter(normalized);
    } catch (error) {
      if (sequence === requestSequence.current) setLoadError(error.message || "Failed to load combos");
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, []);

  const fetchUsage = useCallback(async (period = usagePeriod) => {
    const sequence = ++usageRequestSequence.current;
    setUsageLoading(true);
    setUsageError("");
    try {
      const response = await fetch(`/api/usage/stats?period=${period}`, { cache: "no-store" });
      const data = await readJson(response, "Failed to load usage statistics");
      if (sequence !== usageRequestSequence.current) return;
      setUsageStats(data);
    } catch (error) {
      if (sequence === usageRequestSequence.current) setUsageError(error.message || "Failed to load usage statistics");
    } finally {
      if (sequence === usageRequestSequence.current) setUsageLoading(false);
    }
  }, [usagePeriod]);

  useEffect(() => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    fetchData();
  }, [fetchData]);

  const handleEditorTabChange = (nextTab) => {
    setActiveTab(nextTab);
    if (nextTab === "usage" && !usageStats && !usageLoading) fetchUsage();
  };

  const handleUsagePeriodChange = (period) => {
    if (period === usagePeriod) return;
    setUsagePeriod(period);
    fetchUsage(period);
  };

  const handleCreate = async (data) => {
    try {
      const response = await fetch("/api/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const created = await readJson(response, "Failed to create combo");
      setCombos((prev) => [...prev, created].filter((combo) => !combo.kind || combo.kind === "llm"));
      setSelectedComboId(created.id);
      setShowCreateModal(false);
      setActiveTab("models");
      notifySuccess(`Combo “${created.name}” created`);
      return true;
    } catch (error) {
      notifyError(error.message || "Failed to create combo");
      return false;
    }
  };

  const handleUpdate = async (id, data) => {
    const previousName = editingCombo?.name;
    try {
      const response = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const updated = await readJson(response, "Failed to update combo");
      setCombos((prev) => prev.map((combo) => combo.id === id ? updated : combo));
      if (previousName && previousName !== updated.name && comboStrategies[previousName]) {
        setComboStrategies((prev) => {
          const next = { ...prev, [updated.name]: prev[previousName] };
          delete next[previousName];
          return next;
        });
      }
      setEditingCombo(null);
      notifySuccess(`Combo “${updated.name}” updated`);
      return true;
    } catch (error) {
      notifyError(error.message || "Failed to update combo");
      return false;
    }
  };

  const handleSaveEditor = async ({ models, strategy, capacity, stickyLimit }) => {
    if (!selectedCombo) return false;
    try {
      let savedCombo = selectedCombo;
      if (JSON.stringify(models) !== JSON.stringify(selectedCombo.models)) {
        const response = await fetch(`/api/combos/${selectedCombo.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ models }),
        });
        savedCombo = await readJson(response, "Failed to update combo models");
      }

      const updatedStrategies = { ...comboStrategies };
      const currentStrategy = updatedStrategies[selectedCombo.name] || {};
      const nextStrategy = {
        ...currentStrategy,
        ...strategy,
        fallbackStrategy: strategy.fallbackStrategy || comboDefaultStrategy,
      };
      const hasExtraSettings = Object.keys(nextStrategy).some((key) => key !== "fallbackStrategy");
      if (nextStrategy.fallbackStrategy === comboDefaultStrategy && !hasExtraSettings) {
        delete updatedStrategies[selectedCombo.name];
      } else {
        // Explicit fallback must survive a global round-robin default.
        updatedStrategies[selectedCombo.name] = nextStrategy;
      }

      const settingsPatch = {};
      if (JSON.stringify(updatedStrategies) !== JSON.stringify(comboStrategies)) settingsPatch.comboStrategies = updatedStrategies;
      if (JSON.stringify(capacity) !== JSON.stringify(capacityAdapter)) settingsPatch.capacityAdapter = capacity;
      const nextStickyLimit = Math.max(1, Math.min(100, Number(stickyLimit) || 1));
      if (nextStickyLimit !== Number(comboStickyLimit)) settingsPatch.comboStickyRoundRobinLimit = nextStickyLimit;

      if (Object.keys(settingsPatch).length > 0) {
        const response = await fetch("/api/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(settingsPatch),
        });
        await readJson(response, "Failed to save combo settings");
      }

      setCombos((prev) => prev.map((combo) => combo.id === savedCombo.id ? savedCombo : combo));
      setComboStrategies(updatedStrategies);
      setCapacityAdapter(capacity);
      setComboStickyLimit(nextStickyLimit);
      setEditorDirty(false);
      notifySuccess("Combo settings saved");
      return true;
    } catch (error) {
      notifyError(error.message || "Failed to save combo");
      return false;
    }
  };

  const pruneStrategiesForNames = (names, base = comboStrategies) => {
    const updated = { ...base };
    for (const name of names) delete updated[name];
    return updated;
  };

  const persistComboStrategies = async (updated) => {
    const response = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comboStrategies: updated }),
    });
    await readJson(response, "Failed to save combo strategies");
    setComboStrategies(updated);
  };

  const handleDelete = async (id) => {
    const combo = combos.find((item) => item.id === id);
    setConfirmState({
      title: "Delete combo",
      message: combo ? `Delete “${combo.name}”? This cannot be undone.` : "Delete this combo?",
      confirmText: "Delete",
      onConfirm: async () => {
        setConfirmState((prev) => prev ? { ...prev, loading: true } : null);
        try {
          const response = await fetch(`/api/combos/${id}`, { method: "DELETE" });
          await readJson(response, "Failed to delete combo");
          let cleanupError = "";
          if (combo?.name) {
            try {
              await persistComboStrategies(pruneStrategiesForNames([combo.name]));
            } catch (error) {
              cleanupError = error.message;
            }
          }
          const remaining = combos.filter((item) => item.id !== id);
          setCombos(remaining);
          setSelectedIds((prev) => prev.filter((selectedId) => selectedId !== id));
          if (selectedComboId === id) setSelectedComboId(remaining[0]?.id || null);
          setConfirmState(null);
          if (cleanupError) notifyError(`Combo deleted, but strategy cleanup failed: ${cleanupError}`);
          else notifySuccess("Combo deleted");
        } catch (error) {
          notifyError(error.message || "Failed to delete combo");
          setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
        }
      }
    });
  };

  const handleBulkDelete = () => {
    if (selectedCombos.length === 0) return;
    const count = selectedCombos.length;
    setConfirmState({
      title: "Delete Selected Combos",
      message: `Delete ${count} selected combo${count === 1 ? "" : "s"}? This cannot be undone.`,
      confirmText: "Delete",
      variant: "danger",
      onConfirm: async () => {
        setConfirmState((prev) => prev ? { ...prev, loading: true } : null);
        setBulkBusy(true);
        try {
          const ids = selectedCombos.map((combo) => combo.id);
          const results = await Promise.allSettled(ids.map((id) => fetch(`/api/combos/${id}`, { method: "DELETE" })));
          const successfulIds = ids.filter((id, index) => results[index].status === "fulfilled" && results[index].value.ok);
          const failedIds = ids.filter((id) => !successfulIds.includes(id));
          const successfulNames = selectedCombos.filter((combo) => successfulIds.includes(combo.id)).map((combo) => combo.name);
          let cleanupError = "";
          if (successfulNames.length > 0) {
            try {
              await persistComboStrategies(pruneStrategiesForNames(successfulNames));
            } catch (error) {
              cleanupError = error.message;
            }
          }

          const successfulSet = new Set(successfulIds);
          const remaining = combos.filter((combo) => !successfulSet.has(combo.id));
          setCombos(remaining);
          setSelectedIds(failedIds);
          setSelectionMode(failedIds.length > 0);
          if (selectedComboId && successfulSet.has(selectedComboId)) setSelectedComboId(remaining[0]?.id || null);
          setConfirmState(null);

          if (failedIds.length > 0) {
            notifyInfo(`${successfulIds.length} deleted; ${failedIds.length} failed and remain selected`);
          } else {
            notifySuccess(`${successfulIds.length} combo${successfulIds.length === 1 ? "" : "s"} deleted`);
          }
          if (cleanupError) notifyError(`Deleted combos, but strategy cleanup failed: ${cleanupError}`);
        } catch (error) {
          notifyError(error.message || "Failed to delete selected combos");
          setConfirmState((prev) => prev ? { ...prev, loading: false } : null);
        } finally {
          setBulkBusy(false);
        }
      },
    });
  };

  const handleBulkSetStrategy = async (strategy) => {
    if (selectedCombos.length === 0 || !strategy) return;
    setBulkBusy(true);
    try {
      const updated = { ...comboStrategies };
      for (const combo of selectedCombos) {
        const next = { ...(updated[combo.name] || {}), fallbackStrategy: strategy };
        const hasExtraSettings = Object.keys(next).some((key) => key !== "fallbackStrategy");
        if (strategy === comboDefaultStrategy && !hasExtraSettings) delete updated[combo.name];
        else updated[combo.name] = next;
      }
      await persistComboStrategies(updated);
      notifySuccess(`Strategy updated for ${selectedCombos.length} combo${selectedCombos.length === 1 ? "" : "s"}`);
    } catch (error) {
      notifyError(error.message || "Failed to update strategy for selected combos");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSelectCombo = (id) => {
    if (id === selectedComboId) return;
    const select = () => {
      setEditorDirty(false);
      setSelectedComboId(id);
      setConfirmState(null);
    };
    if (editorDirty) {
      setConfirmState({
        title: "Discard unsaved changes?",
        message: "Switching combos will discard the current draft.",
        confirmText: "Discard & switch",
        onConfirm: select,
      });
      return;
    }
    select();
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  if (loadError && combos.length === 0) {
    return (
      <Card className="mx-auto flex max-w-xl flex-col items-center gap-3 py-10 text-center">
        <span className="material-symbols-outlined text-[32px] text-red-500">cloud_off</span>
        <h1 className="text-lg font-semibold text-text-main">Couldn’t load combos</h1>
        <p className="text-sm text-text-muted">{loadError}</p>
        <Button icon="refresh" onClick={() => { setLoading(true); fetchData(); }}>Try again</Button>
      </Card>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-5 px-1 sm:px-0">
      <PageHeader
        title="Model combos"
        description="One endpoint for your models. Provider recovery rules stay inherited."
        icon="layers"
        actions={[
          <Select
            key="preset-source"
            aria-label="Generate combo presets"
            options={PRESET_OPTIONS}
            value=""
            placeholder={presetLoading ? "Generating…" : "Generate presets"}
            disabled={!!presetLoading}
            onChange={(event) => {
              if (event.target.value) handleGeneratePresets(event.target.value);
            }}
            className="w-full sm:w-40"
            selectClassName="h-9 py-0 text-xs shadow-none"
          />,
          <Button key="create-combo" icon="add" onClick={() => setShowCreateModal(true)} className="w-full whitespace-nowrap sm:w-auto">
            Create combo
          </Button>,
        ]}
      />

      {loadError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/5 px-4 py-3 text-xs text-red-600 dark:text-red-400">
          <span>{loadError}</span>
          <Button size="sm" variant="ghost" icon="refresh" onClick={fetchData}>Retry</Button>
        </div>
      )}

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[330px_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-3" aria-label="Combo list">
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-[18px] text-text-muted">search</span>
              <Input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search name or model…"
                aria-label="Search combos"
                className="w-full"
                inputClassName="h-10 bg-surface pl-10 pr-9 shadow-none"
              />
              {searchQuery && (
                <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-text-muted hover:bg-surface-2 hover:text-text-main">
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              )}
            </div>
            {combos.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant={selectionMode ? "secondary" : "outline"}
                icon={selectionMode ? "close" : "checklist"}
                onClick={() => selectionMode ? clearSelection() : setSelectionMode(true)}
                className="h-10 shrink-0 px-3"
                aria-pressed={selectionMode}
              >
                {selectionMode ? "Done" : "Select"}
              </Button>
            )}
          </div>

          {combos.length > 0 && (
            <div className="flex items-center justify-between px-1 text-xs text-text-muted">
              <span>{normalizedQuery ? `${filteredCombos.length} of ${combos.length}` : combos.length} combo{combos.length === 1 ? "" : "s"}</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-emerald-500" />Provider rules inherited</span>
            </div>
          )}

          {selectionMode && combos.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-brand-500/20 bg-brand-500/[0.04] p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-text-main">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={(element) => { if (element) element.indeterminate = someSelected && !allSelected; }}
                    onChange={toggleSelectAll}
                    className="size-4 rounded border-border bg-surface text-brand-500 focus:ring-brand-500/30"
                  />
                  {someSelected ? `${selectedIds.length} selected` : "Select all"}
                </label>
                {someSelected && <button type="button" onClick={clearSelection} className="text-xs text-text-muted hover:text-text-main">Clear</button>}
              </div>
              {someSelected && (
                <div className="flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
                  <Select
                    aria-label="Set strategy for selected combos"
                    options={STRATEGY_OPTIONS}
                    value=""
                    placeholder="Set strategy…"
                    disabled={bulkBusy}
                    onChange={(event) => { if (event.target.value) handleBulkSetStrategy(event.target.value); }}
                    className="min-w-0 flex-1"
                    selectClassName="h-8 py-0 text-xs"
                  />
                  <Button size="sm" variant="danger" icon="delete" disabled={bulkBusy} loading={bulkBusy} onClick={handleBulkDelete} className="shrink-0 whitespace-nowrap">
                    Delete ({selectedIds.length})
                  </Button>
                </div>
              )}
            </div>
          )}

          {combos.length === 0 ? (
            <Card padding="lg" className="flex min-w-0 flex-col items-center justify-center gap-3 border-dashed py-10 text-center shadow-none">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-500/10 text-brand-500">
                <span className="material-symbols-outlined text-[26px]">layers</span>
              </div>
              <div>
                <h2 className="font-semibold text-text-main">Create your first combo</h2>
                <p className="mt-1 text-sm text-text-muted">Group models behind one simple API model name.</p>
              </div>
              <Button icon="add" onClick={() => setShowCreateModal(true)}>Create combo</Button>
            </Card>
          ) : filteredCombos.length === 0 ? (
            <Card padding="sm" className="py-8 text-center shadow-none">
              <p className="font-medium text-text-main">No results for “{searchQuery.trim()}”</p>
              <p className="mt-1 text-sm text-text-muted">Try another combo or model name.</p>
              <Button variant="ghost" size="sm" onClick={() => setSearchQuery("")} className="mt-3">Clear search</Button>
            </Card>
          ) : (
            <div className="flex min-w-0 flex-col gap-2 lg:max-h-[calc(100vh-18rem)] lg:overflow-y-auto lg:pr-1">
              {filteredCombos.map((combo) => (
                <ComboListCard
                  key={combo.id}
                  combo={combo}
                  active={selectedComboId === combo.id}
                  selectionMode={selectionMode}
                  bulkSelected={selectedIdSet.has(combo.id)}
                  onSelect={() => selectionMode ? toggleSelect(combo.id) : handleSelectCombo(combo.id)}
                  onToggleSelect={() => toggleSelect(combo.id)}
                  strategy={comboStrategies[combo.name] || {}}
                  defaultStrategy={comboDefaultStrategy}
                />
              ))}
            </div>
          )}
        </aside>

        {combos.length > 0 && (
        <main className="min-w-0">
          {selectedCombo ? (
            <ComboEditor
              key={`${selectedCombo.id}-${selectedCombo.updatedAt}-${JSON.stringify(comboStrategies[selectedCombo.name] || {})}-${JSON.stringify(capacityAdapter)}-${comboStickyLimit}-${comboDefaultStrategy}`}
              combo={selectedCombo}
              tab={activeTab}
              usagePeriod={usagePeriod}
              onUsagePeriodChange={handleUsagePeriodChange}
              setTab={handleEditorTabChange}
              strategy={comboStrategies[selectedCombo.name] || {}}
              defaultStrategy={comboDefaultStrategy}
              capacityAdapter={capacityAdapter}
              stickyLimit={comboStickyLimit}
              usage={usageByCombo.get(selectedCombo.id) || EMPTY_USAGE}
              usageLoading={usageLoading}
              usageLoaded={usageStats !== null}
              usageError={usageError}
              onRetryUsage={fetchUsage}
              getCaps={getCaps}
              activeProviders={activeProviders}
              onSave={handleSaveEditor}
              onDirtyChange={setEditorDirty}
              onEdit={() => setEditingCombo(selectedCombo)}
              onDelete={() => handleDelete(selectedCombo.id)}
              copied={copied === `combo-${selectedCombo.id}`}
              onCopy={() => copy(selectedCombo.name, `combo-${selectedCombo.id}`)}
            />
          ) : (
            <Card padding="sm" className="flex min-w-0 flex-col items-center justify-center gap-3 py-10">
              <div className="flex size-16 items-center justify-center rounded-full bg-brand-500/10 text-brand-500">
                <span className="material-symbols-outlined text-[28px]">layers</span>
              </div>
              <p className="text-text-main font-medium mb-1">Select a combo</p>
              <p className="text-sm text-text-muted text-center">Pick a combo from the list to edit models, routing policy, capability fallback, and usage.</p>
            </Card>
          )}
        </main>
        )}
      </div>

      {/* Create Modal */}
      {showCreateModal && (
        <ComboFormModal
          key="create"
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSave={handleCreate}
          activeProviders={activeProviders}
        />
      )}

      {editingCombo && (
        <ComboFormModal
          key={editingCombo.id}
          isOpen={!!editingCombo}
          combo={editingCombo}
          onClose={() => setEditingCombo(null)}
          onSave={(data) => handleUpdate(editingCombo.id, data)}
          activeProviders={activeProviders}
        />
      )}

      {/* Confirm (delete / generate presets) */}
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => !confirmState?.loading && setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        confirmText={confirmState?.confirmText || "Confirm"}
        variant={confirmState?.variant || "danger"}
        loading={!!confirmState?.loading}
      />
    </div>
  );
}

// routerModel may be a legacy string or an ordered list — normalize to an ordered list.
function normalizeRouterModels(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return list.map((m) => String(m || "").trim()).filter(Boolean);
}

function getRouterModelStatus(routerModel, activeProviders) {
  const effective = normalizeRouterModels(routerModel);
  const first = effective[0] || "oc/jev-1.13-free";
  const slashIdx = first.indexOf("/");
  const prefix = slashIdx !== -1 ? first.slice(0, slashIdx) : first;
  const providerId = resolveProviderId(prefix);
  const providerDef = AI_PROVIDERS[providerId];
  const isNoAuth = !!providerDef?.noAuth;

  if (isNoAuth) {
    return { ready: true, label: "Ready (Free)", providerId };
  }

  const isConnected = (activeProviders || []).some((c) => c.provider === providerId && c.isActive !== false);
  if (isConnected) {
    return { ready: true, label: "Connected", providerId };
  }

  return { ready: false, label: "Not configured", providerId };
}

function formatLastUsage(value) {
  if (!value) return "Never used";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Never used";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function ComboListCard({ combo, active, selectionMode, bulkSelected, onSelect, onToggleSelect, strategy = {}, defaultStrategy }) {
  const currentStrategy = strategy.fallbackStrategy || defaultStrategy || "fallback";
  const models = Array.isArray(combo.models) ? combo.models : [];
  const enabled = combo.enabled !== false && models.length > 0;

  return (
    <Card
      padding="none"
      className={cn(
        "group overflow-hidden shadow-none transition-[border-color,background-color,box-shadow]",
        "hover:border-brand-500/35 hover:shadow-soft",
        active && !selectionMode && "border-brand-500/45 bg-brand-500/[0.035] ring-1 ring-brand-500/15",
        bulkSelected && selectionMode && "border-brand-500/45 bg-brand-500/[0.04]",
        !enabled && "opacity-65"
      )}
    >
      <div className="flex min-w-0 items-center">
        {selectionMode && (
          <label className="flex shrink-0 cursor-pointer items-center pl-3" onClick={(event) => event.stopPropagation()}>
            <input
              type="checkbox"
              checked={bulkSelected}
              onChange={onToggleSelect}
              className="size-4 rounded border-border bg-surface text-brand-500 focus:ring-brand-500/30"
              aria-label={`Select ${combo.name}`}
            />
          </label>
        )}
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selectionMode ? bulkSelected : active}
          className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left"
        >
          <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", active && !selectionMode ? "bg-brand-500 text-white" : "bg-brand-500/10 text-brand-500")}>
            <span className="material-symbols-outlined text-[18px]">layers</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <code className="truncate font-mono text-[13px] font-semibold text-text-main">{combo.name}</code>
              <span className={cn("size-1.5 shrink-0 rounded-full", enabled ? "bg-emerald-500" : "bg-text-subtle")} title={enabled ? "Ready" : "No models"} />
            </span>
            <span className="mt-0.5 block truncate font-mono text-[10px] text-text-muted">{models[0] || "No models configured"}</span>
            <span className="mt-1.5 flex items-center gap-1.5 text-[10px] text-text-muted">
              <span>{STRATEGY_LABELS[currentStrategy] || currentStrategy}</span>
              {!strategy.fallbackStrategy && <span title="Inherited from the global combo default">· default</span>}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">{models.length}</span>
            <span className="material-symbols-outlined text-[16px] text-text-subtle transition-transform group-hover:translate-x-0.5">{selectionMode && bulkSelected ? "check_circle" : "chevron_right"}</span>
          </span>
        </button>
      </div>
    </Card>
  );
}

const EDITOR_TABS = [
  { value: "models", label: "Models", icon: "layers" },
  { value: "routing", label: "Routing", icon: "route" },
  { value: "capacity", label: "Global adapters", icon: "conversion_path" },
  { value: "usage", label: "Usage", icon: "analytics" },
];

const USAGE_PERIODS = [
  { value: "today", label: "1day" },
  { value: "7d", label: "7day" },
  { value: "30d", label: "1 luna" },
  { value: "all", label: "toate" },
];

function strategySnapshot(strategy = {}, defaultStrategy = "fallback") {
  const { fallbackStrategy = defaultStrategy, ...rest } = strategy;
  return { fallbackStrategy, ...rest };
}

function RoutingPreview({ strategy, models }) {
  const current = strategy.fallbackStrategy || "fallback";
  const routerModels = normalizeRouterModels(strategy.routerModel);
  const routerFallback = routerModels.length > 0 ? routerModels : ["oc/jev-1.13-free"];
  const labels = current === "smart"
    ? [...routerFallback, ...models]
    : current === "fusion"
      ? [...models, strategy.judgeModel || models[0] || "Auto judge"]
      : models;
  const title = current === "smart" ? "Router selects" : current === "fusion" ? "Panel then judge" : current === "round-robin" ? "Rotation order" : "Fallback chain";

  return (
    <div className="combo-routing-preview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-brand-500">
          <span className="material-symbols-outlined text-[18px]">route</span>
          {title}
        </div>
        <span className="combo-preview-label">CONFIGURATION PREVIEW</span>
      </div>
      <div className="combo-routing-track">
        <div className="combo-routing-node is-source"><span className="material-symbols-outlined">login</span><span>Request</span></div>
        {labels.length === 0 ? (
          <span className="px-3 text-xs text-text-muted">Add models to build this chain.</span>
        ) : labels.map((model, index) => (
          <span key={`${model}-${index}`} className="contents">
            <span className="combo-routing-edge" aria-hidden="true" />
            <span className={cn("combo-routing-node", current === "smart" && index === 0 && "is-decision", current === "fusion" && index === labels.length - 1 && "is-decision")} title={model}>
              <span className="combo-routing-index">{index + 1}</span>
              <code>{model}</code>
            </span>
          </span>
        ))}
        <span className="combo-routing-edge" aria-hidden="true" />
        <div className="combo-routing-node is-source"><span className="material-symbols-outlined">logout</span><span>Response</span></div>
      </div>
      <p className="mt-3 border-t border-brand-500/10 pt-2 text-[10px] leading-relaxed text-text-muted">
        Each candidate uses its Provider connection rotation and same-provider recovery before the combo advances. This is a configuration preview, not a live trace.
      </p>
    </div>
  );
}

function ComboEditor({ combo, tab, setTab, strategy, defaultStrategy, capacityAdapter, stickyLimit, usage, usageLoading, usageLoaded, usageError, onRetryUsage, usagePeriod, onUsagePeriodChange, getCaps, activeProviders, onSave, onDirtyChange, onEdit, onDelete, copied, onCopy }) {
  const [models, setModels] = useState(combo.models || []);
  const [draftStrategy, setDraftStrategy] = useState(() => {
    const normalized = { fallbackStrategy: strategy.fallbackStrategy || defaultStrategy || "fallback", ...strategy };
    if (normalized.routerModel !== undefined) {
      const list = normalizeRouterModels(normalized.routerModel);
      if (list.length === 0) delete normalized.routerModel;
      else normalized.routerModel = list;
    }
    return normalized;
  });
  const [draftCapacity, setDraftCapacity] = useState(capacityAdapter);
  const [draftStickyLimit, setDraftStickyLimit] = useState(stickyLimit);
  const [showModelSelect, setShowModelSelect] = useState(false);
  const [showJudgeSelect, setShowJudgeSelect] = useState(false);
  const [showRouterSelect, setShowRouterSelect] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const modelItems = models.map((model, index) => ({ uid: `item-${index}`, model }));
  const currentStrategy = draftStrategy.fallbackStrategy || defaultStrategy || "fallback";
  const usagePeriodLabel = USAGE_PERIODS.find((item) => item.value === usagePeriod)?.label || "";
  const routerModels = normalizeRouterModels(draftStrategy.routerModel);
  const routerStatus = getRouterModelStatus(routerModels, activeProviders);
  const updateRouterModels = (next) => setDraftStrategy((prev) => ({ ...prev, routerModel: next }));
  const toggleRouterModel = (model) => {
    const value = model?.value || model?.name || (typeof model === "string" ? model : null);
    if (!value) return;
    const list = normalizeRouterModels(draftStrategy.routerModel);
    updateRouterModels(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };
  const moveRouterModel = (index, delta) => {
    const list = [...routerModels];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    updateRouterModels(list);
  };
  const dirty = JSON.stringify(models) !== JSON.stringify(combo.models)
    || JSON.stringify(strategySnapshot(draftStrategy, defaultStrategy)) !== JSON.stringify(strategySnapshot(strategy, defaultStrategy))
    || JSON.stringify(draftCapacity) !== JSON.stringify(capacityAdapter)
    || Number(draftStickyLimit) !== Number(stickyLimit);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = modelItems.findIndex((item) => item.uid === active.id);
    const newIndex = modelItems.findIndex((item) => item.uid === over.id);
    if (oldIndex !== -1 && newIndex !== -1) setModels((prev) => arrayMove(prev, oldIndex, newIndex));
  };

  const handleAddModel = (model) => {
    const value = model?.value || model?.name || model;
    if (value && !models.includes(value)) setModels((prev) => [...prev, value]);
  };

  const handleDeselectModel = (model) => {
    const value = model?.value || model?.name || model;
    setModels((prev) => prev.filter((model) => model !== value));
  };

  const handleMoveModel = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    setModels((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const strategyToSave = { ...draftStrategy };
      if (Array.isArray(strategyToSave.routerModel)) {
        const list = normalizeRouterModels(strategyToSave.routerModel);
        if (list.length === 0) delete strategyToSave.routerModel;
        else strategyToSave.routerModel = list;
      }
      const saved = await onSave({
        models,
        strategy: strategyToSave,
        capacity: draftCapacity,
        stickyLimit: draftStickyLimit,
      });
      if (!saved) setSaveError("Save failed. Review fields and try again.");
    } catch {
      setSaveError("Save failed. Review fields and try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setModels(combo.models || []);
    setDraftStrategy(() => {
      const normalized = { fallbackStrategy: strategy.fallbackStrategy || defaultStrategy || "fallback", ...strategy };
      delete normalized.routerModel;
      const resetRouter = normalizeRouterModels(strategy.routerModel);
      if (resetRouter.length > 0) normalized.routerModel = resetRouter;
      return normalized;
    });
    setDraftCapacity(capacityAdapter);
    setDraftStickyLimit(stickyLimit);
    setSaveError("");
  };

  return (
    <Card padding="none" className="min-w-0 overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border-subtle bg-surface-2/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-mono text-lg font-semibold tracking-tight text-text-main">{combo.name}</h2>
            <StatusBadge status={models.length > 0 ? "ready" : "disabled"} label={models.length > 0 ? "Ready" : "No models"} size="sm" />
          </div>
          <p className="mt-1 text-xs text-text-muted">Combo endpoint · provider recovery and limits inherited</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" icon={copied ? "check" : "content_copy"} onClick={onCopy} aria-label={copied ? `Copied ${combo.name}` : `Copy name ${combo.name}`}>
            {copied ? "Copied" : "Copy name"}
          </Button>
          <Button variant="outline" size="sm" icon="edit" onClick={onEdit} className="whitespace-nowrap">Edit details</Button>
          <button type="button" onClick={onDelete} aria-label={`Delete ${combo.name}`} title="Delete combo" className="inline-flex size-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-500">
            <span className="material-symbols-outlined text-[18px]">delete</span>
          </button>
        </div>
      </div>

      <div className="border-b border-border-subtle bg-surface p-3">
        <PageTabs
          tabs={EDITOR_TABS.map((item) => ({ id: item.value, label: item.label, icon: item.icon }))}
          value={tab}
          onChange={setTab}
          ariaLabel="Combo editor sections"
        />
      </div>

      <div id="combo-editor-panel" role="tabpanel" aria-label="Combo editor panel" className="min-w-0 p-4 sm:p-5">
        {tab === "models" && (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-semibold text-text-main">Combo candidates</h3>
                <p className="mt-0.5 text-xs text-text-muted">Set the outer order. Each model keeps its Provider limits and recovery rules.</p>
              </div>
              <Button size="sm" icon="add" onClick={() => setShowModelSelect(true)} className="whitespace-nowrap">
                Add model
              </Button>
            </div>

            {models.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface-2/50 py-10 text-center">
                <span className="material-symbols-outlined text-[28px] text-text-muted">layers</span>
                <p className="text-sm font-medium text-text-main">No models in this chain</p>
                <p className="text-xs text-text-muted">Add at least one model to enable routing.</p>
              </div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} modifiers={[restrictToVerticalAxis, restrictToParentElement]}>
                <SortableContext items={modelItems.map((item) => item.uid)} strategy={verticalListSortingStrategy}>
                  <div className="flex min-w-0 flex-col gap-2">
                    {modelItems.map(({ uid, model }, index) => (
                      <ModelItem
                        key={`${model}-${index}`}
                        id={uid}
                        index={index}
                        model={model}
                        isFirst={index === 0}
                        isLast={index === modelItems.length - 1}
                        onEdit={(value) => setModels((prev) => prev.map((item, itemIndex) => itemIndex === index ? value : item))}
                        onMoveUp={() => handleMoveModel(index, -1)}
                        onMoveDown={() => handleMoveModel(index, 1)}
                        onRemove={() => setModels((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            )}

            <RoutingPreview strategy={draftStrategy} models={models} />
          </div>
        )}

        {tab === "routing" && (
          <div className="flex min-w-0 flex-col gap-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-text-main">Combo strategy</h3>
                <p className="mt-0.5 text-xs text-text-muted">Choose only how the outer candidates are selected.</p>
              </div>
              <Badge variant={strategy.fallbackStrategy ? "primary" : "secondary"} size="sm">
                {strategy.fallbackStrategy ? "Combo override" : "Inherited default"}
              </Badge>
            </div>
            <div className="flex items-start gap-2 rounded-xl border border-blue-500/15 bg-blue-500/[0.045] p-3 text-xs text-text-muted">
              <span className="material-symbols-outlined shrink-0 text-[17px] text-blue-500">account_tree</span>
              <p className="leading-relaxed">
                Provider account rotation, rate limits and same-provider recovery run first. Manage those rules in <Link href="/dashboard/providers" className="font-semibold text-brand-500 hover:underline">Providers</Link>, not here.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {STRATEGY_CARDS.map((option) => {
                const active = currentStrategy === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setDraftStrategy((prev) => ({ ...prev, fallbackStrategy: option.value }))}
                    className={cn(
                      "flex min-w-0 items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                      active
                        ? "border-brand-500/50 bg-brand-500/[0.05] ring-1 ring-brand-500/20"
                        : "border-border-subtle bg-surface hover:border-brand-500/30 hover:bg-surface-2"
                    )}
                  >
                    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", active ? "bg-brand-500 text-white" : "bg-surface-3 text-text-muted")}>
                      <span className="material-symbols-outlined text-[18px]">{option.icon}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-text-main">{option.label}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-text-muted">{option.description}</span>
                    </span>
                    {active && <span className="material-symbols-outlined mt-1 text-[18px] text-brand-500">check_circle</span>}
                  </button>
                );
              })}
            </div>

            {currentStrategy === "smart" && (
              <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-2 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-text-main">System One routers</p>
                    <p className="mt-0.5 text-xs text-text-muted">Router picks the best chain member. Failover runs top → bottom until one answers.</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge status={routerStatus.ready ? "ready" : "error"} label={routerStatus.label} size="sm" />
                    {!routerStatus.ready && (
                      <Link href={`/dashboard/media-providers/systemone/${routerStatus.providerId}`} className="text-[11px] font-semibold text-brand-500 hover:underline">
                        Configure
                      </Link>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  {routerModels.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-text-muted">
                      No router selected — defaults to <code className="font-mono text-[11px]">oc/jev-1.13-free</code>.
                    </p>
                  ) : (
                    routerModels.map((m, i) => {
                      const itemStatus = getRouterModelStatus([m], activeProviders);
                      return (
                        <div key={m} className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1.5">
                          <span className="w-4 text-center text-[10px] font-bold text-text-muted">{i + 1}</span>
                          <span
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              itemStatus.ready ? "bg-emerald-500" : "bg-amber-500",
                            )}
                            title={itemStatus.label}
                          />
                          <span className="material-symbols-outlined shrink-0 text-[16px] text-brand-500">psychology</span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text-main">{m}</span>
                          <button type="button" onClick={() => moveRouterModel(i, -1)} disabled={i === 0} className="rounded p-1 text-text-muted hover:bg-black/5 hover:text-text-main disabled:opacity-30 dark:hover:bg-white/5" aria-label={`Move ${m} up`}>
                            <span className="material-symbols-outlined text-[16px]">keyboard_arrow_up</span>
                          </button>
                          <button type="button" onClick={() => moveRouterModel(i, 1)} disabled={i === routerModels.length - 1} className="rounded p-1 text-text-muted hover:bg-black/5 hover:text-text-main disabled:opacity-30 dark:hover:bg-white/5" aria-label={`Move ${m} down`}>
                            <span className="material-symbols-outlined text-[16px]">keyboard_arrow_down</span>
                          </button>
                          <button type="button" onClick={() => toggleRouterModel(m)} className="rounded p-1 text-text-muted hover:bg-red-500/10 hover:text-red-500" aria-label={`Remove ${m}`}>
                            <span className="material-symbols-outlined text-[16px]">close</span>
                          </button>
                        </div>
                      );
                    })
                  )}
                  <button
                    type="button"
                    onClick={() => setShowRouterSelect(true)}
                    className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-lg border border-dashed border-brand-500/40 px-2 py-1.5 text-[11px] font-medium text-brand-500 hover:border-brand-500/70 hover:bg-brand-500/5"
                  >
                    <span className="material-symbols-outlined text-[14px]">add</span>
                    Add router model
                  </button>
                </div>
                <div className="flex flex-col gap-3 border-t border-border-subtle pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-text-main">Session policy</p>
                    <p className="mt-0.5 text-xs text-text-muted">{getPolicyBadgeLabel(draftStrategy)}</p>
                  </div>
                  <Button variant="outline" size="sm" icon="tune" onClick={() => setShowPolicyModal(true)}>
                    Configure policy
                  </Button>
                </div>
              </div>
            )}

            {currentStrategy === "fusion" && (
              <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-text-main">Judge model</p>
                  <p className="mt-0.5 text-xs text-text-muted">Synthesizes answers from full model panel.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowJudgeSelect(true)}
                  className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-text-main hover:border-brand-500/40"
                >
                  <span className="material-symbols-outlined text-[16px]">gavel</span>
                  <span className="truncate">{draftStrategy.judgeModel || `Auto — ${models[0] || "first model"}`}</span>
                </button>
              </div>
            )}

            <RoutingPreview strategy={draftStrategy} models={models} />

            {currentStrategy === "round-robin" && (
              <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-text-main">Sticky limit</p>
                    <Badge variant="secondary" size="sm">Global · all combos</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted">Calls per model before round-robin rotation.</p>
                </div>
                <Input
                  type="number"
                  min="1"
                  max="100"
                  value={draftStickyLimit}
                  onChange={(event) => setDraftStickyLimit(event.target.value)}
                  className="w-24"
                  aria-label="Global sticky round-robin limit"
                />
              </div>
            )}
          </div>
        )}

        {tab === "capacity" && (
          <CapacityAdapterSection
            capacityAdapter={draftCapacity}
            onChange={setDraftCapacity}
            activeProviders={activeProviders}
            getCaps={getCaps}
          />
        )}

        {tab === "usage" && (
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-text-main">Usage</h3>
                <p className="mt-0.5 text-xs text-text-muted">Activity recorded for {combo.name}.</p>
              </div>
              {usageLoaded && <Button size="sm" variant="ghost" icon="refresh" onClick={onRetryUsage} loading={usageLoading}>Refresh</Button>}
            </div>
            <PageTabs
              value={usagePeriod}
              onChange={onUsagePeriodChange}
              ariaLabel="Usage period"
              tabs={USAGE_PERIODS.map((item) => ({ id: item.value, label: item.label }))}
            />
            {usageError ? (
              <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4">
                <p className="text-sm text-red-600 dark:text-red-400">{usageError}</p>
                <Button size="sm" variant="outline" icon="refresh" onClick={onRetryUsage} loading={usageLoading}>Try again</Button>
              </div>
            ) : !usageLoaded || usageLoading ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Loading usage statistics">
                {[0, 1, 2, 3].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-surface-2" />)}
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <StatTileCard label="Requests" value={usage.requests.toLocaleString()} hint={usagePeriodLabel} icon="monitoring" color="primary" />
                  <StatTileCard label="Total tokens" value={(usage.promptTokens + usage.completionTokens).toLocaleString()} hint={`${usage.promptTokens.toLocaleString()} input`} icon="token" color="info" />
                  <StatTileCard label="Cost" value={`$${usage.cost.toFixed(4)}`} hint={usagePeriodLabel} icon="payments" color="success" />
                  <StatTileCard label="Last usage" value={usage.lastUsed ? formatLastUsage(usage.lastUsed) : "Never"} hint="Most recent request" icon="schedule" color="warning" />
                </div>
                <StatProgressCard
                  label="Output token share"
                  value={(usage.promptTokens + usage.completionTokens).toLocaleString()}
                  percent={usage.promptTokens + usage.completionTokens > 0 ? Math.round((usage.completionTokens / (usage.promptTokens + usage.completionTokens)) * 100) : 0}
                  trend="flat"
                  color="primary"
                  icon="query_stats"
                />
                <div className="rounded-xl border border-border-subtle bg-surface-2 p-4">
                  <p className="text-sm font-semibold text-text-main">Activity summary</p>
                  <p className="mt-1 text-xs text-text-muted">
                    {usage.requests > 0
                      ? `${usage.requests.toLocaleString()} requests processed with ${usage.completionTokens.toLocaleString()} output tokens.`
                      : "No usage has been recorded for this combo."}
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 z-10 flex flex-col gap-2 border-t border-border-subtle bg-surface/95 px-4 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-text-main">{dirty ? "Unsaved changes" : "All changes saved"}</p>
          <p className="truncate text-[11px] text-text-muted">{saveError || "Review tabs, then save when ready."}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {dirty && <Button variant="ghost" icon="restart_alt" onClick={handleReset} disabled={saving} className="whitespace-nowrap">Reset</Button>}
          <Button icon="save" onClick={handleSave} disabled={!dirty} loading={saving} className="whitespace-nowrap">
            Save changes
          </Button>
        </div>
      </div>

      {showModelSelect && (
        <ModelSelectModal
          isOpen={showModelSelect}
          onClose={() => setShowModelSelect(false)}
          onSelect={handleAddModel}
          onDeselect={handleDeselectModel}
          activeProviders={activeProviders}
          title="Add Model to Combo"
          addedModelValues={models}
          closeOnSelect={false}
        />
      )}
      {showJudgeSelect && (
        <ModelSelectModal
          isOpen={showJudgeSelect}
          onClose={() => setShowJudgeSelect(false)}
          onSelect={(model) => {
            setDraftStrategy((prev) => ({ ...prev, judgeModel: model?.value || "" }));
            setShowJudgeSelect(false);
          }}
          activeProviders={activeProviders}
          title="Select Judge Model"
          addedModelValues={draftStrategy.judgeModel ? [draftStrategy.judgeModel] : []}
          closeOnSelect
        />
      )}
      {showRouterSelect && (
        <ModelSelectModal
          isOpen={showRouterSelect}
          onClose={() => setShowRouterSelect(false)}
          onSelect={toggleRouterModel}
          onDeselect={toggleRouterModel}
          activeProviders={activeProviders}
          title="System One Router Models (order = failover order)"
          kindFilter="systemone"
          addedModelValues={routerModels}
          closeOnSelect={false}
        />
      )}
      {showPolicyModal && (
        <SmartPolicyModal
          isOpen={showPolicyModal}
          onClose={() => setShowPolicyModal(false)}
          comboName={combo.name}
          currentPolicy={draftStrategy.smartPolicy || (draftStrategy.sessionSticky === false ? "per-turn" : "smart")}
          currentThreshold={draftStrategy.confidenceThreshold ?? 80}
          onSave={(patch) => setDraftStrategy((prev) => ({ ...prev, ...patch }))}
        />
      )}
    </Card>
  );
}

function CapacityAdapterSection({ capacityAdapter, onChange, activeProviders, getCaps }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-text-main">Global capability adapters</h3>
          <p className="mt-0.5 text-xs text-text-muted">Shared by every combo and direct model call. Route unsupported media to a compatible pool.</p>
        </div>
        <Badge variant="secondary" size="sm">All requests</Badge>
      </div>
      <div className="flex flex-col gap-3">
        {CAPACITY_ADAPTER_CAPS.map((cap) => (
          <CapacityAdapterCap
            key={cap.key}
            cap={cap}
            entry={capacityAdapter[cap.key] || EMPTY_CAP_ENTRY}
            onChange={(entry) => onChange({ ...capacityAdapter, [cap.key]: entry })}
            activeProviders={activeProviders}
            getCaps={getCaps}
          />
        ))}
      </div>
    </div>
  );
}

function CapacityAdapterCap({ cap, entry, onChange, activeProviders, getCaps }) {
  const [showModelSelect, setShowModelSelect] = useState(false);
  const { enabled, roundRobin, models } = entry;

  const patch = (p) => onChange({ ...entry, ...p });

  const handleAdd = (model) => {
    const value = model?.value || model?.name || model;
    if (!value || models.includes(value)) return;
    patch({ models: [...models, value] });
  };

  const handleDeselect = (model) => {
    const value = model?.value || model?.name || model;
    const next = models.filter((m) => m !== value);
    patch({ models: next.length === 0 ? [DEFAULT_FALLBACK_MODEL] : next });
  };

  const handleRemove = (index) => {
    const next = models.filter((_, i) => i !== index);
    patch({ models: next.length === 0 ? [DEFAULT_FALLBACK_MODEL] : next });
  };

  const handleMove = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    const next = [...models];
    [next[index], next[target]] = [next[target], next[index]];
    patch({ models: next });
  };

  return (
    <Card padding="sm" className={cn("bg-surface-2 shadow-none", !enabled && "opacity-60")}>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Toggle
            checked={enabled}
            onChange={(value) => patch({ enabled: value })}
            aria-label={`Enable ${cap.label} adapter`}
          />
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
            <span className="material-symbols-outlined text-[18px]">{cap.icon}</span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-main">{cap.label}</p>
            <p className="mt-0.5 text-xs text-text-muted">{cap.desc}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-text-muted">
            <Toggle
              checked={roundRobin}
              onChange={(value) => patch({ roundRobin: value })}
              disabled={!enabled}
              aria-label={`Round-robin ${cap.label} adapter`}
            />
            Round
          </label>
          <Button
            icon="add"
            variant="ghost"
            size="sm"
            onClick={() => setShowModelSelect(true)}
            disabled={!enabled}
            title={`Add ${cap.label} model`}
          >
            Add
          </Button>
        </div>
      </div>

      {models.length === 0 ? (
        <div className="mt-3 rounded-lg border border-dashed border-border bg-surface px-3 py-4 text-center text-xs text-text-muted">
          No models in pool. Fallback: <code className="font-mono text-text-main">{DEFAULT_FALLBACK_MODEL}</code>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {models.map((model, index) => (
            <div key={`${model}-${index}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-border-subtle bg-surface px-2.5 py-2">
              <span className="w-5 shrink-0 text-[10px] font-semibold text-text-muted">#{index + 1}</span>
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-text-main">{model}</code>
              <CapacityBadges caps={getCaps?.(model)} />
              {model === DEFAULT_FALLBACK_MODEL && <Badge variant="success" size="sm">Default</Badge>}
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => handleMove(index, -1)}
                  disabled={!enabled || index === 0}
                  className="rounded p-1 text-text-muted transition-colors hover:bg-surface-2 hover:text-brand-500 disabled:cursor-not-allowed disabled:opacity-20"
                  title="Move up"
                  aria-label={`Move ${model} up`}
                >
                  <span className="material-symbols-outlined text-[16px]">arrow_upward</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleMove(index, 1)}
                  disabled={!enabled || index === models.length - 1}
                  className="rounded p-1 text-text-muted transition-colors hover:bg-surface-2 hover:text-brand-500 disabled:cursor-not-allowed disabled:opacity-20"
                  title="Move down"
                  aria-label={`Move ${model} down`}
                >
                  <span className="material-symbols-outlined text-[16px]">arrow_downward</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRemove(index)}
                  disabled={!enabled}
                  className="rounded p-1 text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-20"
                  title="Remove model"
                  aria-label={`Remove ${model}`}
                >
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showModelSelect && (
        <ModelSelectModal
          isOpen={showModelSelect}
          onClose={() => setShowModelSelect(false)}
          onSelect={handleAdd}
          onDeselect={handleDeselect}
          activeProviders={activeProviders}
          title={`Add ${cap.label} Model`}
          addedModelValues={models}
          capFilter={cap.key}
          closeOnSelect={false}
        />
      )}
    </Card>
  );
}

function ModelItem({ id, index, model, isFirst, isLast, onEdit, onMoveUp, onMoveDown, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    // no transition — prevents the CSS settle animation fighting React's re-render on drop
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 999 : undefined,
  };
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(model);
  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== model) onEdit(trimmed);
    else setDraft(model);
    setEditing(false);
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") commit();
    if (e.key === "Escape") { setDraft(model); setEditing(false); }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group flex min-w-0 items-center gap-2 rounded-xl border border-border-subtle bg-surface-2 px-3 py-2 transition-colors hover:border-brand-500/30 hover:bg-surface-3",
        isDragging && "shadow-lg ring-1 ring-brand-500/30"
      )}
    >
      <button
        {...attributes}
        {...listeners}
        type="button"
        className="shrink-0 cursor-grab touch-none rounded p-1 text-text-muted hover:bg-surface hover:text-brand-500 active:cursor-grabbing"
        title="Drag to reorder"
        aria-label={`Reorder ${model}`}
      >
        <span className="material-symbols-outlined text-[18px]">drag_indicator</span>
      </button>

      {/* Index badge */}
      <span className="text-[10px] font-medium text-text-muted w-3 text-center shrink-0">{index + 1}</span>

      {/* Inline editable model value */}
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 rounded-lg border border-brand-500/40 bg-surface px-2 py-1 font-mono text-xs text-text-main outline-none"
        />
      ) : (
        <button
          type="button"
          className="min-w-0 flex-1 cursor-text truncate rounded-lg px-2 py-1 text-left font-mono text-xs text-text-main hover:bg-surface-3"
          onClick={() => setEditing(true)}
          title="Click to edit"
          aria-label={`Edit model ${model}`}
        >
          {model}
        </button>
      )}

      {/* Priority arrows */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={isFirst}
          aria-label={`Move ${model} up`}
          className={`rounded p-1 ${isFirst ? "cursor-not-allowed text-text-muted/20" : "text-text-muted hover:bg-surface-3 hover:text-brand-500"}`}
          title="Move up"
        >
          <span className="material-symbols-outlined text-[12px]">arrow_upward</span>
        </button>
        <button
          type="button"
          onClick={onMoveDown}
          disabled={isLast}
          aria-label={`Move ${model} down`}
          className={`rounded p-1 ${isLast ? "cursor-not-allowed text-text-muted/20" : "text-text-muted hover:bg-surface-3 hover:text-brand-500"}`}
          title="Move down"
        >
          <span className="material-symbols-outlined text-[12px]">arrow_downward</span>
        </button>
      </div>

      {/* Remove */}
      <button
        type="button"
        onClick={onRemove}
        className="p-0.5 hover:bg-red-500/10 rounded text-text-muted hover:text-red-500 transition-all"
        title="Remove"
        aria-label={`Remove ${model}`}
      >
        <span className="material-symbols-outlined text-[12px]">close</span>
      </button>
    </div>
  );
}
