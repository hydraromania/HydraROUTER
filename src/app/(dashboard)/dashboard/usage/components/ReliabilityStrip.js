"use client";

import PropTypes from "prop-types";
import { MetricCard } from "@/shared/components/ui/MetricCard";

export function ReliabilityStrip({ summary }) {
  if (!summary) return null;

  const uptimePct = Math.max(0, 100 - (summary.errorRate || 0));
  const rate429 = summary.rate429Pct || 0;
  const recovery = summary.failoverRecoveryRate ?? 100;
  const ttftP95 = summary.ttftP95 != null ? `${Math.round(summary.ttftP95)}ms` : "—";
  const latP95 = summary.latencyP95 != null ? `${Math.round(summary.latencyP95)}ms` : "—";

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:gap-4">
      <MetricCard
        label="Uptime (2xx)"
        value={`${uptimePct.toFixed(1)}%`}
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
        label="Failover Recovery"
        value={`${recovery.toFixed(0)}%`}
        hint={`${summary.failoverCount || 0} failover attempts`}
        icon="alt_route"
        color={recovery >= 90 ? "info" : "warning"}
      />
      <MetricCard
        label="Latency (p95)"
        value={latP95}
        hint={`TTFT p95: ${ttftP95}`}
        icon="speed"
        color="primary"
      />
    </div>
  );
}

ReliabilityStrip.propTypes = {
  summary: PropTypes.object,
};
