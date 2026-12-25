"use client";

import PropTypes from "prop-types";
import { MetricCard } from "@/shared/components/ui/MetricCard";

export function ReliabilityStrip({ summary }) {
  if (!summary) return null;

  const uptimePct = Math.max(0, 100 - (summary.errorRate || 0));
  const rate429 = summary.rate429Pct || 0;
  const latP95 = summary.latencyP95 != null ? `${Math.round(summary.latencyP95)}ms` : "—";

  const prev = summary.prevPeriod || {};

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:gap-4">
      <MetricCard
        label="Uptime (2xx)"
        value={`${uptimePct.toFixed(1)}%`}
        trend={prev.errorDeltaPct != null ? { value: -prev.errorDeltaPct } : null}
        hint={`${summary.errorCount || 0} errors / ${summary.requests || 0} req`}
        icon="verified"
        color={uptimePct >= 99 ? "success" : uptimePct >= 95 ? "warning" : "danger"}
      />
      <MetricCard
        label="429 Rate Limit"
        value={`${rate429.toFixed(1)}%`}
        hint={`${summary.rateLimit429Count || 0} throttled requests`}
        icon="warning"
        color={rate429 === 0 ? "success" : rate429 < 5 ? "warning" : "danger"}
      />
      <MetricCard
        label="Avg Throughput"
        value={summary.avgTps != null ? `${summary.avgTps} t/s` : "—"}
        hint="Tokens per second (avg)"
        icon="speed"
        color="info"
      />
      <MetricCard
        label="Latency (p95)"
        value={latP95}
        hint={`P50: ${Math.round(summary.latencyP50 || 0)}ms · P99: ${Math.round(summary.latencyP99 || 0)}ms`}
        icon="timer"
        color="primary"
      />
    </div>
  );
}

ReliabilityStrip.propTypes = {
  summary: PropTypes.object,
};
