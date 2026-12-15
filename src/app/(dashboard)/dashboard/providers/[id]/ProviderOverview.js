"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Badge, Button, Card, StatTileCard, StatusBadge } from "@/shared/components";
import useDashboardData from "@/app/(dashboard)/dashboard/command-center/useDashboardData";
import {
  buildProviderHealth,
  flattenMonitoringSnapshot,
  formatCost,
  formatDuration,
  formatRequestModel,
  getRequestTone,
} from "@/app/(dashboard)/dashboard/command-center/dashboardUtils";

export default function ProviderOverview({
  providerId,
  connections,
  activeConnectionCount,
  activeModelCount,
  providerHealth,
  providerHealthLabel,
  providerStrategy,
  providerStickyLimit,
  isFreeNoAuth,
  onOpenActivity,
}) {
  const { snapshot, stats, history, connection } = useDashboardData();
  const requests = useMemo(() => flattenMonitoringSnapshot(snapshot), [snapshot]);
  const providerRequests = useMemo(() => requests.filter((request) => request.provider === providerId), [requests, providerId]);
  const health = useMemo(
    () => buildProviderHealth(connections, requests, stats, history).find((item) => item.provider === providerId),
    [connections, requests, stats, history, providerId],
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTileCard label="Live requests" value={String(health?.active || 0)} hint={connection === "live" ? "Real-time monitoring" : `Telemetry ${connection}`} icon="sensors" color="info" />
        <StatTileCard label="Success today" value={health?.successRate == null ? "—" : `${health.successRate.toFixed(0)}%`} hint={health?.successRate == null ? "No request details" : `${health.requests} requests recorded`} icon="task_alt" color="success" />
        <StatTileCard label="p95 latency" value={health?.p95 ? formatDuration(health.p95) : "—"} hint="From available request details" icon="speed" color="warning" />
        <StatTileCard label="Cost today" value={health ? formatCost(health.cost) : "—"} hint="Calculated from usage" icon="payments" color="primary" />
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        <Card>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-text-main">Routing capacity</h2>
              <p className="mt-1 text-xs text-text-muted">Current configuration and live provider signals.</p>
            </div>
            <StatusBadge status={providerHealth} label={providerHealthLabel} />
          </div>

          <div className="provider-capacity-flow" aria-label="Provider routing capacity">
            <div className="provider-capacity-node">
              <span className="material-symbols-outlined">link</span>
              <strong>{activeConnectionCount}/{connections.length}</strong>
              <span>active connections</span>
            </div>
            <span className="provider-capacity-edge" aria-hidden="true" />
            <div className="provider-capacity-node is-core">
              <span className="material-symbols-outlined">hub</span>
              <strong>{providerStrategy === "round-robin" ? "Round robin" : "Provider default"}</strong>
              <span>{providerStrategy === "round-robin" ? `sticky ${providerStickyLimit || 1}` : "routing strategy"}</span>
            </div>
            <span className="provider-capacity-edge" aria-hidden="true" />
            <div className="provider-capacity-node">
              <span className="material-symbols-outlined">model_training</span>
              <strong>{activeModelCount}</strong>
              <span>active models</span>
            </div>
          </div>

          <dl className="mt-4 grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-border-subtle bg-surface-2/60 p-3">
              <dt className="text-[9px] font-semibold uppercase tracking-wider text-text-subtle">Provider ID</dt>
              <dd className="mt-1 break-all font-mono text-[11px] text-text-main">{providerId}</dd>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface-2/60 p-3">
              <dt className="text-[9px] font-semibold uppercase tracking-wider text-text-subtle">Connections</dt>
              <dd className="mt-1 text-[11px] text-text-main">{connections.length || (isFreeNoAuth ? "No-auth" : "0")}</dd>
            </div>
            <div className="rounded-xl border border-border-subtle bg-surface-2/60 p-3">
              <dt className="text-[9px] font-semibold uppercase tracking-wider text-text-subtle">Requests today</dt>
              <dd className="mt-1 font-mono text-[11px] text-text-main">{health?.requests || 0}</dd>
            </div>
          </dl>
        </Card>

        <Card padding="none" className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-border-subtle p-4">
            <div>
              <h2 className="text-sm font-semibold text-text-main">Live activity</h2>
              <p className="mt-1 text-[10px] text-text-muted">Requests currently visible in the live monitor.</p>
            </div>
            <Badge variant={connection === "live" ? "success" : "warning"} size="sm" dot>{connection}</Badge>
          </div>
          <div className="max-h-[330px] overflow-y-auto">
            {providerRequests.length ? providerRequests.slice(0, 6).map((request) => {
              const tone = getRequestTone(request);
              return (
                <div key={request.id} className="border-b border-border-subtle px-4 py-3 last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[15px]" style={{ color: tone.color }}>{tone.icon}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-text-main">{formatRequestModel(request)}</span>
                    <span className="text-[9px]" style={{ color: tone.color }}>{tone.label}</span>
                  </div>
                  <div className="mt-1 truncate pl-6 font-mono text-[9px] text-text-subtle">{request.id} · {request.keyName}</div>
                </div>
              );
            }) : (
              <div className="flex min-h-[210px] flex-col items-center justify-center p-6 text-center">
                <span className="material-symbols-outlined text-[30px] text-text-subtle">sensors_off</span>
                <p className="mt-2 text-xs font-medium text-text-main">No live requests for this provider</p>
                <p className="mt-1 max-w-xs text-[10px] leading-relaxed text-text-muted">Send traffic through HydraROUTER or open the persistent activity history.</p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-border-subtle p-3">
            <Button size="sm" variant="secondary" icon="history" onClick={onOpenActivity}>Open activity</Button>
            <Link href="/dashboard" className="inline-flex items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-brand-500 hover:text-brand-400">
              <span className="material-symbols-outlined text-[15px]">3d_rotation</span>Live digital twin
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
