"use client";

import Image from "next/image";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { formatRequestModel } from "./dashboardUtils";
import { getReplayPhase } from "./useRequestTrace";

function liveProgress(request) {
  if (request.status === "completed") return 0;
  if (request.hasStreamStarted) return 0.82;
  if (request.isThinking) return 0.68;
  if (request.hasResponded) return 0.74;
  if (request.status === "error") return 0.56;
  return 0.34;
}

function replayProgress(event) {
  const phase = getReplayPhase(event);
  if (phase === "response") return 0.86;
  if (phase === "fallback") return 0.56;
  const type = String(event?.type || "").toLowerCase();
  return type.includes("provider") || type.includes("attempt") ? 0.68 : 0.24;
}

function SceneNode({ node, selected, onClick }) {
  const isProvider = node.type === "provider";
  return (
    <button
      type="button"
      onClick={() => onClick?.(node)}
      className={cn("command-scene-node", selected && "is-selected", node.error && "is-error", !node.active && "is-idle")}
      style={{ left: `${node.x / 10}%`, top: node.y }}
      aria-label={`${isProvider ? "Provider" : "API key"} ${node.label}, ${node.active || 0} active requests`}
    >
      {isProvider ? (
        <ProviderIcon providerId={node.provider} alt="" size={26} className="shrink-0 rounded-md" fallbackText={node.label.slice(0, 2).toUpperCase()} />
      ) : (
        <span className="command-node-icon material-symbols-outlined">key</span>
      )}
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[11px] font-semibold text-text-main">{node.label}</span>
        <span className="mt-0.5 block truncate font-mono text-[9px] text-text-muted">{node.sublabel}</span>
      </span>
      {node.active > 0 ? <span className="command-node-count">{node.active}</span> : null}
    </button>
  );
}

export default function Routing2DScene({ model, selectedRequestId, selectedProvider, onSelectRequest, onSelectProvider, onSelectKey, reducedMotion, replayEvent }) {
  const hasSelection = !!selectedRequestId;
  return (
    <div className="command-scene-2d" aria-label="Live routing topology">
      <div className="pointer-events-none absolute left-[4%] top-3 text-[9px] font-semibold uppercase tracking-[0.2em] text-text-subtle">Clients & keys</div>
      <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 text-[9px] font-semibold uppercase tracking-[0.2em] text-text-subtle">Smart gateway</div>
      <div className="pointer-events-none absolute right-[4%] top-3 text-[9px] font-semibold uppercase tracking-[0.2em] text-text-subtle">Providers</div>

      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="router-line-fade" x1="0" x2="1">
            <stop offset="0" stopColor="#818cf8" stopOpacity="0.12" />
            <stop offset="0.5" stopColor="#818cf8" stopOpacity="0.5" />
            <stop offset="1" stopColor="#38bdf8" stopOpacity="0.12" />
          </linearGradient>
        </defs>
        {model.paths.map((path) => {
          const muted = hasSelection && !path.selected;
          const opacity = path.selected ? 0.95 : path.active ? 0.5 : 0.22;
          return (
            <g key={path.id} opacity={muted ? 0.08 : opacity}>
              <path d={path.incoming} fill="none" stroke={path.color} strokeWidth={path.selected ? 2.4 : 1.2} vectorEffect="non-scaling-stroke" />
              <path d={path.outgoing} fill="none" stroke={path.color} strokeWidth={path.selected ? 2.4 : 1.2} vectorEffect="non-scaling-stroke" />
              {(path.active || path.selected) ? (() => {
                const replaying = path.selected && replayEvent;
                const phase = replaying ? getReplayPhase(replayEvent) : null;
                const routePath = `${path.incoming} ${path.outgoing}`;
                const progress = replaying ? replayProgress(replayEvent) : liveProgress(path.request);
                if (replaying && !reducedMotion) {
                  const response = phase === "response";
                  return (
                    <circle r="4.5" fill={path.color} className="command-packet-dot">
                      <animateMotion
                        key={`${replayEvent.id || replayEvent.type}-${replayEvent.timestamp || "now"}`}
                        dur="0.65s"
                        repeatCount="1"
                        fill="freeze"
                        path={response ? path.outgoing : routePath}
                        keyPoints={response ? "1;0" : undefined}
                        keyTimes={response ? "0;1" : undefined}
                        calcMode="linear"
                      />
                    </circle>
                  );
                }
                return (
                  <circle r={path.selected ? 4.5 : 3} fill={path.color} className="command-packet-dot">
                    <animateMotion
                      dur="0.01s"
                      repeatCount="1"
                      fill="freeze"
                      path={routePath}
                      keyPoints={`${progress};${progress}`}
                      keyTimes="0;1"
                      calcMode="linear"
                    />
                  </circle>
                );
              })() : null}
            </g>
          );
        })}
        {model.paths.map((path) => (
          <path
            key={`${path.id}-hit-area`}
            d={`${path.incoming} ${path.outgoing}`}
            fill="none"
            stroke="transparent"
            strokeWidth="14"
            className="pointer-events-auto cursor-pointer"
            onClick={() => onSelectRequest(path.request)}
          >
            <title>{formatRequestModel(path.request)}</title>
          </path>
        ))}
      </svg>

      {model.paths.filter((path) => path.active && reducedMotion).map((path) => (
        <button
          key={`static-${path.id}`}
          type="button"
          className="command-static-request"
          style={{ left: `${path.provider.x / 10}%`, top: path.provider.y - 38, backgroundColor: path.color }}
          onClick={() => onSelectRequest(path.request)}
          aria-label={`Select request ${path.request.id}`}
        />
      ))}

      {model.keys.map((node) => (
        <SceneNode key={node.id} node={node} selected={node.id === model.paths.find((path) => path.selected)?.key.id} onClick={onSelectKey} />
      ))}

      <div className="command-router-node" style={{ left: "50%", top: model.router.y }}>
        <div className={model.router.active ? "command-router-core is-active" : "command-router-core"}>
          <Image src="/favicon.svg" alt="" width={28} height={28} />
        </div>
        <div className="mt-2 text-center">
          <div className="text-[11px] font-bold tracking-wide text-text-main">HYDRA</div>
          <div className="font-mono text-[9px] text-brand-400">{model.router.active} LIVE</div>
        </div>
      </div>

      {model.providers.map((node) => (
        <SceneNode key={node.id} node={node} selected={selectedProvider === node.provider || model.paths.find((path) => path.selected)?.provider.id === node.id} onClick={onSelectProvider} />
      ))}

      {!model.providers.length ? (
        <div className="absolute right-[3%] top-1/2 w-[28%] -translate-y-1/2 rounded-xl border border-dashed border-border p-4 text-center text-xs text-text-muted">
          Connect a provider to see routed traffic.
        </div>
      ) : null}

      {replayEvent ? (
        <div className="command-replay-event" role="status">
          <span className="material-symbols-outlined">replay</span>
          <span>{replayEvent.label || replayEvent.type}</span>
        </div>
      ) : null}

      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-4 whitespace-nowrap rounded-full border border-border dark:border-white/[0.06] bg-surface/80 dark:bg-black/10 px-3 py-1 text-[9px] text-text-muted backdrop-blur-md">
        <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full" style={{ backgroundColor: "var(--tone-routing)" }} />Routing</span>
        <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full" style={{ backgroundColor: "var(--tone-thinking)" }} />Thinking</span>
        <span className="flex items-center gap-1.5"><i className="size-1.5 rounded-full" style={{ backgroundColor: "var(--tone-streaming)" }} />Streaming</span>
        <span className="hidden items-center gap-1.5 sm:flex"><i className="size-1.5 rounded-full" style={{ backgroundColor: "var(--tone-error)" }} />Error</span>
      </div>
    </div>
  );
}
