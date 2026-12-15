"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Button, DataTable, StatusBadge, Toggle } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import useDashboardData from "@/app/(dashboard)/dashboard/command-center/useDashboardData";
import {
  buildProviderHealth,
  flattenMonitoringSnapshot,
  formatCost,
  formatDuration,
} from "@/app/(dashboard)/dashboard/command-center/dashboardUtils";

function fleetStatus(stats) {
  if (stats.allDisabled) return { status: "disabled", label: "Disabled" };
  if (!stats.total) return { status: "ready", label: "Ready" };
  if (stats.connected > 0 && stats.error > 0) return { status: "degraded", label: "Degraded" };
  if (stats.error > 0) return { status: "error", label: "Error" };
  if (stats.connected > 0) return { status: "ready", label: "Ready" };
  return { status: "stale", label: "Unknown" };
}

export default function ProviderFleetTable({
  connections,
  providerNodes,
  getProviderStats,
  onToggle,
  onTest,
  modelCount,
  searchQuery,
  statusFilter,
}) {
  const router = useRouter();
  const { snapshot, stats: usageStats, history, connection, lastMessageAt } = useDashboardData();
  const requests = useMemo(() => flattenMonitoringSnapshot(snapshot), [snapshot]);
  const healthRows = useMemo(
    () => buildProviderHealth(connections, requests, usageStats, history),
    [connections, requests, usageStats, history],
  );
  const healthById = useMemo(() => new Map(healthRows.map((row) => [row.provider, row])), [healthRows]);

  const rows = useMemo(() => {
    const ids = new Set(connections.map((item) => item.provider).filter(Boolean));
    for (const [id, info] of Object.entries(AI_PROVIDERS)) {
      if (info?.noAuth && !info?.hidden && (info?.serviceKinds ?? ["llm"]).includes("llm")) ids.add(id);
    }

    return [...ids].map((id) => {
      const node = providerNodes.find((item) => item.id === id);
      const info = node || AI_PROVIDERS[id] || { id, name: id, textIcon: id.slice(0, 2).toUpperCase() };
      const providerConnections = connections.filter((item) => item.provider === id);
      const authTypes = [...new Set(providerConnections.map((item) => item.authType).filter(Boolean))];
      const providerStats = getProviderStats(id, authTypes);
      return {
        id: node?.id || info.id || id,
        providerId: id,
        name: node?.name || info.name || id,
        color: info.color,
        textIcon: info.textIcon,
        noAuth: !!info.noAuth,
        stats: providerStats,
        authTypes,
        connections: providerConnections,
        health: healthById.get(id),
      };
    }).filter((row) => {
      if (!row.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) return false;
      if (statusFilter === "active") return row.noAuth || (row.stats.total > 0 && !row.stats.allDisabled);
      if (statusFilter === "inactive") return row.stats.total > 0 && row.stats.allDisabled;
      if (statusFilter === "none") return false;
      return true;
    }).sort((a, b) => {
      const liveDelta = (b.health?.active || 0) - (a.health?.active || 0);
      if (liveDelta) return liveDelta;
      const errorDelta = b.stats.error - a.stats.error;
      return errorDelta || a.name.localeCompare(b.name);
    });
  }, [connections, providerNodes, getProviderStats, healthById, searchQuery, statusFilter]);

  const columns = [
    {
      key: "provider",
      label: "Provider",
      render: (row) => (
        <div className="flex min-w-[190px] items-center gap-2.5">
          <ProviderIcon
            providerId={row.providerId}
            alt=""
            size={28}
            className="shrink-0 rounded-lg"
            fallbackText={(row.textIcon || row.name.slice(0, 2)).toUpperCase()}
          />
          <div className="min-w-0">
            <div className="truncate text-[11px] font-semibold text-text-main">{row.name}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-text-subtle">
              <span className="truncate font-mono">{row.providerId}</span>
              {row.stats.errorCode ? <span className="text-red-400">· {row.stats.errorCode}</span> : null}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "status",
      label: "State",
      render: (row) => {
        const state = fleetStatus(row.stats);
        return <StatusBadge status={state.status} label={state.label} />;
      },
    },
    {
      key: "connections",
      label: "Connections",
      className: "text-right",
      render: (row) => (
        <div className="whitespace-nowrap font-mono text-[10px]">
          <span className="text-text-main">{row.stats.connected}/{row.stats.total}</span>
          {row.stats.error ? <span className="ml-1 text-red-400">· {row.stats.error} err</span> : null}
        </div>
      ),
    },
    {
      key: "live",
      label: "Live",
      className: "text-right",
      render: (row) => <span className="font-mono text-[10px] text-cyan-500 dark:text-cyan-300">{row.health?.active || "—"}</span>,
    },
    {
      key: "success",
      label: "Success",
      className: "text-right",
      render: (row) => <span className="font-mono text-[10px] text-text-muted">{row.health?.successRate == null ? "—" : `${row.health.successRate.toFixed(0)}%`}</span>,
    },
    {
      key: "p95",
      label: "p95",
      className: "text-right",
      render: (row) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{row.health?.p95 ? formatDuration(row.health.p95) : "—"}</span>,
    },
    {
      key: "cost",
      label: "Cost today",
      mobile: false,
      className: "text-right",
      render: (row) => <span className="font-mono text-[10px] text-text-muted">{row.health ? formatCost(row.health.cost) : "—"}</span>,
    },
    {
      key: "models",
      label: "Models",
      className: "text-right",
      render: (row) => <span className="font-mono text-[10px] text-text-muted">{modelCount(row.providerId)}</span>,
    },
    {
      key: "actions",
      label: "Actions",
      className: "text-right",
      render: (row) => (
        <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
          {row.stats.total ? (
            <Toggle
              size="sm"
              checked={!row.stats.allDisabled}
              onChange={(active) => onToggle(row.providerId, row.authTypes, active)}
              title={row.stats.allDisabled ? "Enable provider" : "Disable provider"}
            />
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            icon="science"
            title={`Test ${row.name}`}
            aria-label={`Test ${row.name}`}
            onClick={() => onTest(row.providerId)}
            disabled={!row.stats.total}
          />
          <Link
            href={`/dashboard/providers/${encodeURIComponent(row.providerId)}`}
            className="inline-flex size-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-surface-2 hover:text-brand-400"
            aria-label={`Configure ${row.name}`}
            title={`Configure ${row.name}`}
          >
            <span className="material-symbols-outlined text-[17px]">arrow_forward</span>
          </Link>
        </div>
      ),
    },
  ];

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="provider-fleet-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 id="provider-fleet-title" className="text-sm font-semibold text-text-main">Operational fleet</h2>
            <Badge variant={connection === "live" ? "success" : "warning"} size="sm" dot animate={connection === "live"}>
              {connection === "live" ? "LIVE" : connection.toUpperCase()}
            </Badge>
          </div>
          <p className="mt-1 text-[10px] text-text-muted">Real connection state, live requests and today&apos;s usage history.</p>
        </div>
        <span className="font-mono text-[9px] text-text-subtle">
          {rows.length} providers · updated {lastMessageAt ? new Date(lastMessageAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}
        </span>
      </div>
      <DataTable
        caption="Configured AI providers and their real operational metrics"
        columns={columns}
        rows={rows}
        rowKey="providerId"
        onRowClick={(row) => router.push(`/dashboard/providers/${encodeURIComponent(row.providerId)}`)}
        emptyIcon="dns"
        emptyTitle="No configured providers match"
        emptyDescription="Adjust the filters or add a provider from the catalog."
      />
      <p className="text-[9px] leading-relaxed text-text-subtle">
        Success and p95 use available request details from today. A dash means that historical telemetry is unavailable, not zero.
      </p>
    </section>
  );
}
