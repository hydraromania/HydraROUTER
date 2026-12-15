"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { getReplayPhase } from "./useRequestTrace";

function liveProgress(request) {
  if (request.status === "completed") return 0;
  if (request.hasStreamStarted) return 0.3;
  if (request.isThinking) return 0.68;
  if (request.hasResponded) return 0.56;
  if (request.status === "error") return 0.58;
  return 0.24;
}

function replayProgress(event) {
  const phase = getReplayPhase(event);
  if (phase === "response") return 0.28;
  if (phase === "fallback") return 0.58;
  const type = String(event?.type || "").toLowerCase();
  return type.includes("provider") || type.includes("attempt") ? 0.72 : 0.2;
}

function toPoint(node) {
  return new THREE.Vector3((node.x - 500) / 105, (280 - node.y) / 100, 0);
}

function Route({ path, hasSelection, reducedMotion, onSelect, replayEvent }) {
  const packetRef = useRef(null);
  const curve = useMemo(() => {
    const start = toPoint(path.key);
    const end = toPoint(path.provider);
    return new THREE.CatmullRomCurve3([
      start,
      new THREE.Vector3(-1.65, start.y, 0.15),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(1.65, end.y, 0.15),
      end,
    ], false, "catmullrom", 0.35);
  }, [path.key, path.provider]);
  const points = useMemo(() => curve.getPoints(64), [curve]);
  const opacity = hasSelection && !path.selected ? 0.06 : path.selected ? 0.95 : path.active ? 0.42 : 0.16;
  const replaying = path.selected && replayEvent;
  const targetProgress = replaying ? replayProgress(replayEvent) : liveProgress(path.request);
  const progressRef = useRef(targetProgress);

  useEffect(() => {
    if (reducedMotion && packetRef.current) {
      progressRef.current = targetProgress;
      packetRef.current.position.copy(curve.getPoint(targetProgress));
    }
  }, [curve, reducedMotion, targetProgress]);

  useFrame((_, delta) => {
    if (!packetRef.current || reducedMotion) return;
    progressRef.current = THREE.MathUtils.damp(progressRef.current, targetProgress, 8, delta);
    packetRef.current.position.copy(curve.getPoint(progressRef.current));
  });

  return (
    <group>
      <Line
        points={points}
        color={path.color}
        lineWidth={path.selected ? 2.2 : 0.8}
        transparent
        opacity={opacity}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(path.request);
        }}
      />
      {path.active || path.selected ? (
        <mesh ref={packetRef} position={curve.getPoint(targetProgress)}>
          <sphereGeometry args={[path.selected ? 0.09 : 0.055, 12, 12]} />
          <meshBasicMaterial color={path.color} transparent opacity={hasSelection && !path.selected ? 0.15 : 1} />
        </mesh>
      ) : null}
    </group>
  );
}

function Node3D({ node, selected, onClick, portalTarget }) {
  const point = toPoint(node);
  const isProvider = node.type === "provider";
  return (
    <Html position={point} center zIndexRange={[20, 0]} portal={portalTarget}>
      <button
        type="button"
        onClick={() => onClick?.(node)}
        className={cn("command-scene-node command-scene-node-3d", selected && "is-selected", node.error && "is-error", !node.active && "is-idle")}
        aria-label={`${node.label}, ${node.active || 0} active requests`}
      >
        {isProvider ? (
          <ProviderIcon providerId={node.provider} alt="" size={25} className="shrink-0 rounded-md" fallbackText={node.label.slice(0, 2).toUpperCase()} />
        ) : (
          <span className="command-node-icon material-symbols-outlined">key</span>
        )}
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[11px] font-semibold text-text-main">{node.label}</span>
          <span className="mt-0.5 block truncate font-mono text-[9px] text-text-muted">{node.sublabel}</span>
        </span>
        {node.active > 0 ? <span className="command-node-count">{node.active}</span> : null}
      </button>
    </Html>
  );
}

function KeyNodes3D({ nodes, selectedPath, onClick, portalTarget }) {
  if (!nodes.length) return null;
  return (
    <Html position={[-3.52, 0, 0]} center zIndexRange={[20, 0]} portal={portalTarget}>
      <div className="flex w-[168px] flex-col" style={{ gap: 31 }}>
        {nodes.map((node) => (
          <button
            key={`key-label-${node.id}`}
            type="button"
            onClick={() => onClick?.(node)}
            className={cn("command-scene-node command-scene-node-3d", selectedPath?.key.id === node.id && "is-selected", !node.active && "is-idle")}
            aria-label={`${node.label}, ${node.active || 0} active requests`}
          >
            <span className="command-node-icon material-symbols-outlined">key</span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[11px] font-semibold text-text-main">{node.label}</span>
              <span className="mt-0.5 block truncate font-mono text-[9px] text-text-muted">{node.sublabel}</span>
            </span>
            {node.active > 0 ? <span className="command-node-count">{node.active}</span> : null}
          </button>
        ))}
      </div>
    </Html>
  );
}

function RouterCore({ active, portalTarget }) {
  const groupRef = useRef(null);
  useFrame((_, delta) => {
    if (!groupRef.current) return;
    const target = active > 0 ? 1.035 : 1;
    const scale = THREE.MathUtils.damp(groupRef.current.scale.x, target, 6, delta);
    groupRef.current.scale.setScalar(scale);
  });
  return (
    <group ref={groupRef}>
      <mesh rotation={[0.15, 0.35, 0]}>
        <icosahedronGeometry args={[0.48, 1]} />
        <meshStandardMaterial color={active ? "#6366f1" : "#30375c"} emissive={active ? "#3730a3" : "#11152a"} emissiveIntensity={active ? 0.75 : 0.3} roughness={0.28} metalness={0.65} />
      </mesh>
      <mesh scale={1.35}>
        <icosahedronGeometry args={[0.48, 1]} />
        <meshBasicMaterial color={active ? "#818cf8" : "#4c5578"} wireframe transparent opacity={active ? 0.25 : 0.12} />
      </mesh>
      <Html position={[0, -0.95, 0]} center zIndexRange={[20, 0]} portal={portalTarget}>
        <div className="w-28 text-center">
          <div className="text-[11px] font-bold tracking-[0.18em] text-text-main">HYDRA</div>
          <div className="mt-1 font-mono text-[9px] text-brand-400">{active} LIVE ROUTES</div>
        </div>
      </Html>
    </group>
  );
}

function CameraFocus({ focused, reducedMotion }) {
  const { camera, controls } = useThree();
  const target = useMemo(() => new THREE.Vector3(0, focused ? 0.45 : 0.8, focused ? 7.2 : 8.6), [focused]);

  useEffect(() => {
    if (!reducedMotion) return;
    camera.position.copy(target);
    controls?.update();
  }, [camera, controls, reducedMotion, target]);

  useFrame((_, delta) => {
    if (reducedMotion) return;
    camera.position.lerp(target, 1 - Math.exp(-4 * delta));
    controls?.update();
  });
  return null;
}

function Scene({ model, selectedRequestId, selectedProvider, onSelectRequest, onSelectProvider, onSelectKey, reducedMotion, portalTarget, replayEvent }) {
  const selectedPath = model.paths.find((path) => path.selected);
  return (
    <>
      <ambientLight intensity={1.15} />
      <directionalLight position={[2, 5, 7]} intensity={2.2} color="#c7d2fe" />
      <pointLight position={[0, 0, 2]} intensity={12} distance={5} color="#6366f1" />
      <gridHelper args={[14, 14, "#252c4a", "#151a30"]} position={[0, -3.15, -0.6]} />
      <CameraFocus focused={!!selectedRequestId} reducedMotion={reducedMotion} />
      {model.paths.map((path) => (
        <Route key={`route-${path.id}`} path={path} hasSelection={!!selectedRequestId} reducedMotion={reducedMotion} onSelect={onSelectRequest} replayEvent={replayEvent} />
      ))}
      <KeyNodes3D nodes={model.keys} selectedPath={selectedPath} onClick={onSelectKey} portalTarget={portalTarget} />
      <RouterCore active={model.router.active} portalTarget={portalTarget} />
      {model.providers.map((node) => (
        <Node3D key={`provider-node-${node.id}`} node={node} selected={selectedProvider === node.provider || selectedPath?.provider.id === node.id} onClick={onSelectProvider} portalTarget={portalTarget} />
      ))}
      <OrbitControls
        makeDefault
        enablePan={false}
        enableDamping={!reducedMotion}
        dampingFactor={0.08}
        minDistance={6}
        maxDistance={12}
        minPolarAngle={Math.PI / 3}
        maxPolarAngle={Math.PI / 1.8}
        minAzimuthAngle={-Math.PI / 5}
        maxAzimuthAngle={Math.PI / 5}
      />
    </>
  );
}

export default function RoutingScene3D(props) {
  const containerRef = useRef(null);
  const [pageVisible, setPageVisible] = useState(true);

  useEffect(() => {
    const update = () => setPageVisible(!document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  return (
    <div ref={containerRef} className="command-scene-3d" aria-label="Interactive 3D routing topology">
      <Canvas
        dpr={[1, 1.5]}
        camera={{ position: [0, 0.8, 8.6], fov: 45, near: 0.1, far: 60 }}
        frameloop={props.paused || props.reducedMotion || !pageVisible ? "demand" : "always"}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        onCreated={({ gl }) => gl.setClearColor("#000000", 0)}
      >
        <Scene {...props} portalTarget={containerRef} />
      </Canvas>
      {props.replayEvent ? (
        <div className="command-replay-event" role="status">
          <span className="material-symbols-outlined">replay</span>
          <span>{props.replayEvent.label || props.replayEvent.type}</span>
        </div>
      ) : null}
      <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border dark:border-white/[0.06] bg-surface/80 dark:bg-black/20 px-3 py-1 text-[9px] text-text-muted backdrop-blur-md">
        <span className="material-symbols-outlined text-[13px]">3d_rotation</span>
        Drag to orbit · scroll to zoom · select a route
      </div>
    </div>
  );
}
