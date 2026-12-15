"use client";

import { Component, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import Routing2DScene from "./Routing2DScene";
import { buildSceneModel } from "./sceneModel";

const RoutingScene3D = dynamic(() => import("./RoutingScene3D"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[420px] items-center justify-center text-text-muted">
      <span className="material-symbols-outlined mr-2 animate-spin text-[22px]">progress_activity</span>
      Loading spatial view…
    </div>
  ),
});

class SceneBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFallback();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function supportsWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function RoutingDigitalTwin({
  snapshot,
  requests,
  providers,
  selectedRequestId,
  selectedProvider,
  onSelectRequest,
  onSelectProvider,
  onSelectKey,
  paused,
  onTogglePause,
  replayEvent,
  isReplaying,
}) {
  const reduceMotion = useReducedMotion();
  const [view, setView] = useState("2d");
  const [webgl, setWebgl] = useState(true);
  const [focusRoute, setFocusRoute] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const supported = supportsWebGL();
      setWebgl(supported);
      try {
        const saved = localStorage.getItem("hydra:routing-view");
        const desktopDefault = window.matchMedia("(min-width: 1024px)").matches && !reduceMotion ? "3d" : "2d";
        setView(saved === "3d" && supported ? "3d" : saved === "2d" ? "2d" : desktopDefault);
      } catch {
        // The 2D view is already available.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [reduceMotion]);

  const model = useMemo(() => {
    const scene = buildSceneModel(snapshot, requests, providers, selectedRequestId);
    return focusRoute && selectedRequestId
      ? { ...scene, paths: scene.paths.filter((path) => path.selected) }
      : scene;
  }, [snapshot, requests, providers, selectedRequestId, focusRoute]);

  const changeView = (nextView) => {
    if (nextView === "3d" && !webgl) return;
    setView(nextView);
    try {
      localStorage.setItem("hydra:routing-view", nextView);
    } catch {
      // Preference persistence is optional.
    }
  };

  const handleSelectRequest = (request) => {
    if (request?.id !== selectedRequestId) setFocusRoute(false);
    onSelectRequest(request);
  };

  const sceneProps = {
    model,
    selectedRequestId,
    selectedProvider,
    onSelectRequest: handleSelectRequest,
    onSelectProvider,
    onSelectKey,
    reducedMotion: reduceMotion,
    paused,
    replayEvent,
    isReplaying,
  };

  return (
    <section className="command-panel command-routing-panel" aria-labelledby="routing-scene-title">
      <div className="command-panel-header">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="command-live-marker" aria-hidden="true" />
            <h2 id="routing-scene-title" className="text-sm font-semibold tracking-tight text-text-main">Routing digital twin</h2>
            <span className={`command-scene-mode ${isReplaying ? "is-replay" : ""}`}>{isReplaying ? "REPLAY" : "LIVE"}</span>
          </div>
          <p className="mt-1 hidden text-[10px] text-text-muted sm:block">Every packet is linked to a monitored request.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {selectedRequestId ? (
            <button type="button" className={`command-tool-button ${focusRoute ? "is-active" : ""}`} onClick={() => setFocusRoute((current) => !current)} aria-pressed={focusRoute}>
              <span className="material-symbols-outlined">center_focus_strong</span>
              <span className="hidden sm:inline">Focus route</span>
            </button>
          ) : null}
          <button type="button" className={`command-tool-button ${paused ? "is-active" : ""}`} onClick={onTogglePause} aria-pressed={paused} title="Pause visual updates; requests continue running">
            <span className="material-symbols-outlined">{paused ? "play_arrow" : "pause"}</span>
            <span className="hidden sm:inline">{paused ? "Resume" : "Pause view"}</span>
          </button>
          <div className="command-view-switch" aria-label="Topology view">
            <button type="button" className={view === "2d" ? "is-active" : ""} onClick={() => changeView("2d")} aria-pressed={view === "2d"}>2D</button>
            <button type="button" className={view === "3d" ? "is-active" : ""} onClick={() => changeView("3d")} aria-pressed={view === "3d"} disabled={!webgl} title={!webgl ? "WebGL is not available" : "3D view"}>3D</button>
          </div>
        </div>
      </div>

      <div className="relative min-h-[560px] overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={view}
            initial={{ opacity: 0, scale: 0.995 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.995 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }}
            className="absolute inset-0"
          >
            {view === "3d" && webgl ? (
              <SceneBoundary onFallback={() => changeView("2d")}>
                <RoutingScene3D {...sceneProps} />
              </SceneBoundary>
            ) : (
              <Routing2DScene {...sceneProps} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] px-4 py-2 text-[9px] text-text-subtle">
        <span>{model.paths.length} visible requests · {model.providers.length} providers</span>
        <span>{model.hiddenProviders ? `+${model.hiddenProviders} providers in health table` : "Real-time SSE telemetry"}</span>
      </div>
    </section>
  );
}
