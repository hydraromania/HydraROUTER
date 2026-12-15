"use client";

import { useState, useMemo } from "react";
import PropTypes from "prop-types";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from "recharts";
import Card from "@/shared/components/Card";

const COLORS = ["#6366f1", "#14b8a6", "#f59e0b", "#ef4444", "#8b5cf6"];

const fmtTokens = (n) => {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n || 0);
};

const truncate = (s, max = 22) => (s && s.length > max ? s.slice(0, max) + "…" : s || "");

export default function TopModelsChart({ byModel, selectedDate }) {
  const [viewMode, setViewMode] = useState("tokens");

  const allModels = useMemo(() => {
    if (!byModel) return [];
    return Object.values(byModel)
      .map((data) => ({
        name: truncate(data.rawModel || "Unknown"),
        fullName: data.rawModel || "Unknown",
        tokens: (data.promptTokens || 0) + (data.completionTokens || 0),
        requests: data.requests || 0,
      }))
      .filter((d) => d[viewMode] > 0 || d.requests > 0)
      .sort((a, b) => b[viewMode] - a[viewMode]);
  }, [byModel, viewMode]);

  const chartData = useMemo(() => allModels.slice(0, 5), [allModels]);

  const totalRequests = useMemo(() => {
    if (!byModel) return 0;
    return Object.values(byModel).reduce((sum, m) => sum + (m.requests || 0), 0);
  }, [byModel]);

  const fmt = viewMode === "tokens" ? fmtTokens : String;

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-text-muted uppercase tracking-wide">Top Models</span>
            {selectedDate && (
              <span className="rounded bg-brand-500/10 px-1.5 py-0.5 text-[10px] font-mono font-medium text-brand-500">
                {selectedDate}
              </span>
            )}
          </div>
          <span className="text-[11px] text-text-muted">
            Total: <strong className="font-mono text-text-main font-semibold">{(totalRequests || 0).toLocaleString()} req</strong>
          </span>
        </div>
        <div className="grid grid-cols-2 items-center gap-1 rounded-lg border border-border bg-bg-subtle p-1">
          <button
            onClick={() => setViewMode("tokens")}
            className={`px-2.5 py-0.5 rounded-md text-xs font-medium transition-colors ${viewMode === "tokens" ? "bg-primary text-white shadow-sm" : "text-text-muted hover:text-text hover:bg-bg-hover"}`}
          >
            Tokens
          </button>
          <button
            onClick={() => setViewMode("requests")}
            className={`px-2.5 py-0.5 rounded-md text-xs font-medium transition-colors ${viewMode === "requests" ? "bg-primary text-white shadow-sm" : "text-text-muted hover:text-text hover:bg-bg-hover"}`}
          >
            Requests
          </button>
        </div>
      </div>

      {!chartData.length ? (
        <div className="h-44 flex items-center justify-center text-text-muted text-sm">No model usage yet</div>
      ) : (
        <>
          <ResponsiveContainer width="100%" height={175}>
            <BarChart
              data={chartData}
              layout="vertical"
              margin={{ top: 4, right: 54, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.1} horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={fmt}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.7 }}
                tickLine={false}
                axisLine={false}
                width={85}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0].payload;
                  return (
                    <div className="rounded-lg border border-border bg-bg p-2 text-xs shadow-md space-y-1">
                      <div className="font-semibold text-text-main">{item.fullName}</div>
                      <div className="flex justify-between gap-4 text-text-muted pt-1">
                        <span>Exact Requests:</span>
                        <span className="font-mono font-bold text-primary">{(item.requests || 0).toLocaleString()} req</span>
                      </div>
                      <div className="flex justify-between gap-4 text-text-muted">
                        <span>Tokens:</span>
                        <span className="font-mono">{(item.tokens || 0).toLocaleString()}</span>
                      </div>
                    </div>
                  );
                }}
              />
              <Bar dataKey={viewMode} radius={[0, 4, 4, 0]}>
                {chartData.map((_, i) => (
                  <Cell key={i} fill={COLORS[i % COLORS.length]} fillOpacity={0.85} />
                ))}
                <LabelList
                  dataKey="requests"
                  position="right"
                  formatter={(v) => `${v || 0} req`}
                  style={{ fontSize: "10px", fill: "currentColor", opacity: 0.8, fontWeight: 600 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>

          <div className="max-h-48 overflow-y-auto divide-y divide-border border-t border-border pt-1.5 text-xs">
            {allModels.map((d, i) => (
              <div key={d.fullName + i} className="flex items-center justify-between py-1 px-1 rounded hover:bg-bg-subtle/50">
                <div className="flex items-center gap-2 truncate pr-2">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: i < 5 ? COLORS[i % COLORS.length] : "var(--color-border)" }} />
                  <span className="truncate font-medium text-text-main" title={d.fullName}>{d.fullName}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 font-mono">
                  <span className="text-text-muted text-[11px]">{fmtTokens(d.tokens)}</span>
                  <span className="font-semibold text-primary">{(d.requests || 0).toLocaleString()} req</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

TopModelsChart.propTypes = {
  byModel: PropTypes.object,
  selectedDate: PropTypes.string,
};
