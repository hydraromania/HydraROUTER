"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { formatRequestModel, getRequestTone } from "./dashboardUtils";

const LINKS = [
  { id: "link-dashboard", title: "Routing command center", subtitle: "Live topology and requests", icon: "dashboard", href: "/dashboard", keywords: "overview home" },
  { id: "link-providers", title: "Providers", subtitle: "Manage provider connections", icon: "dns", href: "/dashboard/providers", keywords: "connections accounts" },
  { id: "link-combos", title: "Routing policies", subtitle: "Fallback, round robin, smart and fusion", icon: "layers", href: "/dashboard/combos", keywords: "combo strategy routing" },
  { id: "link-usage", title: "Usage & analytics", subtitle: "Historical tokens, cost and requests", icon: "bar_chart", href: "/dashboard/usage", keywords: "statistics cost tokens" },
  { id: "link-keys", title: "Endpoint & API keys", subtitle: "Client access and restrictions", icon: "key", href: "/dashboard/endpoint", keywords: "keys access endpoint" },
];

export default function CommandPalette({ requests, providers, onSelectRequest, onSelectProvider }) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matches = (...values) => !normalized || values.some((value) => String(value || "").toLowerCase().includes(normalized));
    const links = LINKS.filter((link) => matches(link.title, link.subtitle, link.keywords)).map((link) => ({ ...link, type: "link" }));
    const requestResults = requests.filter((request) => matches(request.id, request.clientModel, request.providerModel, request.keyName, request.provider)).slice(0, 6).map((request) => ({
      id: `request-${request.id}`,
      type: "request",
      title: request.clientModel || request.id,
      subtitle: `${request.keyName} → ${formatRequestModel(request)}`,
      icon: getRequestTone(request).icon,
      color: getRequestTone(request).color,
      request,
    }));
    const providerResults = providers.filter((provider) => matches(provider.provider, provider.name, provider.nodeName)).slice(0, 5).map((provider) => ({
      id: `provider-${provider.provider}`,
      type: "provider",
      title: provider.name || provider.provider,
      subtitle: `Filter live requests by ${provider.provider}`,
      provider: provider.provider,
    }));
    return normalized ? [...requestResults, ...providerResults, ...links].slice(0, 10) : [...requestResults.slice(0, 3), ...links].slice(0, 8);
  }, [query, requests, providers]);

  const execute = (result) => {
    if (!result) return;
    if (result.type === "link") router.push(result.href);
    if (result.type === "request") onSelectRequest(result.request);
    if (result.type === "provider") onSelectProvider(result.provider);
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
  };

  const onDialogKeyDown = (event) => {
    if (event.key !== "Tab") return;
    const focusable = [...event.currentTarget.querySelectorAll("input, button:not([disabled])")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const onInputKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => Math.min(results.length - 1, current + 1));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, current - 1));
    }
    if (event.key === "Enter") {
      event.preventDefault();
      execute(results[activeIndex]);
    }
  };

  return (
    <>
      <button type="button" className="command-header-action" onClick={() => setOpen(true)} title="Open command palette (Ctrl/Cmd + K)">
        <span className="material-symbols-outlined">search</span>
        <span className="hidden sm:inline">Command</span>
        <kbd className="ml-1 hidden rounded border border-white/10 px-1 font-mono text-[8px] text-text-subtle lg:inline">⌘K</kbd>
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            className="fixed inset-0 z-[90] flex items-start justify-center bg-[#05060b]/65 px-4 pt-[12vh] backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.16, ease: "easeOut" }}
            onMouseDown={() => setOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Routing command palette"
              className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#111524]/95 shadow-2xl"
              initial={reduceMotion ? false : { opacity: 0, y: -8, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
              transition={{ duration: reduceMotion ? 0 : 0.2, ease: "easeOut" }}
              onMouseDown={(event) => event.stopPropagation()}
              onKeyDown={onDialogKeyDown}
            >
              <div className="flex items-center gap-3 border-b border-white/[0.07] px-4">
                <span className="material-symbols-outlined text-[20px] text-brand-400">search</span>
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
                  onKeyDown={onInputKeyDown}
                  className="h-14 min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
                  placeholder="Search requests, providers or dashboard pages…"
                  aria-label="Search commands"
                  aria-activedescendant={results[activeIndex]?.id}
                />
                <button type="button" className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[9px] text-slate-400" onClick={() => setOpen(false)}>ESC</button>
              </div>
              <div className="max-h-[52vh] overflow-y-auto p-2">
                {results.length ? results.map((result, index) => (
                  <button
                    key={result.id}
                    id={result.id}
                    type="button"
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${activeIndex === index ? "bg-indigo-500/15" : "hover:bg-white/[0.04]"}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => execute(result)}
                  >
                    {result.type === "provider" ? (
                      <ProviderIcon providerId={result.provider} alt="" size={27} className="rounded-lg" fallbackText={result.title.slice(0, 2).toUpperCase()} />
                    ) : (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.05]" style={{ color: result.color || "#a5b4fc" }}>
                        <span className="material-symbols-outlined text-[17px]">{result.icon}</span>
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-slate-100">{result.title}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-slate-400">{result.subtitle}</span>
                    </span>
                    <span className="material-symbols-outlined text-[15px] text-slate-500">arrow_forward</span>
                  </button>
                )) : (
                  <div className="px-4 py-10 text-center text-xs text-slate-400">No matching requests, providers or pages.</div>
                )}
              </div>
              <div className="flex items-center gap-4 border-t border-white/[0.07] px-4 py-2 font-mono text-[8px] text-slate-500">
                <span>↑↓ Navigate</span><span>↵ Open</span><span>Esc Close</span>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
