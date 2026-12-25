"use client";

import { useState, useEffect, useCallback } from "react";
import OverviewCards from "./components/OverviewCards";
import { ReliabilityStrip } from "./components/ReliabilityStrip";
import UsageChart from "./components/UsageChart";
import ProviderBarChart from "./components/ProviderBarChart";
import TopModelsChart from "./components/TopModelsChart";
import { RequestLogger } from "@/shared/components";
import Card from "@/shared/components/Card";
import Button from "@/shared/components/Button";
import PageHeader from "@/shared/components/PageHeader";
import PageTabs from "@/shared/components/PageTabs";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 Days" },
  { value: "30d", label: "30 Days" },
  { value: "all", label: "All Time" },
];

export default function UsagePageClient() {
  const reduceMotion = useReducedMotion();
  const [period, setPeriod] = useState("7d");
  const [selectedDate, setSelectedDate] = useState("");
  const [stats, setStats] = useState(null);
  const [v2Summary, setV2Summary] = useState(null);
  const [loading, setLoading] = useState(true);

  const activePeriod = selectedDate || period;

  const fetchStats = useCallback(async () => {
    setLoading(true);
    try {
      const [res, v2Res] = await Promise.all([
        fetch(`/api/usage/stats?period=${activePeriod}`),
        fetch(`/api/usage/v2/summary?period=${activePeriod}`),
      ]);
      if (res.ok) {
        const json = await res.json();
        setStats(json);
      }
      if (v2Res.ok) {
        const v2Json = await v2Res.json();
        setV2Summary(v2Json);
      }
    } catch (e) {
      console.error("Failed to load usage stats:", e);
    } finally {
      setLoading(false);
    }
  }, [activePeriod]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchStats();
  }, [fetchStats]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usage & Analytics"
        description="Historical requests, token efficiency and provider/model cost distribution"
        icon="bar_chart"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              icon="download"
              onClick={() => {
                window.open(`/api/usage/v2/export?format=csv&period=${activePeriod}`, "_blank");
              }}
            >
              Export CSV
            </Button>
            <Button variant="outline" size="sm" icon="refresh" onClick={fetchStats} loading={loading}>
              Refresh
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTabs
          value={selectedDate ? "" : period}
          onChange={(val) => {
            setSelectedDate("");
            setPeriod(val);
          }}
          ariaLabel="Analytics period"
          tabs={PERIODS.map((item) => ({ id: item.value, label: item.label, icon: item.value === "today" ? "today" : item.value === "all" ? "all_inclusive" : "date_range" }))}
        />
        <div className="flex items-center gap-2 bg-surface-2 px-3 py-1.5 rounded-lg border border-border">
          <label htmlFor="usage-date" className="text-xs font-medium text-text-muted flex items-center gap-1.5 cursor-pointer">
            <span className="material-symbols-outlined text-[16px]">calendar_today</span>
            Selected Day:
          </label>
          <input
            id="usage-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="rounded border border-border bg-surface px-2 py-0.5 text-xs font-mono text-text-main focus:outline-none focus:border-brand-500"
          />
          {selectedDate && (
            <button
              onClick={() => setSelectedDate("")}
              className="text-xs text-text-muted hover:text-text-main px-1.5 py-0.5 rounded border border-border hover:bg-surface transition-colors"
              title="Clear selected day"
            >
              ✕ Reset
            </button>
          )}
        </div>
      </div>

      {/* Overview KPI Cards */}
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.35 }}
      >
        {stats ? (
          <OverviewCards stats={stats} v2Summary={v2Summary} />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {[...Array(5)].map((_, i) => (
              <Card key={i} className="h-24 animate-pulse bg-surface-2" />
            ))}
          </div>
        )}
      </motion.div>

      {/* v2 Reliability & Latency Telemetry */}
      <AnimatePresence mode="wait">
        {v2Summary && (
          <motion.div
            key="reliability"
            initial={reduceMotion ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={reduceMotion ? undefined : { opacity: 0, height: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.25 }}
          >
            <ReliabilityStrip summary={v2Summary} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Chart Section */}
      <motion.div
        className="grid grid-cols-1 lg:grid-cols-3 gap-6"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: reduceMotion ? 0 : 0.15, duration: reduceMotion ? 0 : 0.4 }}
      >
        <div className="lg:col-span-2">
          <UsageChart period={activePeriod} onSelectDate={(dk) => setSelectedDate(dk)} />
        </div>
        <div>
          <TopModelsChart byModel={stats?.byModel} selectedDate={selectedDate || (period === "today" ? "Today" : null)} />
        </div>
      </motion.div>

      {/* Secondary Chart Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ProviderBarChart byProvider={stats?.byProvider} />
        <Card title="Analytics Summary" icon="analytics" padding="md">
          <div className="space-y-4 text-sm text-text-muted">
            <p>
              Metrics are aggregated dynamically from persisted usage records. Filter by period to compare token efficiency and provider/model distribution.
            </p>
            <div className="rounded-lg bg-surface-2 p-4 border border-border space-y-2">
              <div className="flex justify-between items-center text-xs font-semibold text-text-main">
                <span>Active Period:</span>
                <span className="uppercase text-brand-500 font-bold">{selectedDate ? `Day: ${selectedDate}` : period}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-text-muted">
                <span>Recorded requests:</span>
                <span className="font-mono">{(stats?.totalRequests || 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-text-muted">
                <span>Estimated cost:</span>
                <span className="font-mono">${Number(stats?.totalCost || 0).toFixed(4)}</span>
              </div>
              <div className="flex justify-between items-center text-xs text-text-muted">
                <span>Cached Token Efficiency:</span>
                <span className="font-mono">
                  {stats?.totalPromptTokens
                    ? `${((100 * (stats.totalCachedTokens || 0)) / stats.totalPromptTokens).toFixed(1)}%`
                    : "0%"}
                </span>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Detailed Request Table */}
      <div className="space-y-2">
        <h3 className="text-lg font-semibold text-text-main">Recent Logs & Requests</h3>
        <RequestLogger />
      </div>
    </div>
  );
}
