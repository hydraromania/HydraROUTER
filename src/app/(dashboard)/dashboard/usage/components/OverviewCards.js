"use client";

import PropTypes from "prop-types";
import { StatProgressCard, StatTileCard } from "@/shared/components/AdmintyWidgets";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const fmtCost = (n) => `$${(n || 0).toFixed(2)}`;

export default function OverviewCards({ stats }) {
  const cachedPct = stats.totalPromptTokens > 0
    ? (100 * (stats.totalCachedTokens || 0)) / stats.totalPromptTokens
    : 0;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 sm:gap-4">
      <StatTileCard
        label="Total Requests"
        value={fmt(stats.totalRequests)}
        icon="swap_vert"
        chipIcon="swap_vertical_circle"
        color="primary"
      />
      <StatTileCard
        label="Total Input Tokens"
        value={fmt(stats.totalPromptTokens)}
        icon="arrow_upward"
        chipIcon="north_east"
        color="info"
      />
      <StatTileCard
        label="Cached Tokens"
        value={fmt(stats.totalCachedTokens)}
        hint={`${cachedPct.toFixed(1)}% cache hit rate`}
        icon="bolt"
        chipIcon="saved_search"
        color="success"
      />
      <StatTileCard
        label="Output Tokens"
        value={fmt(stats.totalCompletionTokens)}
        icon="arrow_downward"
        chipIcon="south_east"
        color="success"
      />
      {stats.totalRequestCap > 0 ? (
        <StatProgressCard
          label="Est. Cost"
          value={`~${fmtCost(stats.totalCost)}`}
          percent={(100 * stats.totalCost) / stats.totalRequestCap}
          trend={stats.totalCost >= stats.totalRequestCap ? "up" : "flat"}
          color={stats.totalCost >= stats.totalRequestCap ? "danger" : stats.totalCost >= stats.totalRequestCap * 0.8 ? "warning" : "info"}
          icon="payments"
        />
      ) : (
        <StatTileCard
          label="Est. Cost"
          value={`~${fmtCost(stats.totalCost)}`}
          hint="No budget cap set"
          icon="payments"
          chipIcon="payments"
          color="primary"
        />
      )}
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
};
