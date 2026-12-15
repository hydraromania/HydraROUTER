"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, Input, Modal, PageHeader, Select, StatusBadge } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { CONSOLE_LOG_CONFIG } from "@/shared/constants/config";
import { cn } from "@/shared/utils/cn";

const LEVELS = ["LOG", "INFO", "WARN", "ERROR", "DEBUG"];
const LEVEL_STYLES = {
  LOG: "border-slate-500/30 bg-slate-500/10 text-slate-400",
  INFO: "border-blue-500/30 bg-blue-500/10 text-blue-400",
  WARN: "border-amber-500/30 bg-amber-500/10 text-amber-400",
  ERROR: "border-red-500/30 bg-red-500/10 text-red-400",
  DEBUG: "border-purple-500/30 bg-purple-500/10 text-purple-400",
};
const REQUEST_ID_PATTERN = /(?:\brequestId\b|\brequest[-_ ]id\b|\breq_[a-z0-9_]+\b|\btraceId\b)\s*[:=]\s*["']?([a-z0-9_.:-]+)/i;
const PLAIN_REQUEST_ID_PATTERN = /\breq_[a-z0-9_]+\b/i;

function detectLevel(line) {
  const tag = line.match(/\[(LOG|INFO|WARN(?:ING)?|ERROR|DEBUG)\]/i)?.[1]?.toUpperCase();
  if (tag) return tag === "WARNING" ? "WARN" : tag;
  if (/\b(error|exception|failed|failure)\b/i.test(line)) return "ERROR";
  if (/\b(warn|warning)\b/i.test(line)) return "WARN";
  if (/\b(debug|trace)\b/i.test(line)) return "DEBUG";
  if (/\b(info|connected|completed)\b/i.test(line)) return "INFO";
  return "LOG";
}

function parseTimestamp(line, fallback) {
  const iso = line.match(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/);
  if (iso) {
    const parsed = new Date(iso[0].replace(" ", "T"));
    if (!Number.isNaN(parsed.getTime())) return parsed.getTime();
  }
  const time = line.match(/\[?(\d{2}:\d{2}:\d{2})\]?/);
  if (time) {
    const [hours, minutes, seconds] = time[1].split(":").map(Number);
    const parsed = new Date(fallback);
    parsed.setHours(hours, minutes, seconds, 0);
    return parsed.getTime();
  }
  return fallback;
}

function formatTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(timestamp);
}

function extractRequestId(line) {
  return line.match(REQUEST_ID_PATTERN)?.[1] || line.match(PLAIN_REQUEST_ID_PATTERN)?.[0] || null;
}

function extractMetadata(line) {
  const provider = line.match(/(?:provider|providerId)\s*[:=]\s*["']?([a-z0-9_.-]+)/i)?.[1];
  const model = line.match(/\bmodel\s*[:=]\s*["']?([a-z0-9_.:/-]+)/i)?.[1];
  return { provider, model };
}

function makeLog(line, receivedAt, id) {
  return {
    id,
    line,
    receivedAt,
    timestamp: parseTimestamp(line, receivedAt),
    level: detectLevel(line),
    requestId: extractRequestId(line),
    ...extractMetadata(line),
  };
}

function groupLogs(logs) {
  const groups = [];
  const byRequestId = new Map();

  logs.forEach((log) => {
    if (!log.requestId) {
      groups.push({ id: `row-${log.id}`, requestId: null, logs: [log] });
      return;
    }
    const existing = byRequestId.get(log.requestId);
    if (existing) {
      existing.logs.push(log);
      return;
    }
    const group = { id: `group-${log.requestId}`, requestId: log.requestId, logs: [log] };
    byRequestId.set(log.requestId, group);
    groups.push(group);
  });

  return groups;
}

function highlightedText(line, requestId) {
  const parts = [];
  const pattern = requestId ? new RegExp(`(${requestId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig") : null;
  let cursor = 0;
  let match = pattern?.exec(line);

  while (match) {
    parts.push(line.slice(cursor, match.index));
    parts.push(
      <span key={`${match.index}-request`} className="rounded bg-brand-500/15 px-1 text-brand-500">
        {match[0]}
      </span>
    );
    cursor = match.index + match[0].length;
    match = pattern?.exec(line);
  }
  parts.push(line.slice(cursor));

  return parts.map((part, index) => {
    if (typeof part !== "string") return part;
    return part.split(/("(?:[^"\\]|\\.)*"\s*:|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)/g).map((token, tokenIndex) => {
      if (/^"/.test(token)) return <span key={`${index}-${tokenIndex}`} className="text-sky-400">{token}</span>;
      if (/^(true|false|null)$/.test(token)) return <span key={`${index}-${tokenIndex}`} className="text-purple-400">{token}</span>;
      if (/^-?\d/.test(token)) return <span key={`${index}-${tokenIndex}`} className="text-amber-400">{token}</span>;
      return <span key={`${index}-${tokenIndex}`}>{token}</span>;
    });
  });
}

export default function ConsoleLogClient() {
  const [logs, setLogs] = useState([]);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState("ALL");
  const [provider, setProvider] = useState("ALL");
  const [model, setModel] = useState("ALL");
  const [timeRange, setTimeRange] = useState("ALL");
  const [referenceTime, setReferenceTime] = useState(() => Date.now());
  const [pendingCount, setPendingCount] = useState(0);
  const [selectedLog, setSelectedLog] = useState(null);
  const [error, setError] = useState("");
  const [showJump, setShowJump] = useState(false);
  const logRef = useRef(null);
  const pendingRef = useRef([]);
  const pausedRef = useRef(false);
  const atBottomRef = useRef(true);
  const logIdRef = useRef(0);
  const { copy } = useCopyToClipboard();

  const appendLogs = useCallback((lines) => {
    const receivedAt = Date.now();
    const incoming = lines.map((line) => makeLog(line, receivedAt, `log-${logIdRef.current++}`));
    if (pausedRef.current) {
      pendingRef.current.push(...incoming);
      setPendingCount(pendingRef.current.length);
      return;
    }
    setLogs((previous) => {
      const next = [...previous, ...incoming];
      return next.length > CONSOLE_LOG_CONFIG.maxLines ? next.slice(-CONSOLE_LOG_CONFIG.maxLines) : next;
    });
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setReferenceTime(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const source = new EventSource("/api/translator/console-logs/stream");

    source.onopen = () => setConnected(true);
    source.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === "init") appendLogs(message.logs.slice(-CONSOLE_LOG_CONFIG.maxLines));
        if (message.type === "line") appendLogs([message.line]);
        if (message.type === "lines") appendLogs(message.lines);
        if (message.type === "clear") {
          pendingRef.current = [];
          setPendingCount(0);
          setLogs([]);
        }
      } catch {
        setError("Could not read a live log event.");
      }
    };
    source.onerror = () => setConnected(false);

    return () => source.close();
  }, [appendLogs]);

  useLayoutEffect(() => {
    if (!logRef.current || !atBottomRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const providers = useMemo(
    () => [...new Set(logs.map((log) => log.provider).filter(Boolean))].sort(),
    [logs]
  );
  const models = useMemo(
    () => [...new Set(logs.map((log) => log.model).filter(Boolean))].sort(),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase();
    const cutoff = timeRange === "ALL" ? 0 : referenceTime - Number(timeRange);
    return logs.filter((log) => {
      if (level !== "ALL" && log.level !== level) return false;
      if (provider !== "ALL" && log.provider !== provider) return false;
      if (model !== "ALL" && log.model !== model) return false;
      if (cutoff && log.timestamp < cutoff) return false;
      if (query && !log.line.toLowerCase().includes(query) && !log.requestId?.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [logs, search, level, provider, model, timeRange, referenceTime]);

  const groups = useMemo(() => groupLogs(filteredLogs), [filteredLogs]);

  const handleScroll = () => {
    const element = logRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    atBottomRef.current = distance < 32;
    setShowJump(!atBottomRef.current);
  };

  const jumpToLatest = () => {
    if (!logRef.current) return;
    atBottomRef.current = true;
    setShowJump(false);
    logRef.current.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  };

  const togglePause = () => {
    if (paused) {
      const pending = pendingRef.current;
      pendingRef.current = [];
      setPendingCount(0);
      setLogs((previous) => {
        const next = [...previous, ...pending];
        return next.length > CONSOLE_LOG_CONFIG.maxLines ? next.slice(-CONSOLE_LOG_CONFIG.maxLines) : next;
      });
    }
    pausedRef.current = !paused;
    setPaused((current) => !current);
  };

  const handleClear = async () => {
    setError("");
    try {
      const response = await fetch("/api/translator/console-logs", { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) throw new Error(data.error || "Clear failed");
      pendingRef.current = [];
      setPendingCount(0);
      setLogs([]);
    } catch (clearError) {
      setError(clearError.message || "Could not clear console logs.");
    }
  };

  const copyRequestId = (requestId) => copy(requestId, `request-${requestId}`);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Console Log"
        description="Live server and translator output"
        icon="monitor"
        status={connected ? "connected" : "disconnected"}
        actions={!connected ? <StatusBadge status="error" label="Disconnected" /> : null}
      />

      <Card padding="none" className="overflow-hidden">
        <div className="sticky top-0 z-20 border-b border-border-subtle bg-surface/95 p-3 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search messages or request IDs"
              icon="search"
              className="min-w-[220px] flex-1"
              inputClassName="h-9 py-0"
            />
            <Select
              value={level}
              onChange={(event) => setLevel(event.target.value)}
              options={[{ value: "ALL", label: "All levels" }, ...LEVELS.map((item) => ({ value: item, label: item }))]}
              className="w-32"
              selectClassName="h-9 py-0"
            />
            {providers.length > 0 ? (
              <Select
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
                options={[{ value: "ALL", label: "All providers" }, ...providers.map((item) => ({ value: item, label: item }))]}
                className="w-40"
                selectClassName="h-9 py-0"
              />
            ) : null}
            {models.length > 0 ? (
              <Select
                value={model}
                onChange={(event) => setModel(event.target.value)}
                options={[{ value: "ALL", label: "All models" }, ...models.map((item) => ({ value: item, label: item }))]}
                className="w-44"
                selectClassName="h-9 py-0"
              />
            ) : null}
            <Select
              value={timeRange}
              onChange={(event) => setTimeRange(event.target.value)}
              options={[
                { value: "ALL", label: "All time" },
                { value: "300000", label: "Last 5 min" },
                { value: "900000", label: "Last 15 min" },
                { value: "3600000", label: "Last hour" },
              ]}
              className="w-36"
              selectClassName="h-9 py-0"
            />
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="sm"
                variant={paused ? "primary" : "outline"}
                icon={paused ? "play_arrow" : "pause"}
                onClick={togglePause}
              >
                {paused ? `Resume${pendingCount ? ` (${pendingCount})` : ""}` : "Pause"}
              </Button>
              <Button size="sm" variant="outline" icon="delete_sweep" onClick={handleClear}>
                Clear
              </Button>
            </div>
          </div>
          {error ? (
            <div className="mt-2 flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              <span>{error}</span>
              <button className="ml-3" onClick={() => setError("")} aria-label="Dismiss error">
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          ) : null}
        </div>

        <div className="relative bg-bg">
          <div
            ref={logRef}
            onScroll={handleScroll}
            className="custom-scrollbar h-[calc(100vh-290px)] min-h-[420px] overflow-y-auto px-3 py-2 font-mono text-xs"
          >
            {logs.length === 0 ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center px-6 text-center">
                <div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-text-muted">
                  <span className="material-symbols-outlined text-[24px]">terminal</span>
                </div>
                <h2 className="text-sm font-semibold text-text-main">No console output yet</h2>
                <p className="mt-1 max-w-md text-xs leading-5 text-text-muted">
                  Live server and translator messages appear here. Send a request from Basic Chat or run a translation trace.
                </p>
                <div className="mt-4 flex gap-2">
                  <Link href="/dashboard/basic-chat">
                    <Button size="sm" variant="outline" icon="chat">Basic Chat</Button>
                  </Link>
                  <Link href="/dashboard/translator">
                    <Button size="sm" variant="outline" icon="translate">Translator</Button>
                  </Link>
                </div>
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center text-center">
                <span className="material-symbols-outlined text-[28px] text-text-subtle">filter_alt_off</span>
                <p className="mt-2 text-sm font-medium text-text-main">No matching logs</p>
                <p className="mt-1 text-xs text-text-muted">Change filters or clear search to see more output.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {groups.map((group) => (
                  <div key={group.id} className="overflow-hidden rounded-lg border border-border-subtle bg-surface/40">
                    {group.requestId ? (
                      <div className="flex items-center border-b border-border-subtle bg-surface-2/70">
                        <button
                          onClick={() => copyRequestId(group.requestId)}
                          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left hover:bg-surface-2"
                          title="Copy request ID"
                        >
                          <span className="material-symbols-outlined text-[16px] text-brand-500">link</span>
                          <span className="text-[11px] font-semibold text-text-main">Request</span>
                          <span className="truncate text-[11px] text-brand-500">{group.requestId}</span>
                        </button>
                        <Link href={`/dashboard?request=${encodeURIComponent(group.requestId)}`} className="ml-auto inline-flex shrink-0 items-center gap-1 px-3 text-[10px] font-medium text-brand-500 hover:text-brand-400">
                          Open twin<span className="material-symbols-outlined text-[13px]">open_in_new</span>
                        </Link>
                      </div>
                    ) : null}
                    {group.logs.map((log) => (
                      <button
                        key={log.id}
                        onClick={() => setSelectedLog(log)}
                        className="group grid w-full grid-cols-[58px_82px_minmax(0,1fr)] items-start gap-2 border-b border-border-subtle/60 px-3 py-2 text-left last:border-b-0 hover:bg-surface-2/70"
                      >
                        <Badge variant="default" size="sm" className={cn("justify-center border font-mono", LEVEL_STYLES[log.level])}>
                          {log.level}
                        </Badge>
                        <span className="pt-0.5 text-[10px] text-text-subtle">{formatTime(log.timestamp)}</span>
                        <span className="min-w-0 break-all leading-5 text-text-main/90 group-hover:text-text-main">
                          {highlightedText(log.line, log.requestId)}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          {showJump ? (
            <Button
              size="sm"
              variant="secondary"
              icon="keyboard_double_arrow_down"
              onClick={jumpToLatest}
              className="absolute bottom-4 right-4 shadow-lg"
            >
              Jump to latest
            </Button>
          ) : null}
        </div>
      </Card>

      <Modal
        isOpen={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title="Log details"
        size="full"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSelectedLog(null)}>Close</Button>
            <Button
              icon="content_copy"
              onClick={() => selectedLog && copy(selectedLog.line, `log-${selectedLog.id}`)}
            >
              Copy line
            </Button>
          </>
        }
      >
        {selectedLog ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className={cn("border font-mono", LEVEL_STYLES[selectedLog.level])}>{selectedLog.level}</Badge>
              <span className="font-mono text-xs text-text-muted">{new Date(selectedLog.timestamp).toLocaleString()}</span>
              {selectedLog.requestId ? (
                <Button size="xs" variant="ghost" icon="link" onClick={() => copyRequestId(selectedLog.requestId)}>
                  {selectedLog.requestId}
                </Button>
              ) : null}
            </div>
            <pre className="custom-scrollbar max-h-[55vh] overflow-auto whitespace-pre-wrap break-all rounded-xl border border-border-subtle bg-bg p-4 font-mono text-xs leading-5 text-text-main">
              {selectedLog.line}
            </pre>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
