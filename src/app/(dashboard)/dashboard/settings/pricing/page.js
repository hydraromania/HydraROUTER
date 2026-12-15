"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Card from "@/shared/components/Card";
import PricingModal from "@/shared/components/PricingModal";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { Button, DataTable, Input, PageHeader, StatTileCard, StatusBadge } from "@/shared/components";

const RATE_FIELDS = [
  { key: "input", label: "Input" },
  { key: "output", label: "Output" },
  { key: "cached", label: "Cached" },
  { key: "reasoning", label: "Reasoning" },
  { key: "cache_creation", label: "Cache creation" },
];

function formatRate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `$${number.toFixed(2)}` : "—";
}

export default function PricingSettingsPage() {
  const [showModal, setShowModal] = useState(false);
  const [currentPricing, setCurrentPricing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [expandedProvider, setExpandedProvider] = useState(null);

  const loadPricing = useCallback(async () => {
    try {
      const response = await fetch("/api/pricing", { cache: "no-store" });
      if (response.ok) setCurrentPricing(await response.json());
    } catch (error) {
      console.error("Failed to load pricing:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(loadPricing, 0);
    return () => clearTimeout(initial);
  }, [loadPricing]);

  const modelCount = useMemo(() => {
    if (!currentPricing) return 0;
    return Object.values(currentPricing).reduce((sum, models) => sum + Object.keys(models).length, 0);
  }, [currentPricing]);

  const providers = useMemo(() => {
    if (!currentPricing) return [];
    return Object.entries(currentPricing).map(([provider, models]) => ({
      id: provider,
      provider,
      models: Object.entries(models).map(([model, rates]) => ({ id: model, model, rates })),
    })).sort((a, b) => b.models.length - a.models.length);
  }, [currentPricing]);

  const filteredProviders = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return providers;
    return providers.map((item) => {
      const providerMatches = item.provider.toLowerCase().includes(term);
      const models = providerMatches ? item.models : item.models.filter((model) => model.model.toLowerCase().includes(term));
      return { ...item, models };
    }).filter((item) => item.models.length > 0);
  }, [providers, search]);

  const columns = [
    {
      key: "provider",
      label: "Provider",
      render: (row) => (
        <div className="flex min-w-[180px] items-center gap-2.5">
          <ProviderIcon providerId={row.provider} alt="" size={26} className="rounded-lg" fallbackText={row.provider.slice(0, 2).toUpperCase()} />
          <div><div className="text-[11px] font-semibold text-text-main">{row.provider}</div><div className="mt-0.5 font-mono text-[9px] text-text-subtle">$/1M tokens</div></div>
        </div>
      ),
    },
    { key: "models", label: "Models", className: "text-right", render: (row) => <span className="font-mono text-[11px] text-text-main">{row.models.length}</span> },
    {
      key: "coverage",
      label: "Coverage",
      className: "text-right",
      render: (row) => {
        const share = modelCount ? Math.round((row.models.length / modelCount) * 100) : 0;
        return <div className="inline-flex items-center gap-2"><div className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-cyan-400 transition-[width] duration-300" style={{ width: `${share}%` }} /></div><span className="w-8 font-mono text-[10px] text-text-muted">{share}%</span></div>;
      },
    },
    {
      key: "actions",
      label: "Rates",
      className: "text-right",
      render: (row) => <span className="inline-flex items-center gap-1 text-[10px] font-medium text-brand-500">{expandedProvider === row.provider ? "Hide" : "View"}<span className={`material-symbols-outlined text-[15px] transition-transform ${expandedProvider === row.provider ? "rotate-180" : ""}`}>expand_more</span></span>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <PageHeader
        title="Pricing"
        description="Rates used for cost tracking and usage analytics"
        icon="payments"
        status={loading ? "stale" : modelCount ? "active" : "needs setup"}
        actions={
          <>
            <Link href="/dashboard/profile?tab=general"><Button variant="secondary" icon="settings">Settings</Button></Link>
            <Button icon="edit" onClick={() => setShowModal(true)}>Edit pricing</Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTileCard label="Total models" value={loading ? "…" : String(modelCount)} hint="Models with configured rates" color="primary" icon="model_training" />
        <StatTileCard label="Providers" value={loading ? "…" : String(providers.length)} hint="Sources with pricing data" color="info" icon="hub" />
        <StatTileCard label="Cost tracking" value={loading ? "…" : "Active"} hint="Input, output and cached rates" color="success" icon="check_circle" />
      </div>

      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-semibold text-text-main">Pricing by provider</h2><p className="mt-1 text-xs text-text-muted">Expand a provider to inspect every model rate.</p></div>
          <div className="w-full sm:w-72"><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search provider or model…" icon="search" aria-label="Search pricing" /></div>
        </div>
        <DataTable
          caption="Provider pricing coverage"
          columns={columns}
          rows={filteredProviders}
          rowKey="provider"
          loading={loading}
          expandedRowKey={expandedProvider}
          onRowClick={(row) => setExpandedProvider((current) => current === row.provider ? null : row.provider)}
          renderExpanded={(row) => (
            <div className="overflow-x-auto p-3">
              <table className="w-full min-w-[680px] border-collapse text-left text-[10px]">
                <thead><tr className="text-text-subtle"><th className="p-2 font-semibold">Model</th>{RATE_FIELDS.map((field) => <th key={field.key} className="p-2 text-right font-semibold">{field.label}</th>)}</tr></thead>
                <tbody>{row.models.map((model) => (
                  <tr key={model.id} className="border-t border-border-subtle">
                    <td className="max-w-[280px] truncate p-2 font-mono text-text-main" title={model.model}>{model.model}</td>
                    {RATE_FIELDS.map((field) => <td key={field.key} className="p-2 text-right font-mono text-text-muted">{formatRate(model.rates?.[field.key])}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          emptyIcon="payments"
          emptyTitle={providers.length ? "No pricing matches" : "No pricing data available"}
          emptyDescription={providers.length ? "Try another provider or model name." : "Open Edit pricing to configure model rates."}
        />
      </section>

      <Card padding="sm">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2">
            <div className="flex items-center gap-2"><span className="material-symbols-outlined text-[18px] text-brand-500">info</span><h2 className="text-sm font-semibold text-text-main">How pricing works</h2></div>
            <span className="material-symbols-outlined text-[18px] text-text-subtle transition-transform group-open:rotate-180">expand_more</span>
          </summary>
          <div className="mt-4 grid gap-3 text-xs leading-relaxed text-text-muted md:grid-cols-2">
            <p><strong className="text-text-main">Cost calculation:</strong> input tokens × input rate + output tokens × output rate + cached tokens × cached rate, using dollars per million tokens.</p>
            <p><strong className="text-text-main">Fallbacks:</strong> reasoning uses the output rate when absent; cache creation falls back to the input rate. Custom rates override defaults.</p>
          </div>
        </details>
      </Card>

      <div className="flex items-center gap-2 text-xs text-text-muted"><StatusBadge status="active" label="Cost tracking enabled" /><span>Usage analytics and quota estimates use these rates.</span></div>

      {showModal ? <PricingModal isOpen={showModal} onClose={() => setShowModal(false)} onSave={loadPricing} /> : null}
    </div>
  );
}
