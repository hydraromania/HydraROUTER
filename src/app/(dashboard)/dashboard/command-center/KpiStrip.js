"use client";

import { motion, useReducedMotion } from "framer-motion";
import { formatCompact, formatCost, formatNumber } from "./dashboardUtils";

function MiniTrend({ values = [], color }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-7 items-end gap-1" aria-hidden="true">
      {values.slice(-10).map((value, index) => (
        <span
          key={index}
          className="w-1 rounded-full opacity-70"
          style={{ height: `${Math.max(12, (value / max) * 100)}%`, backgroundColor: color }}
        />
      ))}
    </div>
  );
}

export default function KpiStrip({ snapshot, stats }) {
  const reduceMotion = useReducedMotion();
  const totals = snapshot?.totals || {};
  const cachedPercent = stats?.totalPromptTokens
    ? ((stats.totalCachedTokens || 0) / stats.totalPromptTokens) * 100
    : 0;
  const requestTrend = (stats?.last10Minutes || []).map((entry) => entry.requests || 0);
  const items = [
    {
      label: "Active now",
      value: formatNumber(totals.active),
      detail: `${formatNumber(totals.keys)} routing keys`,
      icon: "sensors",
      color: "var(--cmd-kpi-1, var(--color-primary))",
      trend: requestTrend,
    },
    {
      label: "Requests today",
      value: formatCompact(stats?.totalRequests),
      detail: `${formatNumber(totals.completed)} recently completed`,
      icon: "swap_vert",
      color: "var(--cmd-kpi-2, #0369a1)",
      trend: requestTrend,
    },
    {
      label: "Cached tokens",
      value: formatCompact(stats?.totalCachedTokens),
      detail: `${cachedPercent.toFixed(1)}% of input`,
      icon: "bolt",
      color: "var(--cmd-kpi-3, #b45309)",
    },
    {
      label: "Output tokens",
      value: formatCompact(stats?.totalCompletionTokens),
      detail: `${formatCompact(stats?.totalPromptTokens)} input tokens`,
      icon: "south_east",
      color: "var(--cmd-kpi-4, #047857)",
    },
    {
      label: "Estimated cost",
      value: formatCost(stats?.totalCost),
      detail: "Calculated from usage",
      icon: "payments",
      color: "var(--cmd-kpi-5, #be123c)",
    },
  ];

  return (
    <section aria-label="Routing overview" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
      {items.map((item, index) => (
        <article
          key={item.label}
          className={`command-kpi group ${index === items.length - 1 ? "col-span-2 sm:col-span-1" : ""}`}
        >
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: reduceMotion ? 0 : index * 0.025, ease: "easeOut" }}
            className="flex h-full items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-medium text-text-muted">
                <span className="material-symbols-outlined text-[16px]" style={{ color: item.color }}>{item.icon}</span>
                {item.label}
              </div>
              <div className="mt-2 truncate font-mono text-[22px] font-semibold tracking-[-0.04em] text-text-main sm:text-[25px]">
                {item.value}
              </div>
              <p className="mt-1 truncate text-[10px] text-text-subtle">{item.detail}</p>
            </div>
            {item.trend?.length ? <MiniTrend values={item.trend} color={item.color} /> : null}
          </motion.div>
        </article>
      ))}
    </section>
  );
}
