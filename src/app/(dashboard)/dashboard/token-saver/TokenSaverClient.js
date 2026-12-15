"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  Input,
  PageHeader,
  Select,
  StatTileCard,
  StatusBadge,
  Toggle,
} from "@/shared/components";
import { cn } from "@/shared/utils/cn";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { getCurrentLocale, onLocaleChange } from "@/i18n/runtime";
import {
  WENYAN_LOCALES,
  CAVEMAN_LEVELS,
  PONYTAIL_LEVELS,
} from "../endpoint/endpointConstants";

const fmtTokens = (value) => {
  const n = Number(value) || 0;
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
};

export default function TokenSaverClient() {
  const [rtkEnabled, setRtkEnabledState] = useState(true);
  const [headroomEnabled, setHeadroomEnabled] = useState(false);
  const [headroomUrl, setHeadroomUrl] = useState("http://localhost:8787");
  const [headroomTimeoutMs, setHeadroomTimeoutMs] = useState(3000);
  const [headroomStatus, setHeadroomStatus] = useState({
    installed: false,
    running: false,
    python: null,
    loading: true,
  });
  const [headroomActionLoading, setHeadroomActionLoading] = useState(false);
  const [headroomActionError, setHeadroomActionError] = useState("");
  const [headroomExtras, setHeadroomExtras] = useState({
    version: null,
    extras: { code: false, ml: false },
    available: ["code", "ml"],
    loading: false,
  });
  const [pendingExtras, setPendingExtras] = useState([]);
  const [extrasActionLoading, setExtrasActionLoading] = useState(false);
  const [extrasActionError, setExtrasActionError] = useState("");
  const [removingExtra, setRemovingExtra] = useState(null);
  const [installLog, setInstallLog] = useState("");
  const [extrasConfirm, setExtrasConfirm] = useState(null);
  const [codeAware, setCodeAware] = useState(false);
  const [kompress, setKompress] = useState(true);
  const [restartingProxy, setRestartingProxy] = useState(false);
  const logPollRef = useRef(null);
  const [cavemanEnabled, setCavemanEnabled] = useState(false);
  const [cavemanLevel, setCavemanLevel] = useState("full");
  const [ponytailEnabled, setPonytailEnabled] = useState(false);
  const [ponytailLevel, setPonytailLevel] = useState("full");
  const [customPromptEnabled, setCustomPromptEnabled] = useState(false);
  const [customPrompt, setCustomPrompt] = useState("");
  const [locale, setLocale] = useState("en");
  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocale(getCurrentLocale());
    return onLocaleChange(() => setLocale(getCurrentLocale()));
  }, []);

  const isWenyanLocale = WENYAN_LOCALES.includes(locale);
  const visibleCavemanLevels = isWenyanLocale
    ? CAVEMAN_LEVELS
    : CAVEMAN_LEVELS.filter((level) => !level.wenyan);

  const patchSetting = async (patch) => {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      return res.ok;
    } catch (error) {
      console.log("Error updating setting:", error);
      return false;
    }
  };

  useEffect(() => {
    const current = CAVEMAN_LEVELS.find((level) => level.id === cavemanLevel);
    if (current?.wenyan && !isWenyanLocale) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCavemanLevel("ultra");
      patchSetting({ cavemanLevel: "ultra" });
    }
  }, [isWenyanLocale, cavemanLevel]);

  const handleRtkEnabled = async (value) => {
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rtkEnabled: value }),
    });
    if (res.ok) setRtkEnabledState(value);
  };

  const handleCavemanEnabled = (value) => {
    setCavemanEnabled(value);
    patchSetting({ cavemanEnabled: value });
  };

  const handleHeadroomEnabled = (value) => {
    const nextUrl = headroomUrl.trim() || "http://localhost:8787";
    setHeadroomUrl(nextUrl);
    setHeadroomEnabled(value);
    patchSetting({ headroomEnabled: value, headroomUrl: nextUrl });
  };

  const handleHeadroomUrlBlur = async () => {
    const next = headroomUrl.trim() || "http://localhost:8787";
    setHeadroomUrl(next);
    await patchSetting({ headroomUrl: next });
    refreshHeadroomStatus();
  };

  const refreshHeadroomStatus = useCallback(async () => {
    setHeadroomStatus((current) => ({ ...current, loading: true }));
    try {
      const res = await fetch("/api/headroom/status", {
        headers: { "Cache-Control": "no-store" },
      });
      const data = await res.json();
      setHeadroomStatus({ ...data, loading: false });
      if (!data?.installed) {
        setHeadroomExtras({
          version: null,
          extras: { code: false, ml: false },
          available: ["code", "ml"],
          loading: false,
        });
        setPendingExtras([]);
        return;
      }
      try {
        const extrasRes = await fetch("/api/headroom/extras", {
          headers: { "Cache-Control": "no-store" },
        });
        if (!extrasRes.ok) throw new Error("extras status failed");
        const extrasData = await extrasRes.json();
        setHeadroomExtras((current) => ({
          ...current,
          version: extrasData.version ?? null,
          extras: extrasData.extras || { code: false, ml: false },
          available: extrasData.available || ["code", "ml"],
          loading: false,
        }));
        setPendingExtras([]);
      } catch {
        setHeadroomExtras({
          version: null,
          extras: { code: false, ml: false },
          available: ["code", "ml"],
          loading: false,
        });
        setPendingExtras([]);
      }
    } catch {
      setHeadroomStatus({
        installed: false,
        running: false,
        python: null,
        loading: false,
      });
      setHeadroomExtras({
        version: null,
        extras: { code: false, ml: false },
        available: ["code", "ml"],
        loading: false,
      });
      setPendingExtras([]);
    }
  }, []);

  const handleHeadroomStart = useCallback(async () => {
    setHeadroomActionError("");
    setHeadroomActionLoading(true);
    try {
      const res = await fetch("/api/headroom/start", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to start proxy");
      await refreshHeadroomStatus();
    } catch (error) {
      setHeadroomActionError(error.message);
    } finally {
      setHeadroomActionLoading(false);
    }
  }, [refreshHeadroomStatus]);

  const handleHeadroomStop = useCallback(async () => {
    setHeadroomActionLoading(true);
    try {
      const res = await fetch("/api/headroom/stop", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to stop proxy");
      await refreshHeadroomStatus();
    } catch (error) {
      setHeadroomActionError(error.message);
    } finally {
      setHeadroomActionLoading(false);
    }
  }, [refreshHeadroomStatus]);

  const togglePendingExtra = (extra) => {
    setPendingExtras((current) =>
      current.includes(extra)
        ? current.filter((item) => item !== extra)
        : [...current, extra]
    );
  };

  const startLogPolling = useCallback(() => {
    setInstallLog("");
    if (logPollRef.current) clearInterval(logPollRef.current);
    const tick = async () => {
      try {
        const res = await fetch("/api/headroom/extras?log=1", {
          headers: { "Cache-Control": "no-store" },
        });
        const data = await res.json().catch(() => ({}));
        if (typeof data.log === "string") setInstallLog(data.log);
      } catch {}
    };
    tick();
    logPollRef.current = setInterval(tick, 1500);
  }, []);

  const stopLogPolling = useCallback(() => {
    if (logPollRef.current) {
      clearInterval(logPollRef.current);
      logPollRef.current = null;
    }
  }, []);

  useEffect(() => () => stopLogPolling(), [stopLogPolling]);

  const installExtrasConfirmed = useCallback(async () => {
    if (pendingExtras.length === 0) return;
    setExtrasActionLoading(true);
    setExtrasActionError("");
    startLogPolling();
    try {
      const res = await fetch("/api/headroom/extras", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ extras: pendingExtras }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Install failed");
      setHeadroomExtras((current) => ({
        ...current,
        version: data.version ?? current.version,
        extras: data.extras || current.extras,
      }));
      setPendingExtras([]);
    } catch (error) {
      setExtrasActionError(error.message);
    } finally {
      stopLogPolling();
      setExtrasActionLoading(false);
    }
  }, [pendingExtras, startLogPolling, stopLogPolling]);

  const removeExtraConfirmed = useCallback(
    async (extra) => {
      setRemovingExtra(extra);
      setExtrasActionError("");
      startLogPolling();
      try {
        const res = await fetch("/api/headroom/extras", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ extras: [extra] }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Remove failed");
        setHeadroomExtras((current) => ({
          ...current,
          version: data.version ?? current.version,
          extras: data.extras || current.extras,
        }));
      } catch (error) {
        setExtrasActionError(error.message);
      } finally {
        stopLogPolling();
        setRemovingExtra(null);
      }
    },
    [startLogPolling, stopLogPolling]
  );

  const handleInstallExtras = useCallback(() => {
    if (pendingExtras.length === 0) return;
    if (pendingExtras.includes("ml")) {
      setExtrasConfirm({
        title: "Install [ml]",
        message: "[ml] downloads ~1 GB (torch + huggingface-hub). Continue?",
        confirmText: "Install",
        variant: "primary",
        onConfirm: installExtrasConfirmed,
      });
      return;
    }
    installExtrasConfirmed();
  }, [pendingExtras, installExtrasConfirmed]);

  const handleRemoveExtra = useCallback(
    (extra) => {
      setExtrasConfirm({
        title: `Remove [${extra}]`,
        message: `Remove [${extra}] and its packages?`,
        confirmText: "Remove",
        variant: "danger",
        onConfirm: () => removeExtraConfirmed(extra),
      });
    },
    [removeExtraConfirmed]
  );

  const toggleExtraActive = useCallback(
    async (extra, value) => {
      setExtrasActionError("");
      if (extra === "code") setCodeAware(value);
      if (extra === "ml") setKompress(value);
      const key = extra === "code" ? "headroomCodeAware" : "headroomKompress";
      await patchSetting({ [key]: value });
      if (!headroomStatus.running) return;
      setRestartingProxy(true);
      try {
        const res = await fetch("/api/headroom/restart", { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Restart failed");
        await refreshHeadroomStatus();
      } catch (error) {
        setExtrasActionError(error.message);
      } finally {
        setRestartingProxy(false);
      }
    },
    [headroomStatus.running, refreshHeadroomStatus]
  );

  const handleCavemanLevel = (level) => {
    setCavemanLevel(level);
    patchSetting({ cavemanLevel: level });
  };

  const handlePonytailEnabled = (value) => {
    setPonytailEnabled(value);
    patchSetting({ ponytailEnabled: value });
  };

  const handlePonytailLevel = (level) => {
    setPonytailLevel(level);
    patchSetting({ ponytailLevel: level });
  };

  const handleCustomPromptEnabled = (value) => {
    setCustomPromptEnabled(value);
    patchSetting({ customPromptEnabled: value });
  };

  const handleCustomPromptBlur = () => {
    patchSetting({ customPrompt });
  };
  const handleHeadroomTimeoutBlur = () => {
    const raw = Math.round(Number(headroomTimeoutMs));
    const next = Number.isFinite(raw) && raw > 0 ? raw : 3000;
    setHeadroomTimeoutMs(next);
    patchSetting({ headroomTimeoutMs: next });
  };

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const res = await fetch("/api/settings");
        if (res.ok) {
          const data = await res.json();
          setRtkEnabledState(data.rtkEnabled !== false);
          setHeadroomEnabled(!!data.headroomEnabled);
          setHeadroomUrl(data.headroomUrl || "http://localhost:8787");
          if (typeof data.headroomTimeoutMs === "number") {
            setHeadroomTimeoutMs(data.headroomTimeoutMs);
          }
          setCodeAware(data.headroomCodeAware === true);
          setKompress(data.headroomKompress !== false);
          setCavemanEnabled(!!data.cavemanEnabled);
          setCavemanLevel(data.cavemanLevel || "full");
          setPonytailEnabled(!!data.ponytailEnabled);
          setPonytailLevel(data.ponytailLevel || "full");
          setCustomPromptEnabled(!!data.customPromptEnabled);
          setCustomPrompt(data.customPrompt || "");
          refreshHeadroomStatus();
        }
      } catch {}
    };
    loadSettings();
  }, [
    refreshHeadroomStatus,
  ]);

  const headroomRunning = !!headroomStatus.running;
  const headroomStatusLabel = headroomStatus.loading
    ? "Checking…"
    : headroomRunning
      ? "Running"
      : headroomStatus.localUrl !== false && !headroomStatus.installed
        ? "Not installed"
        : headroomStatus.localUrl !== false
          ? "Stopped"
          : "External";
  const headroomLocalUrl = headroomStatus.localUrl !== false;
  const headroomCanStart = !!headroomStatus.canStart;
  const headroomManaged = headroomLocalUrl && !!headroomStatus.managedPid;

  const overallEnabled =
    rtkEnabled ||
    headroomEnabled ||
    cavemanEnabled ||
    ponytailEnabled ||
    customPromptEnabled;
  const activeProcessorCount = [
    rtkEnabled,
    headroomEnabled,
    cavemanEnabled,
    ponytailEnabled,
  ].filter(Boolean).length;
  const activeProcessors = [
    rtkEnabled && "RTK",
    headroomEnabled && "Headroom",
    cavemanEnabled && "Caveman",
    ponytailEnabled && "Ponytail",
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Token Saver"
        description="Prompt and image compression policies applied before provider routing"
        icon="savings"
        status={overallEnabled ? "running" : "disabled"}
        actions={
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => {
              refreshHeadroomStatus();
            }}
          >
            Refresh status
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTileCard
          label="Token Saver"
          value={overallEnabled ? "Enabled" : "Disabled"}
          hint={overallEnabled ? "Policies active before routing" : "Enable a processor to start"}
          color={overallEnabled ? "success" : "warning"}
          icon="power_settings_new"
        />
        <StatTileCard
          label="Estimated savings"
          value="60–90%"
          hint="RTK tool-output potential"
          color="success"
          icon="savings"
        />
        <StatTileCard
          label="Active processors"
          value={`${activeProcessorCount} of 4`}
          hint={activeProcessors.length ? activeProcessors.join(" · ") : "No policies active"}
          color="primary"
          icon="memory"
        />
      </div>

      <Card padding="sm">
        <div className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3 rounded-[10px] bg-bg-alt px-4 py-3">
            <span className="material-symbols-outlined text-[18px] text-text-muted">input</span>
            <div>
              <p className="text-xs text-text-subtle">Request</p>
              <p className="text-sm font-semibold text-text-main">Prompt + media</p>
            </div>
          </div>
          <span className="material-symbols-outlined rotate-90 text-[18px] text-text-subtle md:rotate-0">arrow_forward</span>
          <div className="flex min-w-0 flex-[1.4] items-center gap-3 rounded-[10px] bg-brand-500/10 px-4 py-3 ring-1 ring-brand-500/20">
            <span className="material-symbols-outlined text-[18px] text-brand-500">compress</span>
            <div className="min-w-0">
              <p className="text-xs text-text-subtle">Compression policy</p>
              <p className="truncate text-sm font-semibold text-text-main">
                {activeProcessors.length ? activeProcessors.join(" → ") : "No processor selected"}
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined rotate-90 text-[18px] text-text-subtle md:rotate-0">arrow_forward</span>
          <div className="flex min-w-0 flex-1 items-center gap-3 rounded-[10px] bg-bg-alt px-4 py-3">
            <span className="material-symbols-outlined text-[18px] text-text-muted">hub</span>
            <div>
              <p className="text-xs text-text-subtle">Provider</p>
              <p className="text-sm font-semibold text-text-main">Model routing</p>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card padding="sm" className="flex flex-col">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
                <span className="material-symbols-outlined text-[20px]">data_object</span>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-text-main">RTK</h2>
                  <StatusBadge status={rtkEnabled ? "running" : "disabled"} label={rtkEnabled ? "Enabled" : "Disabled"} />
                </div>
                <p className="mt-1 text-sm text-text-muted">Compress tool output before it reaches model context.</p>
              </div>
            </div>
            <Toggle checked={rtkEnabled} onChange={() => handleRtkEnabled(!rtkEnabled)} />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <Badge variant="info" icon="bolt">60–90% fewer input tokens</Badge>
            <a
              href="https://github.com/rtk-ai/rtk"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-500 hover:underline"
            >
              Configure
              <span className="material-symbols-outlined text-[14px]">open_in_new</span>
            </a>
          </div>
        </Card>

        <Card padding="sm" className="flex flex-col">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
                <span className="material-symbols-outlined text-[20px]">network_ping</span>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-text-main">Headroom</h2>
                  <StatusBadge
                    status={headroomRunning ? "running" : headroomStatusLabel === "External" ? "ready" : "stopped"}
                    label={headroomStatusLabel}
                  />
                </div>
                <p className="mt-1 text-sm text-text-muted">Compress prompts through /v1/compress before routing.</p>
              </div>
            </div>
            <Toggle checked={headroomEnabled} onChange={() => handleHeadroomEnabled(!headroomEnabled)} />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <Badge variant="info" icon="bolt">Prompt compression</Badge>
            <a href="#headroom-settings" className="text-xs font-semibold text-brand-500 hover:underline">Configure</a>
          </div>
          <details id="headroom-settings" className="group mt-3 rounded-[10px] border border-border-subtle bg-bg-alt">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-text-main">
              Advanced settings
              <span className="material-symbols-outlined text-[18px] text-text-muted transition-transform group-open:rotate-180">expand_more</span>
            </summary>
            <div className="space-y-4 border-t border-border-subtle p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-text-main">Runtime</p>
                  <p className="text-xs text-text-muted">Local proxy at {headroomUrl}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {headroomManaged ? (
                    <Button size="sm" variant="secondary" onClick={handleHeadroomStop} disabled={headroomActionLoading}>
                      {headroomActionLoading ? "Stopping…" : "Stop"}
                    </Button>
                  ) : headroomCanStart ? (
                    <Button size="sm" onClick={handleHeadroomStart} disabled={headroomActionLoading}>
                      {headroomActionLoading ? "Starting…" : "Start"}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => refreshHeadroomStatus()}>Recheck</Button>
                </div>
              </div>
              {headroomRunning ? (
                <a
                  href="/api/headroom/proxy/dashboard"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-500 hover:underline"
                >
                  Open Headroom dashboard
                  <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                </a>
              ) : null}
              <Input
                label="Proxy URL"
                value={headroomUrl}
                onChange={(event) => setHeadroomUrl(event.target.value)}
                onBlur={handleHeadroomUrlBlur}
                placeholder="http://localhost:8787"
                inputClassName="font-mono"
              />
              <Input
                label="Request timeout (ms)"
                type="number"
                value={String(headroomTimeoutMs)}
                onChange={(event) => setHeadroomTimeoutMs(event.target.value)}
                onBlur={handleHeadroomTimeoutBlur}
                placeholder="3000"
                inputClassName="font-mono"
              />
              {!headroomRunning && headroomLocalUrl && !headroomStatus.python ? (
                <p className="text-xs text-text-muted">Python ≥ 3.10 required for managed mode. Use an external proxy URL otherwise.</p>
              ) : null}
              {!headroomRunning && headroomLocalUrl && headroomStatus.python ? (
                <div className="rounded-[10px] bg-surface-2 p-3">
                  <p className="text-xs font-medium text-text-main">Install then start</p>
                  <div className="mt-2 flex items-center gap-2">
                    <code className="min-w-0 flex-1 overflow-x-auto rounded bg-bg px-2 py-1.5 text-xs">{'pip install "headroom-ai[proxy]"'}</code>
                    <Button size="xs" variant="ghost" onClick={() => copy('pip install "headroom-ai[proxy]"')}>
                      {copied ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>
              ) : null}
              {headroomStatus.installed ? (
                <div className="rounded-[10px] border border-border-subtle bg-surface-2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-text-main">
                      Compression extras{headroomExtras.version ? ` · v${headroomExtras.version}` : ""}
                    </span>
                    {headroomExtras.available.map((extra) => {
                      const installed = !!headroomExtras.extras[extra];
                      const pending = pendingExtras.includes(extra);
                      const title = extra === "code"
                        ? "tree-sitter AST compression for code responses"
                        : "Kompress-v2 HF model for prose and agentic traces (~+1 GB)";
                      if (installed) {
                        const active = extra === "code" ? codeAware : kompress;
                        return (
                          <div key={extra} className="flex items-center gap-2 rounded-[8px] border border-border bg-surface px-2 py-1.5 text-xs" title={title}>
                            <Toggle size="sm" checked={active} disabled={restartingProxy} onChange={() => toggleExtraActive(extra, !active)} />
                            <span className="font-semibold text-text-main">[{extra}]</span>
                            <button type="button" onClick={() => handleRemoveExtra(extra)} disabled={removingExtra === extra} className="text-red-500 hover:underline disabled:opacity-50">
                              {removingExtra === extra ? "Uninstalling…" : "Uninstall"}
                            </button>
                          </div>
                        );
                      }
                      return (
                        <label key={extra} className={cn("flex cursor-pointer items-center gap-2 rounded-[8px] border px-2 py-1.5 text-xs", pending ? "border-brand-500/40 bg-brand-500/10 text-brand-500" : "border-border text-text-muted")} title={title}>
                          <input type="checkbox" className="size-3" checked={pending} onChange={() => togglePendingExtra(extra)} />
                          <span className="font-semibold">[{extra}]</span>
                          <span>not installed</span>
                        </label>
                      );
                    })}
                    {pendingExtras.length > 0 ? (
                      <Button size="xs" onClick={handleInstallExtras} disabled={extrasActionLoading}>
                        {extrasActionLoading ? "Installing…" : `Install [proxy,${pendingExtras.join(",")}]`}
                      </Button>
                    ) : null}
                  </div>
                  <p className="mt-2 text-xs text-text-muted">Extra changes restart a running proxy. [ml] adds about 1 GB.</p>
                </div>
              ) : null}
              {headroomActionError ? <p className="text-xs text-red-500">{headroomActionError}</p> : null}
              {extrasActionError ? <p className="text-xs text-red-500">{extrasActionError}</p> : null}
              {restartingProxy ? <p className="text-xs text-text-muted">Restarting proxy…</p> : null}
              {(extrasActionLoading || removingExtra) && installLog ? (
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-[10px] bg-surface-2 p-3 text-[10px] leading-tight text-text-muted">{installLog}</pre>
              ) : null}
            </div>
          </details>
        </Card>

        <Card padding="sm" className="flex flex-col">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
                <span className="material-symbols-outlined text-[20px]">tune</span>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-text-main">Extra tools</h2>
                  <StatusBadge
                    status={cavemanEnabled ? "running" : "disabled"}
                    label={cavemanEnabled ? "Caveman enabled" : "Disabled"}
                  />
                </div>
                <p className="mt-1 text-sm text-text-muted">Shape model output and add custom system instructions.</p>
              </div>
            </div>
            <Toggle checked={cavemanEnabled} onChange={() => handleCavemanEnabled(!cavemanEnabled)} />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <Badge variant="info" icon="bolt">Up to 87% fewer output tokens</Badge>
            <a href="#extra-tools-settings" className="text-xs font-semibold text-brand-500 hover:underline">Configure</a>
          </div>
          <details id="extra-tools-settings" className="group mt-3 rounded-[10px] border border-border-subtle bg-bg-alt">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-text-main">
              Advanced settings
              <span className="material-symbols-outlined text-[18px] text-text-muted transition-transform group-open:rotate-180">expand_more</span>
            </summary>
            <div className="space-y-4 border-t border-border-subtle p-4">
              <div className="rounded-[10px] bg-surface-2 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-text-main">Caveman</p>
                    <p className="text-xs text-text-muted">Terse system prompt for compressed output.</p>
                  </div>
                  <Toggle checked={cavemanEnabled} onChange={() => handleCavemanEnabled(!cavemanEnabled)} />
                </div>
                <Select
                  className="mt-3"
                  label="Level"
                  value={cavemanLevel}
                  onChange={(event) => handleCavemanLevel(event.target.value)}
                  options={visibleCavemanLevels.map((level) => ({ value: level.id, label: level.label }))}
                />
                <p className="mt-1 text-xs text-text-muted">{CAVEMAN_LEVELS.find((level) => level.id === cavemanLevel)?.desc}</p>
              </div>
              <div className="rounded-[10px] bg-surface-2 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-text-main">Ponytail</p>
                    <p className="text-xs text-text-muted">Bias output toward minimal, reusable code.</p>
                  </div>
                  <Toggle checked={ponytailEnabled} onChange={() => handlePonytailEnabled(!ponytailEnabled)} />
                </div>
                <Select
                  className="mt-3"
                  label="Level"
                  value={ponytailLevel}
                  onChange={(event) => handlePonytailLevel(event.target.value)}
                  options={PONYTAIL_LEVELS.map((level) => ({ value: level.id, label: level.label }))}
                />
                <p className="mt-1 text-xs text-text-muted">{PONYTAIL_LEVELS.find((level) => level.id === ponytailLevel)?.desc}</p>
              </div>
              <div className="rounded-[10px] bg-surface-2 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-text-main">Custom system prompt</p>
                    <p className="text-xs text-text-muted">Append instructions independently of other policies.</p>
                  </div>
                  <Toggle checked={customPromptEnabled} onChange={() => handleCustomPromptEnabled(!customPromptEnabled)} />
                </div>
                {customPromptEnabled ? (
                  <textarea
                    id="custom-prompt"
                    aria-label="Custom system prompt"
                    value={customPrompt}
                    onChange={(event) => setCustomPrompt(event.target.value)}
                    onBlur={handleCustomPromptBlur}
                    rows={4}
                    placeholder="e.g. Prefer editing existing files over creating new ones."
                    className="mt-3 w-full rounded-[10px] border border-border bg-surface-2 p-3 text-sm text-text-main placeholder:text-text-subtle focus:border-brand-500/40 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                  />
                ) : null}
              </div>
            </div>
          </details>
        </Card>
      </div>

      <ConfirmModal
        isOpen={!!extrasConfirm}
        onClose={() => setExtrasConfirm(null)}
        onConfirm={() => {
          const confirm = extrasConfirm?.onConfirm;
          setExtrasConfirm(null);
          confirm?.();
        }}
        title={extrasConfirm?.title}
        message={extrasConfirm?.message}
        confirmText={extrasConfirm?.confirmText}
        variant={extrasConfirm?.variant}
      />
    </div>
  );
}
