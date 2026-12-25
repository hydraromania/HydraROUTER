"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { Badge, Button, Card, DataTable, Drawer, PageTabs, Pagination, StatusBadge } from "@/shared/components";
import useDashboardData from "@/app/(dashboard)/dashboard/command-center/useDashboardData";
import {
  flattenMonitoringSnapshot,
  formatClock,
  formatDuration,
  formatRequestModel,
  getRequestTone,
} from "@/app/(dashboard)/dashboard/command-center/dashboardUtils";

function tokenValue(detail, key) {
  return Number(detail?.tokens?.[key]) || 0;
}

const HISTORY_PAGE_SIZE = 50;

function historyStatus(detail) {
  const raw = String(detail?.status ?? "").trim();
  const status = raw.toLowerCase();
  const code = Number.parseInt(status, 10);
  if (Number.isFinite(code)) return code >= 400
    ? { status: "error", label: `Error ${code}` }
    : { status: "ok", label: "OK" };
  if (["ok", "success", "completed", "done", "finished"].includes(status)) return { status: "ok", label: "OK" };
  if (["error", "failed", "failure", "aborted", "canceled", "cancelled", "timeout", "rate_limit"].includes(status)) return { status: "error", label: "Error" };
  return { status: "stale", label: raw || "Unknown" };
}

export default function ProviderActivity({ providerId }) {
  const [view, setView] = useState("live");
  const [history, setHistory] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const pageRef = useRef(1);
  const loadSeqRef = useRef(0);
  const { snapshot, connection, serverNow } = useDashboardData();
  const requests = useMemo(() => flattenMonitoringSnapshot(snapshot), [snapshot]);
  const liveRequests = useMemo(
    () => requests.filter((request) => request.provider === providerId).sort((a, b) => (b.startTime || 0) - (a.startTime || 0)),
    [requests, providerId],
  );

  const loadHistory = useCallback(async (page = pageRef.current, { silent = false } = {}) => {
    const targetPage = Math.max(1, Number(page) || 1);
    const seq = ++loadSeqRef.current;
    try {
      if (!silent) setLoading(true);
      const response = await fetch(`/api/usage/request-details?provider=${encodeURIComponent(providerId)}&page=${targetPage}&pageSize=${HISTORY_PAGE_SIZE}`, { cache: "no-store" });
      const data = await response.json();
      if (seq !== loadSeqRef.current) return;
      if (!response.ok) throw new Error(data.error || "Failed to load provider activity");
      pageRef.current = data.pagination?.page || targetPage;
      setHistory(data.details || []);
      setPagination(data.pagination || null);
      setError("");
    } catch (loadError) {
      if (seq === loadSeqRef.current) setError(loadError.message || "Failed to load provider activity");
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    pageRef.current = 1;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadHistory(1);
    const refresh = setInterval(() => loadHistory(pageRef.current, { silent: true }), 60000);
    return () => clearInterval(refresh);
  }, [loadHistory]);

  const handlePageChange = useCallback((page) => {
    if (pagination && page >= 1 && page <= pagination.totalPages) {
      loadHistory(page);
    }
  }, [pagination, loadHistory]);

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [serverNow]);

  const liveColumns = [
    { key: "received", label: "Received", render: (request) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{formatClock(request.startTime)}</span> },
    { key: "key", label: "API key", render: (request) => <div className="max-w-[150px]"><div className="truncate text-[10px] text-text-main">{request.keyName}</div><div className="truncate font-mono text-[9px] text-text-subtle">{request.maskedKey || "local"}</div></div> },
    { key: "model", label: "Requested → routed", render: (request) => <div className="max-w-[320px]"><div className="truncate font-mono text-[10px] text-text-muted">{request.clientModel || "—"}</div><div className="mt-0.5 truncate font-mono text-[10px] text-brand-400">{formatRequestModel(request)}</div></div> },
    { key: "status", label: "Status", render: (request) => request.status === "error" || request.error ? <StatusBadge status="error" label="Error" /> : request.status === "completed" || request.endTime ? <StatusBadge status="ok" label="OK" /> : <span className="text-[10px] text-text-muted">In progress</span> },
    { key: "stage", label: "Stage", render: (request) => { const tone = getRequestTone(request, now); return <span className="inline-flex items-center gap-1 text-[10px]" style={{ color: tone.color }}><span className="material-symbols-outlined text-[14px]">{tone.icon}</span>{tone.label}</span>; } },
    { key: "elapsed", label: "Elapsed", className: "text-right", render: (request) => <span className="font-mono text-[10px] text-text-muted">{formatDuration((request.endTime || now) - request.startTime)}</span> },
    { key: "actions", label: "", className: "text-right", render: (request) => <Button size="xs" variant="ghost" icon="timeline" onClick={(event) => { event.stopPropagation(); setSelected({ type: "live", data: request }); }}>Inspect</Button> },
  ];

  const historyColumns = [
    { key: "timestamp", label: "Timestamp", render: (detail) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{detail.timestamp ? new Date(detail.timestamp).toLocaleString() : "—"}</span> },
    { key: "model", label: "Model", render: (detail) => <code className="block max-w-[260px] truncate text-[10px] text-text-main" title={detail.model}>{detail.model || "—"}</code> },
    { key: "status", label: "Status", render: (detail) => { const state = historyStatus(detail); return <StatusBadge status={state.status} label={state.label} />; } },
    { key: "tokens", label: "Input / output", className: "text-right", render: (detail) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{tokenValue(detail, "prompt_tokens").toLocaleString()} / {tokenValue(detail, "completion_tokens").toLocaleString()}</span> },
    { key: "cached", label: "Cached", className: "text-right", render: (detail) => <span className="font-mono text-[10px] text-text-muted">{tokenValue(detail, "cached_tokens").toLocaleString()}</span> },
    { key: "latency", label: "TTFT / total", className: "text-right", render: (detail) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{formatDuration(detail.latency?.ttft)} / {formatDuration(detail.latency?.total)}</span> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTabs
          value={view}
          onChange={setView}
          ariaLabel="Provider activity views"
          tabs={[
            { id: "live", label: "Live monitor", icon: "sensors", count: liveRequests.length },
            { id: "history", label: "Persistent history", icon: "history", count: pagination?.totalItems ?? history.length },
          ]}
        />
        <div className="flex items-center gap-2">
          <Badge variant={connection === "live" ? "success" : "warning"} size="sm" dot>{connection}</Badge>
          {view === "history" ? <Button size="sm" variant="secondary" icon="refresh" onClick={() => loadHistory()}>Refresh</Button> : null}
        </div>
      </div>

      {view === "live" ? (
        <DataTable
          caption={`Live requests for ${providerId}`}
          columns={liveColumns}
          rows={liveRequests}
          rowKey="id"
          onRowClick={(request) => setSelected({ type: "live", data: request })}
          emptyIcon="sensors_off"
          emptyTitle="No live requests"
          emptyDescription="Requests remain in the live monitor briefly after completion. Persistent history remains available in the other tab."
        />
      ) : (
        <>
          {error ? <div role="alert" className="rounded-xl border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs text-red-500">{error}</div> : null}
          <DataTable
            caption={`Persistent request history for ${providerId}`}
            columns={historyColumns}
            rows={history}
            rowKey={(detail, index) => detail.id || `${detail.timestamp}-${index}`}
            loading={loading}
            onRowClick={(detail) => setSelected({ type: "history", data: detail })}
            emptyIcon="history"
            emptyTitle="No persistent request details"
            emptyDescription="Enable observability and send a request through this provider to populate the history."
          />
          {pagination && pagination.totalItems > 0 && (
            <div className="flex items-center justify-between gap-2">
              <Pagination
                currentPage={pagination.page}
                pageSize={pagination.pageSize}
                totalItems={pagination.totalItems}
                onPageChange={handlePageChange}
              />
              <span className="shrink-0 pr-2 text-xs text-text-muted">{HISTORY_PAGE_SIZE}/page</span>
            </div>
          )}
          <p className="text-[9px] text-text-subtle">Payloads are redacted by the API. Historical entries without a retained trace show metadata only.</p>
        </>
      )}

      <Drawer isOpen={!!selected} onClose={() => setSelected(null)} title={selected?.type === "live" ? "Live request" : "Request details"} width="lg">
        {selected?.type === "live" ? (
          <div className="flex flex-col gap-5">
            <div className="rounded-xl border border-brand-500/20 bg-brand-500/5 p-4">
              <p className="text-xs text-text-muted">Requested model</p>
              <code className="mt-1 block break-all text-sm text-text-main">{selected.data.clientModel || "—"}</code>
              <p className="mt-4 text-xs text-text-muted">Routed model</p>
              <code className="mt-1 block break-all text-sm text-brand-400">{formatRequestModel(selected.data)}</code>
            </div>
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail label="Request ID" value={selected.data.id} mono />
              <Detail label="API key" value={selected.data.keyName} />
              <Detail label="Provider" value={selected.data.provider} />
              <Detail label="Started" value={formatClock(selected.data.startTime)} />
              <Detail label="Elapsed" value={formatDuration((selected.data.endTime || now) - selected.data.startTime)} />
              <Detail label="Error" value={selected.data.error || "None"} />
            </dl>
            <Card.Section className="text-xs leading-relaxed text-text-muted">
              Open the Command Center to inspect the retained decision trace and synchronize the 2D/3D replay. If the trace has expired, only monitor milestones are available.
            </Card.Section>
            <Link href={`/dashboard?request=${encodeURIComponent(selected.data.id)}`} className="inline-flex">
              <Button icon="3d_rotation">Open in digital twin</Button>
            </Link>
          </div>
        ) : selected ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            <Detail label="Request ID" value={selected.data.id} mono />
            <Detail label="Timestamp" value={selected.data.timestamp ? new Date(selected.data.timestamp).toLocaleString() : "—"} />
            <Detail label="Model" value={selected.data.model} mono />
            <Detail label="Provider" value={selected.data.provider || providerId} />
            <Detail label="Status" value={historyStatus(selected.data).label} />
            <Detail label="Connection ID" value={selected.data.connectionId || "—"} mono />
            <Detail label="Input tokens" value={tokenValue(selected.data, "prompt_tokens").toLocaleString()} />
            <Detail label="Output tokens" value={tokenValue(selected.data, "completion_tokens").toLocaleString()} />
            <Detail label="Cached tokens" value={tokenValue(selected.data, "cached_tokens").toLocaleString()} />
            <Detail label="TTFT" value={formatDuration(selected.data.latency?.ttft)} />
            <Detail label="Total latency" value={formatDuration(selected.data.latency?.total)} />
            <Detail label="Payload" value="Redacted by the API" />
          </dl>
        ) : null}
      </Drawer>
    </div>
  );
}

function Detail({ label, value, mono = false }) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-2/60 p-3">
      <dt className="text-[9px] font-semibold uppercase tracking-wider text-text-subtle">{label}</dt>
      <dd className={`mt-1 break-words text-xs text-text-main ${mono ? "font-mono" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
