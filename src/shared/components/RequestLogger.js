"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, DataTable, Pagination, Toggle } from "@/shared/components";

import { getExitIpPresentation } from "@/app/(dashboard)/dashboard/command-center/dashboardUtils";

const PAGE_SIZE = 50;

const fmtNum = (n) => Number(n || 0).toLocaleString();
const fmtCost = (n) => {
  const v = Number(n || 0);
  if (!v) return "—";
  return `$${v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`;
};
const fmtTime = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value || "—";
  return d.toLocaleString(undefined, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
};
const fmtDuration = (ms) => {
  const v = Number(ms);
  if (!Number.isFinite(v) || v < 0) return "—";
  if (v < 1000) return `${Math.round(v)}ms`;
  if (v < 60000) return `${(v / 1000).toFixed(v < 10000 ? 1 : 0)}s`;
  return `${Math.floor(v / 60000)}m ${Math.round((v % 60000) / 1000)}s`;
};

function getStatusMeta(row) {
  const raw = String(row.status || "").trim();
  const s = raw.toLowerCase();
  const code = row.statusCode != null ? Number(row.statusCode) : null;
  const baseLabel = !raw ? "—" : s === "ok" ? "OK" : raw.charAt(0).toUpperCase() + raw.slice(1);
  const label = code && !s.includes(String(code)) ? `${baseLabel} ${code}` : baseLabel;

  if (/pending|active|queued|connecting|streaming|waiting|thinking/.test(s)) {
    return { variant: "warning", label };
  }
  if (
    s === "ok" || s === "success" || s === "completed" || s === "final" || s === "done" || s === "finished" ||
    /^2\d\d\b/.test(s) || /\bok\b/.test(s) || /^2\d\d$/.test(s) ||
    (code != null && code >= 200 && code < 400)
  ) {
    return { variant: "success", label };
  }
  if (
    s.includes("error") || s.includes("fail") || s.includes("cancel") || s.includes("timeout") ||
    /^[45]\d\d\b/.test(s) || (code != null && code >= 400)
  ) {
    return { variant: "error", label };
  }
  return { variant: "default", label };
}

export default function RequestLogger() {
  const [logs, setLogs] = useState([]);
  const [totalItems, setTotalItems] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const fetchLogs = useCallback(async (targetPage, showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const response = await fetch(`/api/usage/request-logs?page=${targetPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        const pagination = data?.pagination || {};
        setLogs(Array.isArray(data?.logs) ? data.logs : []);
        setTotalItems(Number(pagination.totalItems) || 0);
        if (pagination.page && pagination.page !== targetPage) setPage(pagination.page);
      }
    } catch (error) {
      console.error("Failed to fetch logs:", error);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => fetchLogs(page, true), 0);
    return () => clearTimeout(initial);
  }, [fetchLogs, page]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const interval = setInterval(() => fetchLogs(page, false), 3000);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchLogs, page]);

  const columns = [
    {
      key: "timestamp",
      label: "Received",
      render: (row) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{fmtTime(row.timestamp)}</span>,
    },
    {
      key: "apiKeyName",
      label: "API key",
      render: (row) => (
        <div className="max-w-[140px]">
          <div className="truncate text-[10px] font-medium text-text-main" title={row.apiKeyName || ""}>{row.apiKeyName || (row.apiKeyMasked ? "API Key" : "Local")}</div>
          {row.apiKeyMasked ? <div className="truncate font-mono text-[9px] text-text-muted">{row.apiKeyMasked}</div> : null}
        </div>
      ),
    },
    {
      key: "model",
      label: "Model",
      render: (row) => (
        <div className="min-w-0 max-w-[240px]">
          <code className="block truncate text-[10px] text-text-main" title={row.model}>{row.model}</code>
          {row.comboName ? (
            <span className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate rounded bg-brand-500/10 px-1.5 py-0.5 text-[9px] font-medium text-brand-600 dark:text-brand-300" title={`Combo: ${row.comboName}${row.strategy ? ` · ${row.strategy}` : ""}`}>
              <span className="material-symbols-outlined text-[11px]">layers</span>
              <span className="truncate">{row.comboName}{row.strategy ? ` · ${row.strategy}` : ""}</span>
            </span>
          ) : null}
          {row.failoverFrom ? <div className="mt-0.5 truncate text-[9px] text-text-muted">from {row.failoverFrom}</div> : null}
        </div>
      ),
    },
    {
      key: "provider",
      label: "Provider / Exit",
      render: (row) => {
        const exit = getExitIpPresentation(row);
        return (
          <div className="flex flex-col gap-1">
            <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] uppercase text-text-muted self-start">{row.provider}</span>
            {exit && (
              <span className="flex items-center gap-1 text-[9px] text-text-muted" title={exit.title}>
                <span className="material-symbols-outlined text-[12px]">{exit.via === "direct" ? "lan" : "vpn_lock"}</span>
                <span className="truncate max-w-[80px]">{exit.label}</span>
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "account",
      label: "Account",
      render: (row) => (
        <div className="max-w-[160px]">
          <span className="block truncate text-[10px] text-text-main font-medium" title={row.account}>{row.account}</span>
          {row.connectionId && (
            <div className="truncate font-mono text-[9px] text-text-muted opacity-70">
              {row.connectionId.slice(0, 8)}...
            </div>
          )}
        </div>
      ),
    },
    {
      key: "input",
      label: "In / Out",
      className: "text-right",
      render: (row) => (
        <div className="whitespace-nowrap font-mono text-[10px]">
          <div className="text-brand-400" title="Input tokens">
            {fmtNum(row.promptTokens)}↑
            {row.cachedTokens > 0 ? <span className="ml-1 text-[9px] text-text-muted">↻{fmtNum(row.cachedTokens)}</span> : null}
          </div>
          <div className="text-emerald-500" title="Output tokens">{fmtNum(row.completionTokens)}↓</div>
        </div>
      ),
    },
    {
      key: "latencyMs",
      label: "Latency",
      className: "text-right",
      render: (row) => (
        <div className="whitespace-nowrap font-mono text-[10px]">
          <div className="text-text-main">{fmtDuration(row.latencyMs)}</div>
          {row.ttftMs != null ? <div className="text-[9px] text-text-muted">TTFT {fmtDuration(row.ttftMs)}</div> : null}
        </div>
      ),
    },
    {
      key: "cost",
      label: "Cost",
      className: "text-right",
      render: (row) => <span className="whitespace-nowrap font-mono text-[10px] text-text-main">{fmtCost(row.cost)}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => {
        const meta = getStatusMeta(row);
        const title = [row.errorType, row.statusCode].filter(Boolean).join(" · ") || undefined;
        return <Badge variant={meta.variant} size="sm" dot title={title}>{meta.label}</Badge>;
      },
    },
  ];

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="request-logs-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="request-logs-title" className="text-sm font-semibold text-text-main">Request logs</h2>
          <p className="mt-1 text-[10px] text-text-muted">Persisted request history, refreshed from the usage database. 50 per page.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
            <Toggle size="sm" checked={autoRefresh} onChange={setAutoRefresh} title="Toggle automatic refresh" />
            Auto-refresh · 3s
          </label>
          <Button size="sm" variant="secondary" icon="refresh" onClick={() => fetchLogs(page)} loading={loading && logs.length > 0}>Refresh</Button>
        </div>
      </div>
      <DataTable
        caption="Request usage logs"
        columns={columns}
        rows={logs}
        rowKey="id"
        loading={loading && !logs.length}
        emptyIcon="receipt_long"
        emptyTitle="No logs recorded yet"
        emptyDescription="Send a request through HydraROUTER to populate the persisted request log."
      />
      {totalItems > 0 ? (
        <Pagination
          currentPage={page}
          pageSize={PAGE_SIZE}
          totalItems={totalItems}
          onPageChange={setPage}
        />
      ) : null}
    </section>
  );
}
