"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, DataTable, StatusBadge, Toggle } from "@/shared/components";

function parseLog(line, index) {
  const parts = String(line).split(" | ");
  if (parts.length < 7) return null;
  const status = parts[6];
  return {
    id: `${parts[0]}-${parts[1]}-${index}`,
    timestamp: parts[0],
    model: parts[1],
    provider: parts[2],
    account: parts[3],
    input: parts[4],
    output: parts[5],
    status,
    pending: status.includes("PENDING"),
    failed: status.includes("FAILED"),
    success: status.includes("OK"),
  };
}

export default function RequestLogger() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const fetchLogs = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const response = await fetch("/api/usage/request-logs", { cache: "no-store" });
      if (response.ok) setLogs(await response.json());
    } catch (error) {
      console.error("Failed to fetch logs:", error);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => fetchLogs(), 0);
    return () => clearTimeout(initial);
  }, [fetchLogs]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const interval = setInterval(() => fetchLogs(false), 3000);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchLogs]);

  const rows = useMemo(() => logs.map(parseLog).filter(Boolean), [logs]);
  const columns = [
    { key: "timestamp", label: "Date / time", render: (row) => <span className="whitespace-nowrap font-mono text-[10px] text-text-muted">{row.timestamp}</span> },
    { key: "model", label: "Model", render: (row) => <code className="block max-w-[240px] truncate text-[10px] text-text-main" title={row.model}>{row.model}</code> },
    { key: "provider", label: "Provider", render: (row) => <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] uppercase text-text-muted">{row.provider}</span> },
    { key: "account", label: "Account", render: (row) => <span className="block max-w-[170px] truncate text-[10px] text-text-muted" title={row.account}>{row.account}</span> },
    { key: "input", label: "In", className: "text-right", render: (row) => <span className="font-mono text-[10px] text-brand-400">{row.input}</span> },
    { key: "output", label: "Out", className: "text-right", render: (row) => <span className="font-mono text-[10px] text-emerald-400">{row.output}</span> },
    { key: "status", label: "Status", render: (row) => <StatusBadge status={row.failed ? "error" : row.success ? "ready" : "stale"} label={row.status} /> },
  ];

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="request-logs-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="request-logs-title" className="text-sm font-semibold text-text-main">Request logs</h2>
          <p className="mt-1 text-[10px] text-text-muted">Persisted request history, refreshed from the usage database.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
            <Toggle size="sm" checked={autoRefresh} onChange={setAutoRefresh} title="Toggle automatic refresh" />
            Auto-refresh · 3s
          </label>
          <Button size="sm" variant="secondary" icon="refresh" onClick={() => fetchLogs()} loading={loading && rows.length > 0}>Refresh</Button>
        </div>
      </div>
      <DataTable
        caption="Request usage logs"
        columns={columns}
        rows={rows}
        rowKey="id"
        loading={loading && !rows.length}
        emptyIcon="receipt_long"
        emptyTitle="No logs recorded yet"
        emptyDescription="Send a request through HydraROUTER to populate the persisted request log."
      />
    </section>
  );
}
