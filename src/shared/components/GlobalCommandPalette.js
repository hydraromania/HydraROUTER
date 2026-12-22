"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "@/shared/hooks/useTheme";

const GLOBAL_LINKS = [
  { id: "dashboard", title: "Command Center", subtitle: "Live topology & active requests", icon: "dashboard", href: "/dashboard", keywords: "overview home live" },
  { id: "providers", title: "Providers", subtitle: "Manage fleet, quotas & health checks", icon: "dns", href: "/dashboard/providers", keywords: "connections accounts api keys" },
  { id: "combos", title: "Routing Combos", subtitle: "Fallback, smart router & fusion policies", icon: "layers", href: "/dashboard/combos", keywords: "strategy routing balance" },
  { id: "usage", title: "Usage & Analytics", subtitle: "Token consumption, latency & cost", icon: "bar_chart", href: "/dashboard/usage", keywords: "metrics stats cost logs" },
  { id: "endpoint", title: "Endpoint & API Keys", subtitle: "Configure client keys & access", icon: "key", href: "/dashboard/endpoint", keywords: "auth access key" },
  { id: "proxy-pools", title: "Proxy Pools", subtitle: "Rotate egress IPs across regions", icon: "public", href: "/dashboard/proxy-pools", keywords: "ip proxy vpn" },
  { id: "token-saver", title: "Token Saver", subtitle: "RTK compression & context headroom", icon: "compress", href: "/dashboard/token-saver", keywords: "rtk optimize save" },
  { id: "pricing", title: "Pricing Settings", subtitle: "Model rates & cost calculations", icon: "payments", href: "/dashboard/settings/pricing", keywords: "usd money budget" },
];

export default function GlobalCommandPalette() {
  const router = useRouter();
  const { isDark, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 10);
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const actions = useMemo(() => [
    ...GLOBAL_LINKS.map((l) => ({ ...l, type: "nav" })),
    {
      id: "theme-toggle",
      title: `Switch to ${isDark ? "Light" : "Dark"} Mode`,
      subtitle: "Toggle interface color theme",
      icon: isDark ? "light_mode" : "dark_mode",
      type: "action",
      keywords: "dark light mode color appearance",
      run: () => toggleTheme(),
    },
  ], [isDark, toggleTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        (a.keywords && a.keywords.includes(q))
    );
  }, [actions, query]);

  const handleSelect = (item) => {
    if (!item) return;
    if (item.type === "nav") router.push(item.href);
    else if (item.type === "action" && item.run) item.run();
    setOpen(false);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/50 backdrop-blur-sm p-4 pt-[15vh]"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-border bg-surface shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-border px-3 py-2.5 gap-2">
          <span className="material-symbols-outlined text-text-muted text-[20px]">search</span>
          <input
            ref={inputRef}
            className="flex-1 bg-transparent text-sm text-text-main placeholder:text-text-muted focus:outline-none"
            placeholder="Type a command or jump to page... (⌘K)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % filtered.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                handleSelect(filtered[activeIndex]);
              }
            }}
          />
          <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] font-mono text-text-muted">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5 custom-scrollbar">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-text-muted">No matching commands found.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`w-full flex items-center gap-3 px-4 py-2 text-left transition-colors ${
                  idx === activeIndex ? "bg-primary/10 text-primary" : "text-text-main hover:bg-surface-2"
                }`}
              >
                <span className={`material-symbols-outlined text-[20px] ${idx === activeIndex ? "text-primary" : "text-text-muted"}`}>
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{item.title}</div>
                  <div className="text-xs text-text-muted truncate">{item.subtitle}</div>
                </div>
                {item.type === "nav" && (
                  <span className="material-symbols-outlined text-[16px] opacity-40">arrow_forward</span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
