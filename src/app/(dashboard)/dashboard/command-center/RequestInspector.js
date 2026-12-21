"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/shared/components";
import { formatClock, formatDuration, formatRequestModel, getRequestTone } from "./dashboardUtils";

function eventIcon(type = "") {
  if (type.includes("error") || type.includes("failed")) return "error";
  if (type.includes("fallback")) return "alt_route";
  if (type.includes("completed") || type.includes("succeeded") || type.includes("success")) return "check_circle";
  if (type.includes("attempt")) return "experiment";
  if (type.includes("smart") || type.includes("strategy")) return "psychology";
  if (type.includes("combo")) return "layers";
  if (type.includes("stream")) return "stream";
  if (type.includes("completed") || type.includes("success")) return "check_circle";
  if (type.includes("provider") || type.includes("response")) return "cloud";
  if (type.includes("capability")) return "conversion_path";
  return "radio_button_checked";
}

function metadataText(metadata = {}) {
  const parts = [];
  const add = (label, value) => {
    if (value !== undefined && value !== null && value !== "") parts.push(`${label}: ${Array.isArray(value) ? value.join(", ") : value}`);
  };
  add("model", metadata.model || metadata.choice || metadata.target);
  add("provider", metadata.provider);
  add("strategy", metadata.strategy);
  if (metadata.index !== undefined) add("attempt", `${metadata.index}${metadata.total ? `/${metadata.total}` : ""}`);
  if (metadata.confidence !== undefined) add("confidence", Number(metadata.confidence).toFixed(2));
  if (metadata.threshold !== undefined) add("threshold", Number(metadata.threshold).toFixed(2));
  add("status", metadata.status);
  add("reason", metadata.reason || metadata.error);
  add("capabilities", metadata.capabilities);
  if (Array.isArray(metadata.candidates) && metadata.candidates.length) {
    const preview = metadata.candidates.slice(0, 3).join(", ");
    add("candidates", `${preview}${metadata.candidates.length > 3 ? ` +${metadata.candidates.length - 3}` : ""}`);
  }
  add("duration", metadata.duration);
  if (metadata.from && metadata.to) add("switch", `${metadata.from} → ${metadata.to}`);
  return parts.slice(0, 4);
}

export default function RequestInspector({
  request,
  now,
  onClose,
  onReroute,
  onStop,
  traceLoaded = false,
  hasDetailedTrace = false,
  events = [],
  replayIndex = null,
  onToggleReplay,
  streamOpen = false,
  onToggleStream,
}) {
  const reduceMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const streamRef = useRef(null);

  useEffect(() => {
    if (streamOpen && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [streamOpen, request?.id, request?.streamContent, request?.streamThinking]);

  if (!request) {
    return (
      <aside className="command-panel command-inspector flex min-h-[420px] flex-col items-center justify-center p-8 text-center lg:min-h-[632px]">
        <div className="relative flex size-16 items-center justify-center rounded-2xl border border-brand-500/20 bg-brand-500/[0.07] text-brand-400">
          <span className="material-symbols-outlined text-[30px]">route</span>
          <span className="absolute inset-2 rounded-xl border border-brand-500/10" />
        </div>
        <h2 className="mt-5 text-sm font-semibold text-text-main">Inspect a routing decision</h2>
        <p className="mt-2 max-w-[250px] text-xs leading-relaxed text-text-muted">Select a packet in the topology or a row in Live Requests to see its provider, timing and decision trace.</p>
        <div className="mt-6 grid w-full max-w-[270px] grid-cols-3 gap-2 text-[9px] text-text-subtle">
          <span className="rounded-lg border border-white/[0.05] py-2">1 · Select</span>
          <span className="rounded-lg border border-white/[0.05] py-2">2 · Explain</span>
          <span className="rounded-lg border border-white/[0.05] py-2">3 · Reroute</span>
        </div>
      </aside>
    );
  }

  const tone = getRequestTone(request, now);
  const visibleEvents = replayIndex === null ? events : events.slice(0, replayIndex + 1);
  const elapsed = (request.endTime || now) - request.startTime;

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(request.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <aside className="command-panel command-inspector flex min-h-[500px] flex-col lg:h-[632px]" aria-labelledby="request-inspector-title">
      <div className="border-b border-border dark:border-white/[0.05] p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[17px]" style={{ color: tone.color }}>{tone.icon}</span>
              <h2 id="request-inspector-title" className="text-sm font-semibold text-text-main">Request inspector</h2>
            </div>
            <button type="button" onClick={copyId} className="mt-1.5 flex items-center gap-1 font-mono text-[9px] text-text-subtle hover:text-brand-400" title="Copy request ID">
              {request.id}
              <span className="material-symbols-outlined text-[12px]">{copied ? "check" : "content_copy"}</span>
            </button>
          </div>
          <button type="button" onClick={onClose} className="command-icon-button" aria-label="Close request inspector">
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-border dark:border-white/[0.06] bg-surface-2 dark:bg-black/10 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold" style={{ color: tone.color }}>
              <i className="size-1.5 rounded-full" style={{ backgroundColor: tone.color }} />
              {tone.label}
            </span>
            <span className="font-mono text-[10px] text-text-muted">{formatDuration(elapsed)}</span>
          </div>
          <div className="mt-2 truncate font-mono text-[11px] text-text-main" title={request.clientModel}>{request.clientModel || "—"}</div>
          <div className="my-2 flex items-center gap-2 text-text-subtle">
            <span className="h-px flex-1 bg-border dark:bg-white/[0.06]" />
            <span className="material-symbols-outlined text-[14px]">south</span>
            <span className="h-px flex-1 bg-border dark:bg-white/[0.06]" />
          </div>
          <div className="truncate font-mono text-[10px] text-brand-700 dark:text-brand-300" title={formatRequestModel(request)}>{formatRequestModel(request)}</div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[9px] text-text-subtle">
            <span className="truncate">{request.keyName}</span>
            <span>{formatClock(request.startTime)}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between border-b border-border dark:border-white/[0.05] px-4 py-2.5">
        <span className="text-[9px] font-semibold uppercase tracking-[0.16em] text-text-subtle">Decision timeline</span>
        {events.length > 1 ? (
          <button
            type="button"
            className="command-text-button"
            onClick={onToggleReplay}
            aria-pressed={replayIndex !== null}
          >
            <span className="material-symbols-outlined">{replayIndex === null ? "replay" : "stop"}</span>
            {replayIndex === null ? "Replay" : "Stop"}
          </button>
        ) : null}
      </div>

      <div className="command-timeline custom-scrollbar flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
        {!traceLoaded ? (
          <div className="space-y-3" aria-label="Loading request trace">
            {[0, 1, 2].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-surface-2/70" />)}
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {visibleEvents.map((event, index) => {
              const metadata = metadataText(event.metadata);
              return (
                <motion.div
                  key={event.id || `${event.type}-${index}`}
                  initial={{ opacity: 0, x: -5 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
                  className="command-timeline-event"
                >
                  <div className="command-timeline-marker">
                    <span className="material-symbols-outlined">{eventIcon(event.type)}</span>
                  </div>
                  <div className="min-w-0 flex-1 pb-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[11px] font-medium leading-4 text-text-main">{event.label || event.type}</p>
                      <span className="shrink-0 font-mono text-[8px] text-text-subtle">
                        {event.timestamp && request.startTime ? `+${formatDuration(event.timestamp - request.startTime)}` : "now"}
                      </span>
                    </div>
                    {metadata.length ? (
                      <div className="mt-1.5 space-y-0.5">
                        {metadata.map((line) => <p key={line} className="break-words font-mono text-[9px] leading-4 text-text-muted">{line}</p>)}
                      </div>
                    ) : null}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
        {traceLoaded && !hasDetailedTrace && request.status === "active" ? (
          <p className="mt-1 rounded-lg border border-border dark:border-white/[0.05] bg-surface-2 dark:bg-black/10 p-2 text-[9px] leading-4 text-text-subtle">Detailed combo decisions appear as the routing pipeline emits them. Monitor milestones remain visible above.</p>
        ) : null}
      </div>

      <div className="border-t border-border dark:border-white/[0.05]">
        <button type="button" className="flex w-full items-center justify-between px-4 py-2.5 text-left" onClick={() => onToggleStream?.()} aria-expanded={streamOpen}>
          <span className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-text-subtle">
            <span className="material-symbols-outlined text-[14px]">live_tv</span>
            Live response
            {request.status === "active" && streamOpen ? <i className="size-1.5 animate-pulse rounded-full bg-emerald-400" /> : null}
          </span>
          <span className="material-symbols-outlined text-[16px] text-text-subtle">{streamOpen ? "expand_less" : "expand_more"}</span>
        </button>
        {streamOpen ? (
          <div ref={streamRef} className="custom-scrollbar max-h-[200px] overflow-y-auto border-t border-border dark:border-white/[0.05] bg-black/15 px-4 py-3">
            {request.streamThinking ? (
              <pre className="mb-2 whitespace-pre-wrap break-words font-mono text-[9px] leading-4 text-text-subtle">{request.streamThinking}</pre>
            ) : null}
            {request.streamContent ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-[10px] leading-5 text-text-main">{request.streamContent}</pre>
            ) : request.status === "active" ? (
              <p className="text-[10px] text-text-subtle">Waiting for streamed tokens…</p>
            ) : (
              <p className="text-[10px] text-text-subtle">No streamed response captured yet.</p>
            )}
            {request.streamTruncated ? <p className="mt-2 text-[9px] text-text-subtle">Preview truncated at {request.streamContent?.length || 0} characters.</p> : null}
          </div>
        ) : null}
      </div>

      {request.status === "active" ? (
        <div className="flex gap-2 border-t border-border dark:border-white/[0.05] p-3">
          <Button variant="secondary" size="sm" icon="swap_horiz" className="flex-1" onClick={() => onReroute(request)}>Reroute</Button>
          <Button variant="outline" size="sm" icon="stop" className="flex-1 text-red-400 hover:border-red-500/40 hover:bg-red-500/[0.06]" onClick={() => onStop(request)}>Stop</Button>
        </div>
      ) : null}
    </aside>
  );
}
