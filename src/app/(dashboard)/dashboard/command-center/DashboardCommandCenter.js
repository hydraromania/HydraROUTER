"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Badge, ConfirmModal } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";
import RerouteModelModal from "../components/RerouteModelModal";
import useDashboardData from "./useDashboardData";
import KpiStrip from "./KpiStrip";
import RoutingDigitalTwin from "./RoutingDigitalTwin";
import RequestInspector from "./RequestInspector";
import LiveRequestsTable from "./LiveRequestsTable";
import ProviderHealthTable from "./ProviderHealthTable";
import TrafficPulse from "./TrafficPulse";
import CommandPalette from "./CommandPalette";
import useRequestTrace from "./useRequestTrace";
import { buildProviderHealth, flattenMonitoringSnapshot, formatClock, formatRequestModel } from "./dashboardUtils";

const CONNECTION = {
  live: { label: "LIVE", variant: "success", icon: "sensors" },
  connecting: { label: "CONNECTING", variant: "info", icon: "sync" },
  reconnecting: { label: "RECONNECTING", variant: "warning", icon: "sync_problem" },
  stale: { label: "STALE DATA", variant: "warning", icon: "cloud_off" },
};

export default function DashboardCommandCenter() {
  const reduceMotion = useReducedMotion();
  const { snapshot, stats, providers, history, connection, lastMessageAt, serverNow } = useDashboardData();
  const [paused, setPaused] = useState(false);
  const [pausedSnapshot, setPausedSnapshot] = useState(null);
  const [selectedRequestId, setSelectedRequestId] = useState(null);
  const [selectedRequestSnapshot, setSelectedRequestSnapshot] = useState(null);
  const [selectedProvider, setSelectedProvider] = useState(null);
  const [selectedKey, setSelectedKey] = useState(null);
  const [streamOpenId, setStreamOpenId] = useState(null);
  const [now, setNow] = useState(0);
  const [showReroute, setShowReroute] = useState(false);
  const [internalModels, setInternalModels] = useState({});
  const [selectedTarget, setSelectedTarget] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [stopCandidate, setStopCandidate] = useState(null);
  const [stopping, setStopping] = useState(false);
  const notify = useNotificationStore();

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const requestId = new URLSearchParams(window.location.search).get("request");
      if (requestId) setSelectedRequestId(requestId);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setNow(serverNow()));
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, [serverNow]);

  const displaySnapshot = paused && pausedSnapshot ? pausedSnapshot : snapshot;
  const requests = useMemo(() => flattenMonitoringSnapshot(displaySnapshot), [displaySnapshot]);
  const selectedRequest = requests.find((request) => request.id === selectedRequestId) || selectedRequestSnapshot;
  const {
    traceLoaded,
    hasDetailedTrace,
    events: traceEvents,
    replayIndex,
    replayEvent,
    isReplaying,
    toggleReplay,
    stopReplay,
  } = useRequestTrace(selectedRequest);
  const health = useMemo(() => buildProviderHealth(providers, requests, stats, history), [providers, requests, stats, history]);
  const connectionInfo = CONNECTION[connection] || CONNECTION.connecting;

  const selectRequest = (request) => {
    if (!request) return;
    setSelectedRequestId(request.id);
    setSelectedRequestSnapshot(request);
    setStreamOpenId(null);
    window.history.replaceState(null, "", `/dashboard?request=${encodeURIComponent(request.id)}`);
  };

  const watchStream = (request) => {
    if (!request) return;
    selectRequest(request);
    setStreamOpenId(request.id);
  };

  const clearInspector = () => {
    stopReplay();
    window.history.replaceState(null, "", "/dashboard");
    setSelectedRequestId(null);
    setSelectedRequestSnapshot(null);
    setStreamOpenId(null);
  };

  const handleToggleReplay = () => {
    if (!isReplaying && !paused) togglePause();
    toggleReplay();
  };

  const togglePause = () => {
    if (!paused) setPausedSnapshot(snapshot);
    else setPausedSnapshot(null);
    setPaused((current) => !current);
  };

  const toggleProvider = (value) => {
    const id = typeof value === "string" ? value : value?.provider;
    if (!id) return;
    setSelectedProvider((current) => current === id ? null : id);
  };

  const toggleKey = (node) => {
    if (!node?.id || node.id === "idle-client") return;
    setSelectedKey((current) => current === node.id ? null : node.id);
  };

  const openReroute = async (request) => {
    selectRequest(request);
    setSelectedTarget("");
    setShowReroute(true);
    setLoadingModels(true);
    setInternalModels({});
    try {
      const response = await fetch("/api/monitoring/internal-models", { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to load models");
      const data = await response.json();
      setInternalModels(data.providers || {});
    } catch {
      notify.error("Eroare la preluarea modelelor interne");
    } finally {
      setLoadingModels(false);
    }
  };

  const handleReroute = async () => {
    if (!selectedRequest || !selectedTarget) return;
    setRerouting(true);
    try {
      const response = await fetch("/api/monitoring/reroute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: selectedRequest.id, targetModel: selectedTarget }),
      });
      const data = await response.json();
      if (response.ok && data.success) {
        const committed = selectedRequest.hasStreamStarted || selectedRequest.isThinking;
        notify.success(committed
          ? `Cerere oprită. Următoarea încercare va folosi ${selectedTarget}.`
          : `Redirecționare către ${selectedTarget} inițiată.`);
        setShowReroute(false);
        setSelectedTarget("");
      } else {
        notify.error(data.error || "Eroare la redirecționare");
      }
    } catch {
      notify.error("Eroare la trimiterea cererii de redirecționare");
    } finally {
      setRerouting(false);
    }
  };

  const handleStop = async () => {
    if (!stopCandidate) return;
    setStopping(true);
    try {
      const response = await fetch("/api/monitoring/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: stopCandidate.id }),
      });
      const data = await response.json();
      if (response.ok && data.success) {
        notify.success("Cerere oprită cu succes");
        setStopCandidate(null);
      } else {
        notify.error(data.error || "Eroare la oprirea cererii");
      }
    } catch {
      notify.error("Eroare la trimiterea cererii de oprire");
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className="command-center flex min-w-0 flex-col gap-4 pb-8">
      <header className="command-header">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[19px] font-semibold tracking-[-0.035em] text-text-main sm:text-[22px]">Routing command center</h1>
            <Badge variant={connectionInfo.variant} size="sm" icon={connectionInfo.icon} dot={connection === "live"}>{connectionInfo.label}</Badge>
            {paused ? <Badge variant="warning" size="sm" icon="pause">VIEW PAUSED</Badge> : null}
          </div>
          <p className="mt-1.5 text-[11px] text-text-muted sm:text-xs">Live request intelligence, provider health and explainable routing.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden font-mono text-[9px] text-text-subtle xl:inline">Last frame {lastMessageAt ? formatClock(lastMessageAt) : "—"}</span>
          <CommandPalette requests={requests} providers={providers} onSelectRequest={selectRequest} onSelectProvider={toggleProvider} />
          <Link href="/dashboard/providers" className="command-header-action"><span className="material-symbols-outlined">dns</span>Providers</Link>
          <Link href="/dashboard/combos" className="command-header-action"><span className="material-symbols-outlined">layers</span>Routing policies</Link>
        </div>
      </header>

      <KpiStrip snapshot={displaySnapshot} stats={stats} />

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_370px]">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.22, ease: "easeOut" }}
          className="min-w-0"
        >
          <RoutingDigitalTwin
            snapshot={displaySnapshot}
            requests={requests}
            providers={providers}
            selectedRequestId={selectedRequestId}
            selectedProvider={selectedProvider}
            onSelectRequest={selectRequest}
            onSelectProvider={toggleProvider}
            onSelectKey={toggleKey}
            paused={paused}
            onTogglePause={togglePause}
            replayEvent={replayEvent}
            isReplaying={isReplaying}
          />
        </motion.div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={selectedRequest?.id || "empty-inspector"}
            initial={{ opacity: 0, x: 6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -4 }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
            className="min-w-0"
          >
            <RequestInspector
              request={selectedRequest}
              now={now}
              onClose={clearInspector}
              onReroute={openReroute}
              onStop={setStopCandidate}
              traceLoaded={traceLoaded}
              hasDetailedTrace={hasDetailedTrace}
              events={traceEvents}
              replayIndex={replayIndex}
              onToggleReplay={handleToggleReplay}
              streamOpen={streamOpenId === selectedRequest?.id}
              onToggleStream={() => setStreamOpenId((current) => current === selectedRequest?.id ? null : selectedRequest?.id || null)}
            />
          </motion.div>
        </AnimatePresence>
      </div>

      <LiveRequestsTable
        requests={requests}
        now={now}
        selectedRequestId={selectedRequestId}
        onSelectRequest={selectRequest}
        onReroute={openReroute}
        onStop={setStopCandidate}
        onWatchStream={watchStream}
        providerFilter={selectedProvider}
        keyFilter={selectedKey}
        onClearFilters={() => { setSelectedProvider(null); setSelectedKey(null); }}
      />

      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,0.8fr)]">
        <ProviderHealthTable health={health} selectedProvider={selectedProvider} onSelectProvider={toggleProvider} />
        <TrafficPulse stats={stats} />
      </div>

      <RerouteModelModal
        key={showReroute ? selectedRequest?.id || "open" : "closed"}
        isOpen={showReroute}
        onClose={() => { if (!rerouting) { setShowReroute(false); setSelectedTarget(""); } }}
        onReload={() => selectedRequest && openReroute(selectedRequest)}
        request={selectedRequest}
        requestModelLabel={selectedRequest ? formatRequestModel(selectedRequest) : ""}
        now={now}
        providers={internalModels}
        loading={loadingModels}
        rerouting={rerouting}
        selectedTarget={selectedTarget}
        onSelectTarget={setSelectedTarget}
        onConfirm={handleReroute}
      />

      <ConfirmModal
        isOpen={!!stopCandidate}
        onClose={() => !stopping && setStopCandidate(null)}
        onConfirm={handleStop}
        title="Stop active request?"
        message={stopCandidate ? `Stop ${stopCandidate.clientModel || stopCandidate.id}? The upstream request will be aborted.` : ""}
        confirmText="Stop request"
        variant="danger"
        loading={stopping}
      />
    </div>
  );
}
