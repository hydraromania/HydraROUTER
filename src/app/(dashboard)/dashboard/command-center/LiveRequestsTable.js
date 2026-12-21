"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { formatClock, formatDuration, formatRequestModel, getRequestTone, getComboRoutingPresentation, getDecisionPresentation, getExitIpPresentation, getRequestStage } from "./dashboardUtils";

const PAGE_STEP = 8;

function ComboRoutingBadge({ request }) {
  const routing = getComboRoutingPresentation(request);
  const decision = getDecisionPresentation(request);
  const exit = getExitIpPresentation(request);
  if (!routing && !decision && !exit) return null;
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5" title={routing ? `Combo: ${routing.comboName} · Configured: ${routing.configured || "—"} · Effective: ${routing.effective || "—"}` : undefined}>
      {routing ? (
        <>
          <span className="inline-flex items-center gap-1 rounded bg-brand-500/10 px-1.5 py-0.5 text-[9px] font-medium text-brand-400">
            <span className="material-symbols-outlined text-[12px]">layers</span>
            <span className="max-w-[150px] truncate">{routing.comboName}</span>
          </span>
          <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-medium ${routing.bypassedSmart ? "bg-amber-500/10 text-amber-400" : "bg-surface-2 text-text-muted"}`}>
            <span className="material-symbols-outlined text-[12px]">{routing.effective === "smart" ? "psychology" : routing.effective === "round-robin" ? "cycle" : "alt_route"}</span>
            {routing.label}
          </span>
        </>
      ) : null}
      {decision ? (
        <span className="inline-flex items-center gap-1 rounded bg-violet-500/10 px-1.5 py-0.5 text-[9px] font-medium text-violet-400" title={decision.title}>
          <span className="material-symbols-outlined text-[12px]">smart_toy</span>
          <span className="max-w-[150px] truncate">{decision.label}</span>
        </span>
      ) : null}
      {exit ? (
        <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] font-medium text-text-muted" title={exit.title}>
          <span className="material-symbols-outlined text-[12px]">public</span>
          {exit.label}
        </span>
      ) : null}
    </div>
  );
}

function RequestStatus({ request, now }) {
  const tone = getRequestTone(request, now);
  const stage = getRequestStage(request, now);
  const elapsed = now - (request.startTime || now);
  const showElapsed = stage === "connecting" || stage === "queued";
  const elapsedStr = showElapsed ? ` ${formatDuration(elapsed)}` : "";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[10px] font-medium" style={{ color: tone.color }}>
      <span className="material-symbols-outlined text-[14px]">{tone.icon}</span>
      {request.status === "error" && request.error ? (
        <span className="max-w-[180px] truncate" title={request.error}>{request.error}</span>
      ) : (
        <>
          {tone.label}
          {elapsedStr}
        </>
      )}
    </span>
  );
}

function RequestActions({ request, onInspect, onReroute, onStop, onWatchStream }) {
  const canWatchStream = request.status === "active" || request.hasStreamStarted || request.streamContent;
  return (
    <div className="flex items-center justify-end gap-1">
      <button type="button" className="command-icon-button" onClick={(event) => { event.stopPropagation(); onInspect(request); }} title="Inspect request" aria-label={`Inspect ${request.id}`}>
        <span className="material-symbols-outlined">timeline</span>
      </button>
      {canWatchStream && onWatchStream ? (
        <button type="button" className="command-icon-button" onClick={(event) => { event.stopPropagation(); onWatchStream(request); }} title="Watch stream" aria-label={`Watch stream for ${request.id}`}>
          <span className="material-symbols-outlined">live_tv</span>
        </button>
      ) : null}
      {request.status === "active" ? (
        <>
          <button type="button" className="command-icon-button" onClick={(event) => { event.stopPropagation(); onReroute(request); }} title="Reroute request" aria-label={`Reroute ${request.id}`}>
            <span className="material-symbols-outlined">swap_horiz</span>
          </button>
          <button type="button" className="command-icon-button hover:border-red-500/30 hover:text-red-400" onClick={(event) => { event.stopPropagation(); onStop(request); }} title="Stop request" aria-label={`Stop ${request.id}`}>
            <span className="material-symbols-outlined">stop</span>
          </button>
        </>
      ) : null}
    </div>
  );
}

export default function LiveRequestsTable({
  requests,
  now,
  selectedRequestId,
  onSelectRequest,
  onReroute,
  onStop,
  onWatchStream,
  providerFilter,
  keyFilter,
  onClearFilters,
}) {
  const reduceMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return requests.filter((request) => {
      if (providerFilter && request.provider !== providerFilter) return false;
      if (keyFilter && request.keyId !== keyFilter) return false;
      if (status === "active" && request.status !== "active") return false;
      if (status === "error" && request.status !== "error") return false;
      if (status === "completed" && request.status !== "completed") return false;
      if (!normalized) return true;
      return [request.id, request.keyName, request.clientModel, request.providerModel, request.provider, request.providerKeyName, request.comboName, request.effectiveStrategy]
        .some((value) => String(value || "").toLowerCase().includes(normalized));
    }).sort((a, b) => {
      const activeDelta = Number(b.status === "active") - Number(a.status === "active");
      return activeDelta || (b.startTime || 0) - (a.startTime || 0);
    });
  }, [requests, query, status, providerFilter, keyFilter]);

  const visible = filtered.slice(0, visibleCount);

  return (
    <section className="command-panel overflow-hidden" aria-labelledby="live-requests-title">
      <div className="command-panel-header gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 id="live-requests-title" className="text-sm font-semibold text-text-main">Live requests</h2>
            <span className="rounded-md bg-brand-500/10 px-1.5 py-0.5 font-mono text-[9px] text-brand-400">{filtered.length}</span>
          </div>
          <p className="mt-1 hidden text-[10px] text-text-muted sm:block">Select a row to synchronize the topology and decision timeline.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {providerFilter || keyFilter ? (
            <button type="button" onClick={onClearFilters} className="command-filter-chip">
              {providerFilter || "API key"}
              <span className="material-symbols-outlined">close</span>
            </button>
          ) : null}
          <label className="command-search">
            <span className="material-symbols-outlined">search</span>
            <input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(PAGE_STEP); }} placeholder="Request, model, key…" aria-label="Search live requests" />
            {query ? <button type="button" onClick={() => setQuery("")} aria-label="Clear request search"><span className="material-symbols-outlined">close</span></button> : null}
          </label>
          <select className="command-select" value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter request status">
            <option value="all">All states</option>
            <option value="active">Active</option>
            <option value="completed">Completed</option>
            <option value="error">Errors</option>
          </select>
        </div>
      </div>

      {visible.length ? (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="command-table unstyled-table">
              <thead>
                <tr>
                  <th>Received</th>
                  <th>API key</th>
                  <th>Requested → routed model</th>
                  <th>Provider</th>
                  <th>Stage</th>
                  <th className="text-right">Response / elapsed</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {visible.map((request) => {
                    const tone = getRequestTone(request);
                    const responseTime = request.respondedAt && request.startTime ? request.respondedAt - request.startTime : null;
                    const elapsed = (request.endTime || now) - (request.startTime || now);
                    return (
                      <motion.tr
                        key={request.id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: reduceMotion ? 0 : 0.16 }}
                        className={cn(selectedRequestId === request.id && "is-selected")}
                        onClick={() => onSelectRequest(request)}
                      >
                        <td className="whitespace-nowrap font-mono text-[10px] text-text-muted">{formatClock(request.startTime)}</td>
                        <td>
                          <div className="max-w-[140px]">
                            <div className="truncate text-[11px] font-medium text-text-main">{request.keyName}</div>
                            <div className="mt-0.5 truncate font-mono text-[9px] text-text-subtle">{request.maskedKey || "local"}</div>
                          </div>
                        </td>
                        <td>
                          <div className="max-w-[320px]">
                            <div className="truncate font-mono text-[10px] text-text-muted" title={request.clientModel}>{request.clientModel || "—"}</div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="material-symbols-outlined text-[13px]" style={{ color: tone.color }}>south</span>
                              <span className="truncate font-mono text-[10px] text-text-main" title={formatRequestModel(request)}>{formatRequestModel(request)}</span>
                            </div>
                            <ComboRoutingBadge request={request} />
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <ProviderIcon providerId={request.provider} alt="" size={20} className="rounded" fallbackText={(request.provider || "?").slice(0, 2).toUpperCase()} />
                            <span className="max-w-[100px] truncate text-[10px] text-text-muted">{request.provider || "—"}</span>
                          </div>
                        </td>
                        <td><RequestStatus request={request} now={now} /></td>
                        <td className="whitespace-nowrap text-right font-mono text-[10px]">
                          <div className="text-text-main">{responseTime !== null ? formatDuration(responseTime) : "—"}</div>
                          <div className="mt-0.5 text-text-subtle">{formatDuration(elapsed)}</div>
                        </td>
                        <td><RequestActions request={request} onInspect={onSelectRequest} onReroute={onReroute} onStop={onStop} onWatchStream={onWatchStream} /></td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-white/[0.05] md:hidden">
            {visible.map((request) => {
              const tone = getRequestTone(request, now);
              return (
                <button key={request.id} type="button" className={cn("w-full p-4 text-left", selectedRequestId === request.id && "bg-brand-500/[0.06]")} onClick={() => onSelectRequest(request)}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[11px] text-text-main">{request.clientModel}</div>
                      <div className="mt-1 truncate font-mono text-[10px]" style={{ color: tone.color }}>{formatRequestModel(request)}</div>
                      <ComboRoutingBadge request={request} />
                    </div>
                    <span className="material-symbols-outlined shrink-0 text-[18px]" style={{ color: tone.color }}>{tone.icon}</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 text-[9px] text-text-subtle">
                    <span>{request.keyName} · {formatClock(request.startTime)}</span>
                    <span>{formatDuration((request.endTime || now) - request.startTime)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div className="flex min-h-[210px] flex-col items-center justify-center p-8 text-center">
          <span className="material-symbols-outlined text-[34px] text-text-subtle">inbox</span>
          <p className="mt-3 text-xs font-medium text-text-main">{requests.length ? "No requests match these filters" : "No live requests yet"}</p>
          <p className="mt-1 max-w-sm text-[10px] leading-relaxed text-text-muted">{requests.length ? "Clear a filter or change the search query." : "Send a request through your HydraROUTER endpoint and its route will appear here in real time."}</p>
          {requests.length ? <Button variant="ghost" size="sm" className="mt-3" onClick={() => { setQuery(""); setStatus("all"); onClearFilters(); }}>Clear filters</Button> : null}
        </div>
      )}

      {filtered.length > visibleCount ? (
        <div className="border-t border-white/[0.05] p-2 text-center">
          <Button variant="ghost" size="sm" icon="expand_more" onClick={() => setVisibleCount((current) => current + PAGE_STEP)}>Show {Math.min(PAGE_STEP, filtered.length - visibleCount)} more · {filtered.length - visibleCount} remaining</Button>
        </div>
      ) : null}
    </section>
  );
}
