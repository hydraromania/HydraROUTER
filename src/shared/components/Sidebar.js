"use client";

import { useState, useEffect } from "react";
import PropTypes from "prop-types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { cn } from "@/shared/utils/cn";
import { APP_CONFIG, UPDATER_CONFIG } from "@/shared/constants/config";
import { MEDIA_PROVIDER_KINDS } from "@/shared/constants/providers";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import useSettingsStore from "@/store/settingsStore";
import Button from "./Button";
import { ConfirmModal } from "./Modal";

// const VISIBLE_MEDIA_KINDS = ["embedding", "image", "imageToText", "tts", "stt", "webSearch", "webFetch", "video", "music"];
const VISIBLE_MEDIA_KINDS = ["embedding", "image", "video", "tts", "stt", "systemone"];
// Combined entry: webSearch + webFetch share one page at /dashboard/media-providers/web
const COMBINED_WEB_ITEM = { id: "web", label: "Web Fetch & Search", icon: "travel_explore", href: "/dashboard/media-providers/web" };

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/dashboard/usage", label: "Usage & Analytics", icon: "bar_chart" },
  { href: "/dashboard/endpoint", label: "Endpoint & Key", icon: "api" },
];

const routingItems = [
  { href: "/dashboard/providers", label: "Providers", icon: "dns" },
  { href: "/dashboard/combos", label: "Combos", icon: "layers" },
  { href: "/dashboard/quota", label: "Quota Tracker", icon: "data_usage" },
];

const toolItems = [
  { href: "/dashboard/token-saver", label: "Token Saver", icon: "savings" },
  { href: "/dashboard/cli-tools", label: "CLI Tools", icon: "terminal" },
  { href: "/dashboard/basic-chat", label: "Basic Chat", icon: "chat" },
];

const debugItems = [
  { href: "/dashboard/console-log", label: "Console Log", icon: "terminal" },
  { href: "/dashboard/translator", label: "Translator", icon: "translate" },
];

const systemItems = [
  { href: "/dashboard/proxy-pools", label: "Proxy Pools", icon: "lan" },
  { href: "/dashboard/skills", label: "Skills", icon: "extension" },
  { href: "/dashboard/settings/pricing", label: "Pricing", icon: "payments" },
];

export default function Sidebar({ onClose, collapsed = false, onToggleCollapse }) {
  const pathname = usePathname();
  const isMediaRoute = pathname.startsWith("/dashboard/media-providers");
  const [mediaOpen, setMediaOpen] = useState(null);
  const [lastPath, setLastPath] = useState(pathname);
  const [isDisconnected, setIsDisconnected] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [shutdownCountdown, setShutdownCountdown] = useState(0);
  const [enableTranslator, setEnableTranslator] = useState(false);
  const { copied, copy } = useCopyToClipboard(2000);

  if (lastPath !== pathname) {
    setLastPath(pathname);
    setMediaOpen(null);
  }

  const mediaExpanded = !collapsed && (mediaOpen === null ? isMediaRoute : mediaOpen);

  const INSTALL_CMD = UPDATER_CONFIG.installCmdLatest;

  useEffect(() => {
    useSettingsStore.getState().fetchSettings().then((data) => {
      if (data?.enableTranslator) setEnableTranslator(true);
    });
  }, []);

  // Lazy check for new npm version in background after initial render
  useEffect(() => {
    const timer = setTimeout(() => {
      fetch("/api/version")
        .then(res => res.json())
        .then(data => { if (data.hasUpdate) setUpdateInfo(data); })
        .catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  const isActive = (href) => {
    if (href === "/dashboard") {
      return pathname === "/dashboard";
    }
    return pathname.startsWith(href);
  };

  // Open manual update panel (no countdown yet — user must click Copy to trigger shutdown)
  const handleUpdate = () => {
    setShowUpdateModal(false);
    setIsUpdating(true);
  };

  // Triggered by Copy button inside ManualUpdatePanel: copy + countdown + shutdown
  const handleCopyAndShutdown = async () => {
    try { await navigator.clipboard.writeText(INSTALL_CMD); } catch { /* clipboard blocked */ }
    copy(INSTALL_CMD);
    let remaining = UPDATER_CONFIG.shutdownCountdownSec;
    setShutdownCountdown(remaining);
    const timer = setInterval(() => {
      remaining -= 1;
      setShutdownCountdown(remaining);
      if (remaining <= 0) {
        clearInterval(timer);
        fetch("/api/version/shutdown", { method: "POST" }).catch(() => {});
        setIsDisconnected(true);
      }
    }, 1000);
  };

  const handleCancelUpdate = () => {
    setIsUpdating(false);
    setShutdownCountdown(0);
  };

  // Note: legacy updater poll removed. New flow: copy install cmd + shutdown server,
  // user runs the command manually in another terminal.


  return (
    <>
      <aside
        className={`flex min-h-full flex-col border-r border-border dark:border-white/[0.07] bg-sidebar shadow-[16px_0_40px_rgba(0,0,0,0.1)] dark:shadow-[16px_0_40px_rgba(0,0,0,0.22)] transition-[width] duration-200 ${collapsed ? "w-[76px]" : "w-64"}`}
        aria-label="Dashboard navigation"
      >
        {/* Logo */}
        <div className="px-4 pt-5 pb-4 flex flex-col gap-3">
          <Link href="/dashboard" title={collapsed ? APP_CONFIG.name : undefined} className={`flex items-center gap-3 group rounded-xl px-2 py-1.5 transition-colors hover:bg-slate-300/40 dark:hover:bg-white/5 ${collapsed ? "justify-center px-0" : ""}`}>
            <div className="flex items-center justify-center size-9 rounded-[11px] bg-gradient-to-br from-indigo-600 via-purple-600 to-pink-600 dark:from-indigo-500 dark:via-purple-500 dark:to-pink-500 shadow-[0_0_18px_rgba(99,102,241,0.2)] dark:shadow-[0_0_18px_rgba(99,102,241,0.35)] transition-transform group-hover:scale-105 duration-200">
              <span className="material-symbols-outlined text-white text-[20px] fill-1">hub</span>
            </div>
            {!collapsed ? <div className="flex flex-col min-w-0">
              <h1 className="text-[15px] font-bold tracking-tight text-text-main dark:text-white/90 group-hover:text-black dark:group-hover:text-white transition-colors truncate">
                {APP_CONFIG.name}
              </h1>
              <span className="text-[10px] uppercase tracking-widest text-text-muted dark:text-white/40">Control Plane · v{APP_CONFIG.version}</span>
            </div> : null}
          </Link>
          {updateInfo && !collapsed && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                Update available: v{updateInfo.latestVersion}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowUpdateModal(true)}
                  className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition-colors"
                >
                  Update now
                </button>
                <button
                  onClick={() => copy(INSTALL_CMD)}
                  title="Copy install command"
                  className="flex-1 text-left hover:opacity-80 transition-opacity min-w-0"
                >
                  <code className="block text-[10px] text-amber-800/80 dark:text-amber-300/80 font-mono truncate">
                    {copied ? "✓ copied!" : INSTALL_CMD}
                  </code>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 pb-4 overflow-y-auto custom-scrollbar">
          {[
            { label: "Overview", items: navItems },
            { label: "Routing", items: routingItems },
            { label: "Tools", items: toolItems },
          ].map((section) => (
            <div key={section.label} className="mb-4">
              {!collapsed ? <p className="px-3 pb-1.5 text-[10px] font-semibold text-text-muted dark:text-white/35 uppercase tracking-[0.14em]">
                {section.label}
              </p> : <div className="mx-3 mb-2 h-px bg-border dark:bg-white/[0.06]" />}
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <NavLink key={item.href} item={item} active={isActive(item.href)} onClick={onClose} collapsed={collapsed} />
                ))}
              </div>
            </div>
          ))}

          {/* Media Providers accordion */}
          <div className="mb-4">
            {!collapsed ? <p className="px-3 pb-1.5 text-[10px] font-semibold text-text-muted dark:text-white/35 uppercase tracking-[0.14em]">
              Media
            </p> : <div className="mx-3 mb-2 h-px bg-border dark:bg-white/[0.06]" />}
            <button
              type="button"
              onClick={() => collapsed ? onToggleCollapse?.() : setMediaOpen(!mediaExpanded)}
              title={collapsed ? "Media Providers" : undefined}
              aria-expanded={mediaExpanded}
              aria-controls="media-providers-nav"
              className={cn(
                "w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors group",
                collapsed && "justify-center px-0",
                pathname.startsWith("/dashboard/media-providers")
                  ? "bg-slate-300/60 dark:bg-white/10 text-text-main dark:text-white"
                  : "text-text-muted dark:text-white/60 hover:bg-slate-300/40 dark:hover:bg-white/5 hover:text-text-main dark:hover:text-white"
              )}
            >
              <span className="material-symbols-outlined text-[18px]">perm_media</span>
              {!collapsed ? <span className="text-[13px] font-medium flex-1 text-left">Media Providers</span> : null}
              {!collapsed ? <span
                className="material-symbols-outlined text-[16px] transition-transform duration-200"
                style={{ transform: mediaExpanded ? "rotate(180deg)" : "rotate(0deg)" }}
              >
                expand_more
              </span> : null}
            </button>
            {mediaExpanded && (
              <motion.div
                id="media-providers-nav"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                transition={{ duration: 0.18 }}
                className="overflow-hidden"
              >
                <div className="pl-3 pt-1 space-y-0.5">
                  {MEDIA_PROVIDER_KINDS.filter((k) => VISIBLE_MEDIA_KINDS.includes(k.id)).map((kind) => (
                    <Link
                      key={kind.id}
                      href={`/dashboard/media-providers/${kind.id}`}
                      onClick={onClose}
                      aria-current={pathname.startsWith(`/dashboard/media-providers/${kind.id}`) ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors",
                        pathname.startsWith(`/dashboard/media-providers/${kind.id}`)
                          ? "bg-brand-500/10 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300"
                          : "text-text-muted dark:text-white/50 hover:bg-slate-300/40 dark:hover:bg-white/5 hover:text-text-main dark:hover:text-white"
                      )}
                    >
                      <span className="material-symbols-outlined text-[16px]">{kind.icon}</span>
                      <span className="text-[13px]">{kind.label}</span>
                    </Link>
                  ))}
                  <Link
                    key={COMBINED_WEB_ITEM.id}
                    href={COMBINED_WEB_ITEM.href}
                    onClick={onClose}
                    aria-current={pathname.startsWith(COMBINED_WEB_ITEM.href) ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 px-3 py-2 rounded-lg transition-colors",
                      pathname.startsWith(COMBINED_WEB_ITEM.href)
                        ? "bg-brand-500/10 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300"
                        : "text-text-muted dark:text-white/50 hover:bg-slate-300/40 dark:hover:bg-white/5 hover:text-text-main dark:hover:text-white"
                    )}
                  >
                    <span className="material-symbols-outlined text-[16px]">{COMBINED_WEB_ITEM.icon}</span>
                    <span className="text-[13px]">{COMBINED_WEB_ITEM.label}</span>
                  </Link>
                </div>
              </motion.div>
            )}
          </div>

          <div className="mb-4">
            {!collapsed ? <p className="px-3 pb-1.5 text-[10px] font-semibold text-text-muted dark:text-white/35 uppercase tracking-[0.14em]">
              Observability
            </p> : <div className="mx-3 mb-2 h-px bg-border dark:bg-white/[0.06]" />}
            <div className="space-y-0.5">
              {debugItems.map((item) => {
                const show = item.href !== "/dashboard/translator" || enableTranslator;
                return show ? (
                  <NavLink key={item.href} item={item} active={isActive(item.href)} onClick={onClose} collapsed={collapsed} />
                ) : null;
              })}
            </div>
          </div>

          <div className="mb-4">
            {!collapsed ? <p className="px-3 pb-1.5 text-[10px] font-semibold text-text-muted dark:text-white/35 uppercase tracking-[0.14em]">
              System
            </p> : <div className="mx-3 mb-2 h-px bg-border dark:bg-white/[0.06]" />}
            <div className="space-y-0.5">
              {systemItems.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(item.href)} onClick={onClose} collapsed={collapsed} />
              ))}
              <NavLink
                item={{ href: "/dashboard/profile", label: "Settings", icon: "settings" }}
                active={isActive("/dashboard/profile")}
                onClick={onClose}
                collapsed={collapsed}
              />
            </div>
          </div>
        </nav>
        {onToggleCollapse ? (
          <div className="border-t border-border dark:border-white/[0.06] p-3">
            <button
              type="button"
              onClick={onToggleCollapse}
              className={`flex h-9 w-full items-center rounded-xl text-text-muted dark:text-white/45 transition-colors hover:bg-slate-300/40 dark:hover:bg-white/5 hover:text-text-main dark:hover:text-white ${collapsed ? "justify-center" : "gap-3 px-3"}`}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <span className="material-symbols-outlined text-[18px]">{collapsed ? "left_panel_open" : "left_panel_close"}</span>
              {!collapsed ? <span className="text-xs font-medium">Collapse navigation</span> : null}
            </button>
          </div>
        ) : null}
      </aside>


      {/* Update Confirmation Modal */}
      <ConfirmModal
        isOpen={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        onConfirm={handleUpdate}
        title="Update HydraROUTER"
        message={`Show install command for v${updateInfo?.latestVersion || ""}? You can copy it and shutdown to install manually.`}
        confirmText="Show Command"
        cancelText="Cancel"
        variant="primary"
      />

      {/* Disconnected / Updating Overlay */}
      {(isDisconnected || isUpdating) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6">
          {isUpdating ? (
            <ManualUpdatePanel
              latestVersion={updateInfo?.latestVersion}
              installCmd={INSTALL_CMD}
              copied={copied}
              onCopyAndShutdown={handleCopyAndShutdown}
              onCancel={handleCancelUpdate}
              countdown={shutdownCountdown}
              isDisconnected={isDisconnected}
            />
          ) : (
            <div className="text-center p-8">
              <div className="flex items-center justify-center size-16 rounded-full bg-red-500/20 text-red-500 mx-auto mb-4">
                <span className="material-symbols-outlined text-[32px]">power_off</span>
              </div>
              <h2 className="text-xl font-semibold text-white mb-2">Server Disconnected</h2>
              <p className="text-text-muted mb-6">The proxy server has been stopped.</p>
              <Button variant="secondary" onClick={() => globalThis.location.reload()}>
                Reload Page
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

Sidebar.propTypes = {
  onClose: PropTypes.func,
  collapsed: PropTypes.bool,
  onToggleCollapse: PropTypes.func,
};

function NavLink({ item, active, onClick, collapsed = false }) {
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded-xl transition-colors duration-200 group relative",
        collapsed && "justify-center px-0",
        active
          ? "bg-brand-500/12 text-brand-700 dark:bg-white/10 dark:text-white"
          : "text-text-muted hover:bg-slate-300/40 hover:text-text-main dark:text-white/55 dark:hover:bg-white/5 dark:hover:text-white"
      )}
    >
      {active && (
        <motion.span
          layoutId="active-nav"
          className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-brand-600 dark:bg-brand-400"
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
        />
      )}
      <span
        className={cn(
          "material-symbols-outlined text-[19px] transition-colors",
          active ? "text-brand-600 dark:text-brand-300 fill-1" : "group-hover:text-brand-600 dark:group-hover:text-brand-300"
        )}
      >
        {item.icon}
      </span>
      {!collapsed ? <span className="text-[13px] font-medium tracking-wide truncate">{item.label}</span> : null}
    </Link>
  );
}

function ManualUpdatePanel({ latestVersion, installCmd, copied, onCopyAndShutdown, onCancel, countdown, isDisconnected }) {
  const isCountingDown = countdown > 0;
  return (
    <div className="w-full max-w-lg rounded-xl bg-surface border border-border p-6 text-text-main shadow-xl">
      <div className="flex items-center gap-3 mb-4">
        <div className="flex items-center justify-center size-11 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400">
          <span className="material-symbols-outlined text-[24px]">content_copy</span>
        </div>
        <div>
          <h2 className="text-lg font-semibold">Update HydraROUTER{latestVersion ? ` to v${latestVersion}` : ""}</h2>
          <p className="text-xs text-text-muted">
            {isDisconnected
              ? "Server stopped. Paste the command into a terminal to install."
              : isCountingDown
                ? `Command copied. Server will stop in ${countdown}s...`
                : "Click the button below to copy the install command and shutdown."}
          </p>
        </div>
      </div>

      <p className="text-sm font-medium mb-2">Install command:</p>
      <div className="w-full px-3 py-2 rounded bg-surface-2 mb-4 border border-border">
        <code className="text-xs font-mono text-amber-700 dark:text-amber-400 break-all">{installCmd}</code>
      </div>

      <ol className="text-xs text-text-muted space-y-1 list-decimal list-inside mb-4">
        <li>Click <strong>Copy & Shutdown</strong> below.</li>
        <li>Paste the command into your terminal and press Enter.</li>
        <li>Run <code className="px-1 rounded bg-surface-2 text-green-700 dark:text-green-400">HydraROUTER</code> again after install.</li>
      </ol>

      {isDisconnected ? (
        <Button variant="secondary" fullWidth onClick={() => globalThis.location.reload()}>
          Reload Page
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={isCountingDown}>
            Cancel
          </Button>
          <Button variant="primary" fullWidth onClick={onCopyAndShutdown} disabled={isCountingDown}>
            {copied ? "✓ Copied — shutting down..." : isCountingDown ? `Shutting down in ${countdown}s` : "Copy & Shutdown"}
          </Button>
        </div>
      )}
    </div>
  );
}

ManualUpdatePanel.propTypes = {
  latestVersion: PropTypes.string,
  installCmd: PropTypes.string.isRequired,
  copied: PropTypes.bool,
  onCopyAndShutdown: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  countdown: PropTypes.number,
  isDisconnected: PropTypes.bool,
};
