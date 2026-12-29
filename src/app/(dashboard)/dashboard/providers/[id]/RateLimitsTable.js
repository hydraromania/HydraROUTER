"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Card, Button } from "@/shared/components";
import { getProviderAlias } from "@/shared/constants/providers";
import { useNotificationStore } from "@/store/notificationStore";
import EditRateLimitsModal from "./EditRateLimitsModal";

function Progress({ used, limit }) {
  if (!Number.isFinite(limit) || limit <= 0) return null;
  const percentage = Math.min(100, Math.round((used / limit) * 100));
  const color = percentage >= 100 ? "bg-red-500" : percentage >= 80 ? "bg-yellow-500" : "bg-brand-500";
  return <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10"><div className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${color}`} style={{ width: `${percentage}%` }} /></div>;
}

function cooldownUntil(row) {
  const lockUntil = row.modelLockUntil ? new Date(row.modelLockUntil).getTime() : 0;
  return Math.max(row.rateLimitedUntil || 0, Number.isFinite(lockUntil) ? lockUntil : 0);
}

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function statusOf(row, now) {
  if (row.manualBlockUntil > now) return { variant: "error", label: "Blocked" };
  const trackerUntil = row.rateLimitedUntil || 0;
  const until = cooldownUntil(row);
  if (until > now) {
    const trackerActive = trackerUntil > now;
    const daily = trackerActive && (row.cooldownKind === "rpd"
      || (row.rpd?.resetAt && trackerUntil >= row.rpd.resetAt - 1000));
    return {
      variant: "error",
      label: daily ? "Daily quota" : trackerActive ? "429 cooldown" : "Cooldown",
      until,
      title: row.quotaMessage || "",
    };
  }
  if (Number.isFinite(row.limits.rpd) && row.rpd.used >= row.limits.rpd) return { variant: "error", label: "RPD exhausted" };
  if (Number.isFinite(row.limits.rpm) && row.rpm.used >= row.limits.rpm) return { variant: "warning", label: "RPM exhausted" };
  if (Number.isFinite(row.limits.tpm) && row.tpm.used >= row.limits.tpm) return { variant: "warning", label: "TPM exhausted" };
  return { variant: "success", label: "OK" };
}

function Status({ row, now }) {
  const status = statusOf(row, now);
  const remaining = status.until ? ` · ${formatRemaining(status.until - now)}` : "";
  return <span title={status.title || ""}><Badge variant={status.variant} size="sm" dot>{status.label}{remaining}</Badge></span>;
}

function GroupStatus({ rows, now }) {
  const statuses = rows.map((row) => statusOf(row, now));
  const blocked = statuses.filter((status) => status.label === "Blocked").length;
  if (blocked === statuses.length) return <Badge variant="error" size="sm" dot>Blocked</Badge>;
  if (blocked > 0) return <Badge variant="warning" size="sm" dot>{blocked}/{statuses.length} blocked</Badge>;
  const limited = statuses.filter((status) => status.variant !== "success");
  if (!limited.length) return <Badge variant="success" size="sm" dot>OK</Badge>;
  if (limited.length === statuses.length && limited.every((status) => status.label === limited[0].label)) {
    return <Badge variant={limited[0].variant} size="sm" dot>{limited[0].label}</Badge>;
  }
  return <Badge variant="warning" size="sm" dot>{limited.length}/{statuses.length} limited</Badge>;
}

function Counter({ value, limit }) {
  return <div className="space-y-1"><div className="font-mono">{value}/{Number.isFinite(limit) ? limit : "∞"}</div><Progress used={value} limit={limit} /></div>;
}

function parseRpdCount(text) {
  const t = String(text).trim();
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

// Inline-editable "used" part of the RPD counter. Limit (YY) stays in the limits modal.
function EditableRpdUsed({ value, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(false);
  const saving = useRef(false);
  const reset = () => { setEditing(false); setError(false); setDraft(""); };
  const commit = (fromBlur) => {
    if (saving.current) return;
    const n = parseRpdCount(draft);
    if (n == null) { if (fromBlur) reset(); else setError(true); return; }
    reset();
    if (n !== value) {
      saving.current = true;
      Promise.resolve().then(() => onSave(n)).catch(() => {}).finally(() => { saving.current = false; });
    }
  };
  if (!editing) {
    return <button type="button" onClick={() => { setDraft(String(value)); setError(false); setEditing(true); }} title="Edit used RPD" className="cursor-text font-mono text-inherit underline decoration-dotted underline-offset-2 transition-colors hover:text-primary">{value}</button>;
  }
  return <input
    autoFocus
    type="number" min="0" step="1" inputMode="numeric"
    value={draft}
    onFocus={(e) => e.target.select()}
    onChange={(e) => { setDraft(e.target.value); setError(false); }}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(false); } else if (e.key === "Escape") { e.preventDefault(); reset(); } }}
    onBlur={() => commit(true)}
    title={error ? "Enter a non-negative whole number" : "Edit used RPD"}
    className={`w-16 rounded border bg-black/5 px-1 py-0 text-center font-mono text-xs outline-none dark:bg-white/10 ${error ? "border-red-500" : "border-transparent focus:border-primary"}`}
  />;
}

export default function RateLimitsTable({ providerId }) {
  const [rows, setRows] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState({});
  const [testing, setTesting] = useState({});
  const [busy, setBusy] = useState({});
  const [editing, setEditing] = useState(null);
  const [repairing, setRepairing] = useState(false);
  const notify = useNotificationStore();

  const load = useCallback(async () => {
    const response = await fetch(`/api/rate-limits?provider=${encodeURIComponent(providerId)}`, { cache: "no-store" });
    if (response.ok) setRows((await response.json()).rows || []);
  }, [providerId]);

  useEffect(() => {
    const initial = setTimeout(load, 0);
    const refresh = setInterval(load, 10000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearTimeout(initial); clearInterval(refresh); clearInterval(clock); };
  }, [load]);

  const groups = useMemo(() => rows.reduce((result, row) => { (result[row.modelId] ||= []).push(row); return result; }, {}), [rows]);

  const postAction = async (body, fallbackError) => {
    const response = await fetch("/api/rate-limits", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || fallbackError);
    return data;
  };

  const action = async (row, name) => {
    try {
      await postAction({ provider: providerId, model: row.modelId, keyId: row.keyId, action: name }, "Action failed");
      load();
    } catch (error) { notify.error(error.message); }
  };

  const handleRpdCommit = async (row, value) => {
    try {
      await postAction({ provider: providerId, model: row.modelId, keyId: row.keyId, action: "setCounter", counter: "rpd", value }, "Failed to set RPD");
      notify.success(`RPD set to ${value} for ${row.connectionName}`);
      await load();
    } catch (error) { notify.error(error.message); }
  };

  const handleGroupTest = async (modelId) => {
    const key = `group:${modelId}`;
    setTesting((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await fetch("/api/models/test-group", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, model: modelId }),
      });
      const data = await res.json();
      if (data.ok) notify.success(`Group test OK: ${data.passed}/${data.total} keys`);
      else notify.warning(`Group test: ${data.error || "completed"}`);
    } catch { notify.error("Group test request failed"); }
    finally { setTesting((prev) => { const n = { ...prev }; delete n[key]; return n; }); }
  };

  const groupAction = async (modelId, modelRows, name, successMessage, fallbackError) => {
    const key = `group:${modelId}`;
    setBusy((prev) => ({ ...prev, [key]: true }));
    try {
      await postAction({ provider: providerId, model: modelId, action: name }, fallbackError);
      notify.success(`${modelRows.length} connection(s) ${successMessage} for ${modelId}`);
      await load();
    } catch (error) { notify.error(error.message); }
    finally { setBusy((prev) => { const next = { ...prev }; delete next[key]; return next; }); }
  };

  const blockAll = (modelId, modelRows) => groupAction(modelId, modelRows, "blockManualAll", "blocked", "Block all failed");
  const unblockAll = (modelId, modelRows) => groupAction(modelId, modelRows, "unblockAll", "unblocked", "Unblock all failed");

  const unblockAllProvider = async () => {
    setBusy((prev) => ({ ...prev, all: true }));
    try {
      await postAction({ provider: providerId, action: "unblockAll" }, "Unblock all failed");
      notify.success(`Unblocked all models and connections for ${getProviderAlias(providerId)}`);
      await load();
    } catch (error) { notify.error(error.message); }
    finally { setBusy((prev) => { const next = { ...prev }; delete next.all; return next; }); }
  };

  const handleAutoRepair = async () => {
    setRepairing(true);
    try {
      const data = await postAction({ provider: providerId, action: "autoRepair" }, "Auto-repair failed");
      const repaired = data.repairedCooldowns || 0;
      const cleared = data.clearedLocks || 0;
      if (repaired || cleared) notify.success(`Auto-repair cleared ${repaired} stale cooldown(s) and ${cleared} expired lock(s)`);
      else notify.success("Auto-repair: nothing to fix");
      await load();
    } catch (error) { notify.error(error.message); }
    finally { setRepairing(false); }
  };

  const isPacedProvider = providerId === "gemini" || providerId === "nvidia";

  const pacedStats = useMemo(() => {
    if (!isPacedProvider) return null;
    const intervals = rows.map((row) => row.paceIntervalMs).filter((value) => Number.isFinite(value) && value > 0);
    return {
      keys: new Set(rows.map((row) => row.keyId)).size,
      exhausted: rows.filter((row) => Number.isFinite(row.limits?.rpd) && (row.rpd?.used || 0) >= row.limits.rpd).length,
      minInterval: intervals.length ? Math.min(...intervals) : null,
      maxInterval: intervals.length ? Math.max(...intervals) : null,
      resetHour: rows[0]?.limits?.rpdResetHour,
      resetTz: rows[0]?.limits?.resetTz,
    };
  }, [rows, isPacedProvider]);

  const handleTest = async (row) => {
    const key = `${row.keyId}:${row.modelId}`;
    setTesting((prev) => ({ ...prev, [key]: true }));
    try {
      const alias = getProviderAlias(providerId);
      const isProxy = String(row.keyId).startsWith("proxy:");
      const connectionId = isProxy ? null : row.keyId; // Internal ping doesn't support proxyId pin yet

      const res = await fetch("/api/models/test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${alias}/${row.modelId}`, kind: "llm", connectionId }),
      });
      const data = await res.json();
      if (data.ok) notify.success(`Test OK: ${row.modelId}`);
      else notify.warning(`Test failed: ${data.error || "not reachable"}`);
    } catch { notify.error("Test request failed"); }
    finally { setTesting((prev) => { const n = { ...prev }; delete n[key]; return n; }); }
  };

  const hasBlock = (modelRows) => modelRows.some((r) => r.manualBlockUntil > now || cooldownUntil(r) > now);
  const blockedRows = rows.filter((r) => r.manualBlockUntil > now || cooldownUntil(r) > now);
  const allBlocked = (modelRows) => modelRows.length > 0 && modelRows.every((r) => r.manualBlockUntil > now);

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Rate limits</h2>
          <p className="text-xs text-text-muted">Strict limits grouped by model and connection.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {isPacedProvider && (
            <Button size="sm" variant="secondary" icon="handyman" onClick={handleAutoRepair} disabled={repairing} title="Clear daily locks that local RPD usage does not support and drop expired model locks">
              {repairing ? "Repairing…" : "Auto-repair"}
            </Button>
          )}
          {blockedRows.length > 0 && (
            <Button size="sm" variant="primary" icon="lock_open" onClick={unblockAllProvider} disabled={busy.all} title="Clear manual blocks and active cooldowns for every model and connection">
              {busy.all ? "Unblocking…" : `Unblock all (${blockedRows.length})`}
            </Button>
          )}
          <button type="button" className="flex items-center gap-1 text-xs text-primary transition-colors duration-200 hover:text-primary/70" onClick={() => setEditing({ model: "", initial: {}, nonce: Date.now() })}>
            <span className="material-symbols-outlined text-[14px]">tune</span>Set limits for a model
          </button>
          <button type="button" className="text-xs text-primary transition-colors duration-200 hover:text-primary/70" onClick={load}>Refresh</button>
        </div>
      </div>
      {isPacedProvider && pacedStats && (
        <div className="mb-3 grid gap-2 rounded-xl border border-border/60 bg-surface-1/50 p-3 text-[11px] text-text-muted sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-start gap-2">
            <span className="material-symbols-outlined text-[15px] text-brand-500">speed</span>
            <div>
              <div className="font-medium text-text-main">Request pacing</div>
              <div>
                {pacedStats.minInterval ? `${(pacedStats.minInterval / 1000).toFixed(pacedStats.minInterval % 1000 ? 1 : 0)}s` : "1s"} / req
                {pacedStats.maxInterval && pacedStats.maxInterval > pacedStats.minInterval ? ` – ${(pacedStats.maxInterval / 1000).toFixed(pacedStats.maxInterval % 1000 ? 1 : 0)}s` : ""} {providerId === "gemini" ? "provider-wide" : "per key"}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <span className="material-symbols-outlined text-[15px] text-brand-500">key</span>
            <div>
              <div className="font-medium text-text-main">Keys monitored</div>
              <div>{pacedStats.keys} key{pacedStats.keys === 1 ? "" : "s"} · {providerId === "gemini" ? "shared queue · 5s minimum delay on 429" : "backoff doubles on 429"}</div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <span className="material-symbols-outlined text-[15px] text-brand-500">calendar_month</span>
            <div>
              <div className="font-medium text-text-main">Daily quota reset</div>
              <div>{Number.isFinite(pacedStats.resetHour) ? `${String(pacedStats.resetHour).padStart(2, "0")}:00` : "provider default"}{pacedStats.resetTz ? ` · ${pacedStats.resetTz}` : ""}</div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <span className="material-symbols-outlined text-[15px] text-brand-500">build</span>
            <div>
              <div className="font-medium text-text-main">Auto-repair</div>
              <div>{pacedStats.exhausted > 0 ? `${pacedStats.exhausted} model(s) at the RPD limit` : "No model at the RPD limit"} · daily locks only with RPD reached</div>
            </div>
          </div>
        </div>
      )}
      <div className="space-y-2">{Object.entries(groups).map(([modelId, modelRows], groupIndex) => {
        const isOpen = expanded[modelId] === true;
        const first = modelRows[0];
        return (
          <div key={modelId} className="overflow-hidden rounded-xl border border-border/70 transition-shadow duration-300 hover:shadow-md" style={{ animationDelay: `${Math.min(groupIndex * 40, 200)}ms` }}>
            <div className="flex flex-col gap-2 bg-surface-1/60 p-3 sm:flex-row sm:items-center">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setExpanded((current) => ({ ...current, [modelId]: !isOpen }))} aria-expanded={isOpen}>
                <span className={`material-symbols-outlined text-text-muted transition-transform duration-200 ease-out ${isOpen ? "rotate-90" : ""}`}>chevron_right</span>
                <span className="truncate font-mono text-sm font-semibold">{modelId}</span>
                <span className="whitespace-nowrap text-xs text-text-muted">{modelRows.length} connection{modelRows.length === 1 ? "" : "s"}</span>
                <GroupStatus rows={modelRows} now={now} />
              </button>
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <button type="button" className="flex items-center gap-1 text-xs text-text-muted transition-colors duration-200 hover:text-primary" onClick={() => setEditing({ model: modelId, initial: first.limits, nonce: Date.now() })} title="Edit rate limits for this model">
                  <span className="material-symbols-outlined text-[14px]">tune</span>
                </button>
                <Button size="sm" variant={allBlocked(modelRows) ? "secondary" : "danger"} onClick={() => blockAll(modelId, modelRows)} disabled={allBlocked(modelRows) || busy[`group:${modelId}`]} title="Block all keys for this model (manual, unlock only manually)">
                  {allBlocked(modelRows) ? "All blocked" : "Block all"}
                </Button>
                <Button size="sm" variant={hasBlock(modelRows) ? "primary" : "secondary"} onClick={() => unblockAll(modelId, modelRows)} disabled={!hasBlock(modelRows) || busy[`group:${modelId}`]} title="Unblock all keys for this model (manual blocks, cooldowns and model locks)">
                  {!hasBlock(modelRows) ? "None blocked" : "Unblock all"}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleGroupTest(modelId)} disabled={testing[`group:${modelId}`] || busy[`group:${modelId}`]} title="Test all keys for this model">
                  <span className={`material-symbols-outlined text-[13px]${testing[`group:${modelId}`] ? " animate-spin" : ""}`}>{testing[`group:${modelId}`] ? "progress_activity" : "science"}</span>
                </Button>
              </div>
            </div>
            <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}><div className="min-h-0 overflow-hidden"><div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-t border-border text-left text-text-muted"><th className="p-3">Connection</th><th className="p-3">RPM</th><th className="p-3">TPM</th><th className="p-3">RPD</th><th className="p-3">429s</th><th className="p-3">Status</th><th className="p-3" /></tr></thead><tbody>{modelRows.map((row, rowIndex) => {
              const testKey = `${row.keyId}:${row.modelId}`;
              return (
                <tr key={`${row.modelId}:${row.keyId}`} className="border-t border-border/50 opacity-0 fade-in" style={{ animationDelay: `${Math.min(rowIndex * 35, 180)}ms` }}>
                  <td className="p-3" title={row.quotaMessage || ""}>
                    <div className="flex items-center gap-1.5">
                      {String(row.keyId).startsWith("proxy:") && <span className="material-symbols-outlined text-[14px] text-text-muted">vpn_lock</span>}
                      {row.keyId === "noauth" && <span className="material-symbols-outlined text-[14px] text-text-muted">lan</span>}
                      <span className="font-medium">{row.connectionName}</span>
                      {row.quotaStrikes > 0 ? <span className="ml-1 text-text-muted">({row.quotaStrikes}✗)</span> : null}
                    </div>
                    {row.quotaMessage ? <div className="max-w-64 truncate text-[10px] text-text-muted">{row.quotaMessage}</div> : null}
                    {row.paceIntervalMs ? (
                      <div className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-text-muted" title="Current adaptive request pacing for this key">
                        <span className="material-symbols-outlined text-[11px]">speed</span>
                        {(row.paceIntervalMs / 1000).toFixed(row.paceIntervalMs % 1000 ? 1 : 0)}s / req
                      </div>
                    ) : null}
                  </td>
                  <td className="min-w-28 p-3"><Counter value={row.rpm.used} limit={row.limits.rpm} /></td>
                  <td className="min-w-28 p-3"><Counter value={row.tpm.used} limit={row.limits.tpm} /></td>
                  <td className="min-w-28 p-3"><div className="space-y-1"><div className="font-mono"><EditableRpdUsed value={row.rpd.used} onSave={(v) => handleRpdCommit(row, v)} /><span className="text-text-muted">/{Number.isFinite(row.limits.rpd) ? row.limits.rpd : "∞"}</span></div><Progress used={row.rpd.used} limit={row.limits.rpd} /></div></td>
                  <td className="p-3 font-mono">{row.count429 || 0}</td>
                  <td className="p-3"><Status row={row} now={now} /></td>
                  <td className="p-3 text-right flex items-center justify-end gap-1">
                    {row.manualBlockUntil > now ? <button className="text-primary hover:underline" onClick={() => action(row, "unblockManual")}>Unblock</button> : <button className="text-text-muted hover:text-red-500" onClick={() => action(row, "blockManual")} title="Block this model on this key (manual, unlock only manually)">Block</button>}
                    {row.manualBlockUntil <= now && (cooldownUntil(row) > now ? <button className="text-primary hover:underline" onClick={() => action(row, "unblock429")}>Clear cooldown</button> : <button className="text-text-muted hover:text-primary" onClick={() => action(row, "reset")} title="Reset"><span className="material-symbols-outlined text-[11px]">refresh</span></button>)}
                    <button className="text-text-muted hover:text-primary" onClick={() => handleTest(row)} disabled={testing[testKey]} title="Test model + key">
                      <span className={`material-symbols-outlined text-[13px]${testing[testKey] ? " animate-spin" : ""}`}>{testing[testKey] ? "progress_activity" : "science"}</span>
                    </button>
                  </td>
                </tr>
              );
            })}</tbody></table></div></div></div>
          </div>
        );
      })}</div>
      {!rows.length && <p className="py-4 text-center text-xs text-text-muted">No rate-limit data yet. Use “Set limits for a model” above to configure one.</p>}
      {editing && (
        <EditRateLimitsModal
          key={`${editing.model}:${editing.nonce}`}
          provider={providerId}
          model={editing.model}
          isOpen
          onClose={() => setEditing(null)}
          initial={editing.initial}
          onSaved={load}
        />
      )}
    </Card>
  );
}
