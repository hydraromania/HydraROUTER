"use client";

import Link from "next/link";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { formatCompact, formatNumber } from "./dashboardUtils";

export default function TrafficPulse({ stats }) {
  const buckets = stats?.last10Minutes || [];
  const maxRequests = Math.max(1, ...buckets.map((bucket) => bucket.requests || 0));
  const total = buckets.reduce((sum, bucket) => sum + (bucket.requests || 0), 0);
  const recent = (stats?.recentRequests || []).slice(0, 5);

  return (
    <section className="command-panel overflow-hidden" aria-labelledby="traffic-pulse-title">
      <div className="command-panel-header">
        <div>
          <h2 id="traffic-pulse-title" className="text-sm font-semibold text-text-main">Traffic pulse</h2>
          <p className="mt-1 text-[10px] text-text-muted">{formatNumber(total)} requests in the last 10 minutes</p>
        </div>
        <Link href="/dashboard/usage" className="command-link">Analytics <span className="material-symbols-outlined">arrow_outward</span></Link>
      </div>

      <div className="border-b border-white/[0.05] px-5 pb-4 pt-5">
        <div className="flex h-[88px] items-end gap-1.5" role="img" aria-label={`${total} requests over the last ten one-minute intervals`}>
          {buckets.length ? buckets.map((bucket, index) => (
            <div key={index} className="group relative flex h-full flex-1 items-end rounded-sm bg-white/[0.025]">
              <div
                className="w-full rounded-sm bg-gradient-to-t from-brand-600/45 to-brand-400/90 transition-[height] duration-200 ease-out group-hover:from-brand-500/70 group-hover:to-cyan-300"
                style={{ height: `${Math.max(bucket.requests ? 10 : 2, ((bucket.requests || 0) / maxRequests) * 100)}%` }}
              >
                <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[8px] text-text-main opacity-0 shadow-lg transition-opacity group-hover:opacity-100">{bucket.requests}</span>
              </div>
            </div>
          )) : Array.from({ length: 10 }, (_, index) => <div key={index} className="h-full flex-1 rounded-sm bg-white/[0.025]" />)}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[8px] text-text-subtle"><span>−10 min</span><span>now</span></div>
      </div>

      <div className="p-2">
        <div className="px-2 py-1.5 text-[9px] font-semibold uppercase tracking-[0.15em] text-text-subtle">Recent routed models</div>
        {recent.length ? recent.map((request, index) => {
          const success = !request.status || ["ok", "success"].includes(request.status);
          return (
            <div key={`${request.timestamp}-${request.model}-${index}`} className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-white/[0.025]">
              <ProviderIcon providerId={request.provider} alt="" size={22} className="shrink-0 rounded" fallbackText={(request.provider || "?").slice(0, 2).toUpperCase()} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[10px] text-text-main">{request.model}</div>
                <div className="mt-0.5 truncate text-[9px] text-text-subtle">{request.provider || "unknown"}</div>
              </div>
              <div className="text-right font-mono text-[9px]">
                <div className="text-brand-400">{formatCompact(request.promptTokens)}↑ <span className="text-emerald-400">{formatCompact(request.completionTokens)}↓</span></div>
                <div className={`mt-0.5 ${success ? "text-text-subtle" : "text-red-400"}`}>{success ? "completed" : request.status}</div>
              </div>
            </div>
          );
        }) : (
          <div className="px-3 py-6 text-center text-[10px] text-text-subtle">Completed requests will appear here.</div>
        )}
      </div>
    </section>
  );
}
