"use client";

import Link from "next/link";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { formatCompact, formatCost, formatDuration } from "./dashboardUtils";

const STATUS = {
  active: { label: "Active", className: "text-emerald-400 bg-emerald-500/10" },
  ready: { label: "Ready", className: "text-sky-400 bg-sky-500/10" },
  degraded: { label: "Degraded", className: "text-amber-400 bg-amber-500/10" },
};

export default function ProviderHealthTable({ health, selectedProvider, onSelectProvider }) {
  return (
    <section className="command-panel overflow-hidden" aria-labelledby="provider-health-title">
      <div className="command-panel-header">
        <div>
          <h2 id="provider-health-title" className="text-sm font-semibold text-text-main">Provider health</h2>
          <p className="mt-1 text-[10px] text-text-muted">Today · latency from the latest request details</p>
        </div>
        <Link href="/dashboard/quota" className="command-link">Quota <span className="material-symbols-outlined">arrow_outward</span></Link>
      </div>
      <div className="max-h-[330px] overflow-auto">
        {health.length ? (
          <table className="command-table unstyled-table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Provider</th>
                <th>State</th>
                <th className="text-right">Live</th>
                <th className="text-right">Success</th>
                <th className="text-right">p95</th>
                <th className="text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {health.map((provider) => {
                const status = STATUS[provider.status] || STATUS.ready;
                return (
                  <tr key={provider.provider} className={cn("cursor-pointer", selectedProvider === provider.provider && "is-selected")} onClick={() => onSelectProvider(provider.provider)}>
                    <td>
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ProviderIcon providerId={provider.provider} alt="" size={24} className="shrink-0 rounded-md" fallbackText={provider.name.slice(0, 2).toUpperCase()} />
                        <div className="min-w-0">
                          <div className="max-w-[160px] truncate text-[11px] font-medium text-text-main">{provider.name}</div>
                          <div className="mt-0.5 text-[9px] text-text-subtle">{formatCompact(provider.requests)} requests · {formatCompact(provider.tokens)} tokens</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`inline-flex rounded-full px-2 py-0.5 text-[9px] font-medium ${status.className}`}>{status.label}</span></td>
                    <td className="text-right font-mono text-[10px] text-text-main">{provider.active || "—"}</td>
                    <td className="text-right font-mono text-[10px] text-text-muted">{provider.successRate === null ? "—" : `${provider.successRate.toFixed(0)}%`}</td>
                    <td className="text-right font-mono text-[10px] text-text-muted">{provider.p95 ? formatDuration(provider.p95) : "—"}</td>
                    <td className="text-right font-mono text-[10px] text-text-muted">{formatCost(provider.cost)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="flex min-h-[210px] flex-col items-center justify-center p-6 text-center">
            <span className="material-symbols-outlined text-[30px] text-text-subtle">dns</span>
            <p className="mt-2 text-xs text-text-muted">Provider health appears after the first connection.</p>
            <Link href="/dashboard/providers" className="command-link mt-3">Connect provider <span className="material-symbols-outlined">arrow_outward</span></Link>
          </div>
        )}
      </div>
    </section>
  );
}
