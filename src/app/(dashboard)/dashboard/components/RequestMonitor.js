"use client";

import { useCallback, useState, useEffect, useMemo, useRef } from "react";
import PropTypes from "prop-types";
import { Card, Button, Badge } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";
import { motion, AnimatePresence } from "framer-motion";
import RerouteModelModal from "./RerouteModelModal";

const KEYS_PAGE_SIZE = 5;
const KEYS_PAGE_STEP = 10;
const REQUESTS_PAGE_SIZE = 5;
const REQUESTS_PAGE_STEP = 10;

const cardMotion = {
  initial: { opacity: 0, y: 16, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, scale: 0.97 },
};

const rowMotion = {
  initial: { opacity: 0, x: -8 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: 8 },
};

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("ro-RO", { day: "2-digit", month: "short", year: "numeric" });
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return "—";
  const diff = Math.max(0, Date.now() - timestamp);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s în urmă`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m în urmă`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h în urmă`;
  return `${Math.floor(hours / 24)}z în urmă`;
}

// providerModel sometimes already carries the "provider/" prefix — never
// render it twice ("nvidia/nvidia/model").
function formatModel(req) {
  if (!req.providerModel) return req.clientModel;
  const provider = req.provider || "";
  const model = provider && req.providerModel.startsWith(`${provider}/`)
    ? req.providerModel
    : provider
      ? `${provider}/${req.providerModel}`
      : req.providerModel;
  return req.providerKeyName ? `${model} (${req.providerKeyName})` : model;
}

export default function RequestMonitor() {
  const [snapshot, setSnapshot] = useState({ keys: [], totals: { keys: 0, total: 0, active: 0, error: 0, completed: 0 } });
  const [internalModels, setInternalModels] = useState({});
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [selectedTargetModel, setSelectedTargetModel] = useState("");
  const [showRerouteModal, setShowRerouteModal] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [visibleKeyCount, setVisibleKeyCount] = useState(KEYS_PAGE_SIZE);
  const [visibleRequestCounts, setVisibleRequestCounts] = useState({});
  const [now, setNow] = useState(() => Date.now());
  const notify = useNotificationStore();
  const mountedRef = useRef(true);
  const serverOffsetRef = useRef(0);
  const serverNow = useCallback(() => Date.now() + serverOffsetRef.current, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let eventSource;
    let pollTimer;
    let stopped = false;

    const applySnapshot = (data) => {
      if (stopped || !mountedRef.current) return;
      setSnapshot({
        keys: Array.isArray(data?.keys) ? data.keys : [],
        totals: data?.totals || { keys: 0, total: 0, active: 0, error: 0, completed: 0 },
        generatedAt: data?.generatedAt,
      });
      if (data?.generatedAt) {
        serverOffsetRef.current = data.generatedAt - Date.now();
      }
    };

    const load = async () => {
      try {
        const response = await fetch("/api/monitoring/active", { cache: "no-store" });
        if (response.ok) applySnapshot(await response.json());
      } catch {}
    };

    try {
      eventSource = new EventSource("/api/monitoring/stream");
      eventSource.onmessage = (event) => {
        try {
          applySnapshot(JSON.parse(event.data));
        } catch {}
      };
      eventSource.onerror = () => {
        eventSource.close();
      };
    } catch {}

    load();
    pollTimer = setInterval(load, 1000);

    return () => {
      stopped = true;
      if (eventSource) eventSource.close();
      clearInterval(pollTimer);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, [serverNow]);

  // Safety net: keep the ordering contract even if the transport ever delivers
  // an unsorted payload — groups with active requests first, then by arrival.
  const orderedKeys = useMemo(() => {
    const list = [...(snapshot.keys || [])];
    list.sort((a, b) => {
      const aActive = (a.activeCount || 0) > 0 ? 0 : 1;
      const bActive = (b.activeCount || 0) > 0 ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return (b.latestStartTime || 0) - (a.latestStartTime || 0);
    });
    return list;
  }, [snapshot.keys]);

  const visibleKeys = useMemo(() => orderedKeys.slice(0, visibleKeyCount), [orderedKeys, visibleKeyCount]);
  const remainingKeys = Math.max(0, orderedKeys.length - visibleKeys.length);

  const openRerouteModal = async (req) => {
    setSelectedRequest(req);
    setSelectedTargetModel("");
    setShowRerouteModal(true);
    setLoadingModels(true);
    setInternalModels({});
    try {
      const res = await fetch("/api/monitoring/internal-models", { cache: "no-store" });
      if (!res.ok) throw new Error("Nu am putut prelua modelele interne");
      const data = await res.json();
      if (mountedRef.current) setInternalModels(data.providers || {});
    } catch {
      notify.error("Eroare la preluarea modelelor interne");
    } finally {
      if (mountedRef.current) setLoadingModels(false);
    }
  };

  const closeRerouteModal = () => {
    if (rerouting) return;
    setShowRerouteModal(false);
    setSelectedTargetModel("");
  };

  const handleReroute = async () => {
    if (!selectedRequest || !selectedTargetModel) return;
    setRerouting(true);
    try {
      const res = await fetch("/api/monitoring/reroute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: selectedRequest.id,
          targetModel: selectedTargetModel,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const wasCommitted = selectedRequest.hasStreamStarted || selectedRequest.isThinking;
        notify.success(
          wasCommitted
            ? `Cerere oprită. Următoarea încercare va folosi ${selectedTargetModel}.`
            : `Redirecționare către ${selectedTargetModel} inițiată.`
        );
        setShowRerouteModal(false);
        setSelectedTargetModel("");
      } else {
        notify.error(data.error || "Eroare la redirecționare");
      }
    } catch {
      notify.error("Eroare la trimiterea cererii de redirecționare");
    } finally {
      setRerouting(false);
    }
  };

  const handleStop = async (requestId) => {
    try {
      const res = await fetch("/api/monitoring/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        notify.success("Cerere oprită cu succes!");
      } else {
        notify.error(data.error || "Eroare la oprirea cererii");
      }
    } catch {
      notify.error("Eroare la trimiterea cererii de oprire");
    }
  };

  const showMoreRequests = (keyId) => {
    setVisibleRequestCounts((current) => ({
      ...current,
      [keyId]: (current[keyId] || REQUESTS_PAGE_SIZE) + REQUESTS_PAGE_STEP,
    }));
  };

  const totals = snapshot.totals || { keys: 0, total: 0, active: 0, error: 0, completed: 0 };

  return (
    <Card className="p-6 space-y-6">
      <div className="flex items-center justify-between border-b border-border pb-4 gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-primary/20 text-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">monitor_heart</span>
          </div>
          <div>
            <h2 className="text-lg font-semibold text-text-main">Monitorizare Cereri (Real-Time)</h2>
            <p className="text-xs text-text-muted">Status cereri active grupate pe Cheie (CLAUDE, HERMES, etc.)</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="secondary" size="sm" icon="key">{totals.keys} {totals.keys === 1 ? "cheie" : "chei"}</Badge>
          <Badge variant="primary" size="sm" dot animate={totals.active > 0}>
            {totals.active} {totals.active === 1 ? "activă" : "active"}
          </Badge>
          <Badge variant="error" size="sm" dot={totals.error > 0}>{totals.error} {totals.error === 1 ? "eroare" : "erori"}</Badge>
          <Badge variant="success" size="sm" dot={totals.completed > 0}>{totals.completed} finalizate</Badge>
        </div>
      </div>

      {orderedKeys.length === 0 ? (
        <motion.div
          key="empty"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="py-10 text-center text-text-muted text-sm"
        >
          <span className="material-symbols-outlined text-[36px] text-text-muted/40 mb-2 inline-block">inbox</span>
          <p>Nicio cerere activă în acest moment.</p>
        </motion.div>
      ) : (
        <div className="space-y-5">
          <AnimatePresence mode="popLayout" initial={false}>
            {visibleKeys.map((group, groupIndex) => {
              const requests = group.requests || [];
              const requestLimit = visibleRequestCounts[group.id] || REQUESTS_PAGE_SIZE;
              const visibleRequests = requests.slice(0, requestLimit);
              const remainingRequests = Math.max(0, requests.length - visibleRequests.length);
              const hasActive = (group.activeCount || 0) > 0;

              return (
                <motion.div
                  key={group.id}
                  layout
                  variants={cardMotion}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={{
                    layout: { type: "spring", stiffness: 260, damping: 28 },
                    duration: 0.28,
                    delay: Math.min(groupIndex * 0.045, 0.28),
                  }}
                  className={`border rounded-xl p-4 space-y-3 transition-colors ${
                    hasActive
                      ? "border-brand-500/40 bg-brand-500/[0.04] shadow-[0_0_24px_-12px_var(--color-brand-500)]"
                      : "border-border bg-surface-1/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <motion.span
                        className="material-symbols-outlined text-primary text-[18px]"
                        animate={hasActive ? { scale: [1, 1.15, 1] } : { scale: 1 }}
                        transition={hasActive ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
                      >
                        key
                      </motion.span>
                      <span className="font-semibold text-text-main text-sm truncate">{group.name}</span>
                      {hasActive && (
                        <Badge variant="primary" size="sm" dot animate>
                          {group.activeCount} activ{group.activeCount === 1 ? "ă" : "e"}
                        </Badge>
                      )}
                      <Badge variant="secondary" size="sm">{requests.length} cereri</Badge>
                    </div>
                    <span className="text-[11px] text-text-muted whitespace-nowrap">
                      ultima: {formatTimeAgo(group.latestStartTime)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                    <KeyInfoCell
                      icon="vpn_key"
                      label="Cheie"
                      value={group.maskedKey || "—"}
                      mono
                    />
                    <KeyInfoCell
                      icon="toggle_on"
                      label="Status cheie"
                      value={group.isActive === null ? "Necunoscută" : group.isActive ? "Activă" : "Inactivă"}
                      tone={group.isActive === null ? "muted" : group.isActive ? "success" : "error"}
                    />
                    <KeyInfoCell
                      icon="calendar_month"
                      label="Creată"
                      value={formatDate(group.createdAt)}
                    />
                    <KeyInfoCell
                      icon="shield_lock"
                      label="Acces"
                      value={
                        group.restricted
                          ? `Restricționat${group.allowedCount ? ` (${group.allowedCount})` : ""}`
                          : "Ne restricționat"
                      }
                      tone={group.restricted ? "warning" : "muted"}
                    />
                  </div>

                  <div className="divide-y divide-border-subtle overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-text-muted border-b border-border pb-2">
                          <th className="py-2 px-3">Model</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Răspuns Furnizor</th>
                          <th className="py-2 px-3">Stream</th>
                          <th className="py-2 px-3">Gândire (Thinking)</th>
                          <th className="py-2 px-3">Timp Scurs</th>
                          <th className="py-2 px-3 text-right">Acțiune</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        <AnimatePresence initial={false}>
                          {visibleRequests.map((req) => {
                            const startedAt = req.startTime || now;
                            const finishedAt = req.endTime || now;
                            const elapsedSec = Math.max(0, Math.floor((finishedAt - startedAt) / 1000));
                            const isThinkingNow = req.status === "active" && req.isThinking;
                            const thinkingStartedAt = req.thinkingStartTime || startedAt;
                            const thinkingSec = req.thinkingDurationMs
                              ? (req.thinkingDurationMs / 1000).toFixed(1)
                              : isThinkingNow
                                ? Math.max(0, Math.floor((now - thinkingStartedAt) / 1000)).toFixed(1)
                                : 0;

                            return (
                              <motion.tr
                                key={req.id}
                                layout
                                variants={rowMotion}
                                initial="initial"
                                animate="animate"
                                exit="exit"
                                transition={{ layout: { type: "spring", stiffness: 300, damping: 30 }, duration: 0.2 }}
                                className="hover:bg-surface-2/50 transition-colors"
                              >
                                <td className="py-3 px-3 font-mono font-medium text-text-main whitespace-nowrap">
                                  {formatModel(req)}
                                </td>
                                <td className="py-3 px-3">
                                  {req.status === "active" && (
                                    <Badge variant="primary" size="sm" dot animate>Activ</Badge>
                                  )}
                                  {req.status === "error" && (
                                    <Badge variant="error" size="sm" dot>{req.error || "Eroare"}</Badge>
                                  )}
                                  {req.status === "completed" && (
                                    <Badge variant="success" size="sm" dot>Finalizat</Badge>
                                  )}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {req.hasResponded ? (
                                    <span className="text-emerald-400 font-medium">✓ A început</span>
                                  ) : req.status === "active" ? (
                                    <span className="text-text-muted">În așteptare...</span>
                                  ) : (
                                    <span className="text-red-400 font-medium">Fără răspuns</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {req.hasStreamStarted ? (
                                    <span className="text-emerald-400 font-medium">✓ Transmite</span>
                                  ) : (
                                    <span className="text-text-muted">Inactiv</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 whitespace-nowrap">
                                  {isThinkingNow ? (
                                    <span className="text-amber-400 font-medium animate-pulse">
                                      ⏳ În gândire ({thinkingSec}s)
                                    </span>
                                  ) : req.thinkingDurationMs > 0 ? (
                                    <span className="text-text-muted">Terminat ({thinkingSec}s)</span>
                                  ) : (
                                    <span className="text-text-muted">-</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 font-mono text-text-main/80 whitespace-nowrap">
                                  {elapsedSec}s
                                </td>
                                <td className="py-3 px-3 text-right whitespace-nowrap">
                                  {req.status === "active" && (
                                    <div className="flex items-center justify-end gap-2">
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        icon="swap_horiz"
                                        onClick={() => openRerouteModal(req)}
                                      >
                                        Redirecționează
                                      </Button>
                                      <Button
                                        variant="danger"
                                        size="sm"
                                        icon="close"
                                        title="Oprește cererea"
                                        onClick={() => handleStop(req.id)}
                                      />
                                    </div>
                                  )}
                                </td>
                              </motion.tr>
                            );
                          })}
                        </AnimatePresence>
                      </tbody>
                    </table>
                  </div>

                  {remainingRequests > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="flex justify-center pt-1"
                    >
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="expand_more"
                        onClick={() => showMoreRequests(group.id)}
                      >
                        Încarcă mai multe cereri ({remainingRequests} rămase)
                      </Button>
                    </motion.div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>

          {remainingKeys > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex justify-center pt-2"
            >
              <Button
                variant="secondary"
                icon="expand_more"
                onClick={() => setVisibleKeyCount((current) => current + KEYS_PAGE_STEP)}
                className="w-full sm:w-auto"
              >
                Încarcă mai multe chei ({remainingKeys} rămase)
              </Button>
            </motion.div>
          )}
        </div>
      )}

      <RerouteModelModal
        key={showRerouteModal ? selectedRequest?.id || "open" : "closed"}
        isOpen={showRerouteModal}
        onClose={closeRerouteModal}
        onReload={() => selectedRequest && openRerouteModal(selectedRequest)}
        request={selectedRequest}
        requestModelLabel={selectedRequest ? formatModel(selectedRequest) : ""}
        now={now}
        providers={internalModels}
        loading={loadingModels}
        rerouting={rerouting}
        selectedTarget={selectedTargetModel}
        onSelectTarget={setSelectedTargetModel}
        onConfirm={handleReroute}
      />
    </Card>
  );
}

function KeyInfoCell({ icon, label, value, tone = "default", mono = false }) {
  const toneClass =
    tone === "success"
      ? "text-emerald-400"
      : tone === "error"
        ? "text-red-400"
        : tone === "warning"
          ? "text-amber-400"
          : tone === "muted"
            ? "text-text-muted"
            : "text-text-main";

  return (
    <div className="rounded-lg border border-border-subtle bg-surface-2/60 px-3 py-2 min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-text-muted">
        <span className="material-symbols-outlined text-[13px]">{icon}</span>
        {label}
      </div>
      <div className={`text-xs mt-0.5 truncate ${mono ? "font-mono" : ""} ${toneClass}`} title={String(value)}>
        {value}
      </div>
    </div>
  );
}

RequestMonitor.propTypes = {
  // no required props
};
