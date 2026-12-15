"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDuration } from "./dashboardUtils";

function monitorTimeline(request) {
  if (!request) return [];
  const events = [{
    id: "received",
    type: "request.received",
    label: "Request received",
    timestamp: request.startTime,
    metadata: { model: request.clientModel },
  }];
  if (request.isThinking || request.thinkingStartTime) {
    events.push({
      id: "thinking",
      type: "provider.thinking",
      label: request.isThinking ? "Model is thinking" : "Thinking phase completed",
      timestamp: request.thinkingStartTime,
      metadata: request.thinkingDurationMs ? { duration: formatDuration(request.thinkingDurationMs) } : {},
    });
  }
  if (request.hasResponded || request.respondedAt) {
    events.push({
      id: "responded",
      type: "provider.response",
      label: "Provider responded",
      timestamp: request.respondedAt,
      metadata: { provider: request.provider, model: request.providerModel },
    });
  }
  if (request.hasStreamStarted) {
    events.push({
      id: "stream",
      type: "response.streaming",
      label: "Streaming to client",
      timestamp: null,
      metadata: { provider: request.provider },
    });
  }
  if (request.status === "completed") {
    events.push({ id: "completed", type: "request.completed", label: "Request completed", timestamp: request.endTime, metadata: {} });
  }
  if (request.status === "error") {
    events.push({ id: "error", type: "request.error", label: "Request failed or stopped", timestamp: request.endTime, metadata: { reason: request.error } });
  }
  if (request.manualRerouted) {
    events.push({ id: "reroute", type: "request.reroute", label: "Manual reroute requested", timestamp: null, metadata: { target: request.targetModel } });
  }
  return events;
}

export function getReplayPhase(event) {
  const type = String(event?.type || "").toLowerCase();
  if (type.includes("stream") || type.includes("response") || type.includes("completed") || type.includes("succeeded")) return "response";
  if (type.includes("fallback") || type.includes("error") || type.includes("failed") || type.includes("reroute")) return "fallback";
  return "request";
}

export default function useRequestTrace(request) {
  const requestId = request?.id || null;
  const [traceState, setTraceState] = useState({ requestId: null, trace: null, loaded: false });
  const [replayState, setReplayState] = useState({ requestId: null, index: null });
  const trace = traceState.requestId === requestId ? traceState.trace : null;
  const traceLoaded = traceState.requestId === requestId ? traceState.loaded : false;
  const replayIndex = replayState.requestId === requestId ? replayState.index : null;

  const setReplayIndex = useCallback((nextValue) => {
    setReplayState((current) => {
      const currentIndex = current.requestId === requestId ? current.index : null;
      const index = typeof nextValue === "function" ? nextValue(currentIndex) : nextValue;
      return { requestId, index };
    });
  }, [requestId]);

  useEffect(() => {
    if (!requestId) return undefined;

    let stopped = false;
    let poll;
    const controller = new AbortController();

    const load = async () => {
      try {
        const response = await fetch(`/api/monitoring/traces?requestId=${encodeURIComponent(requestId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Trace unavailable");
        const data = await response.json();
        if (!stopped) {
          setTraceState({ requestId, trace: data.trace || data, loaded: true });
        }
      } catch (error) {
        if (error.name !== "AbortError" && !stopped) {
          setTraceState((current) => ({
            requestId,
            trace: current.requestId === requestId ? current.trace : null,
            loaded: true,
          }));
        }
      }
    };

    load();
    if (request.status === "active") poll = setInterval(load, 1500);
    return () => {
      stopped = true;
      clearInterval(poll);
      controller.abort();
    };
  }, [requestId, request?.status]);

  const events = useMemo(() => {
    const traced = Array.isArray(trace?.events) ? trace.events : [];
    return traced.length ? traced : monitorTimeline(request);
  }, [trace, request]);

  useEffect(() => {
    if (replayIndex === null || replayIndex >= events.length - 1) return undefined;
    const timer = setTimeout(() => setReplayIndex((current) => current === null ? null : Math.min(current + 1, events.length - 1)), 650);
    return () => clearTimeout(timer);
  }, [replayIndex, events.length, setReplayIndex]);

  const toggleReplay = () => {
    if (events.length < 2) return;
    setReplayIndex((current) => current === null ? 0 : null);
  };

  const stopReplay = () => setReplayState({ requestId: null, index: null });
  const replayEvent = replayIndex === null ? null : events[replayIndex] || null;

  return {
    trace,
    traceLoaded,
    hasDetailedTrace: !!trace?.events?.length,
    events,
    replayIndex,
    replayEvent,
    isReplaying: replayIndex !== null,
    toggleReplay,
    stopReplay,
  };
}
