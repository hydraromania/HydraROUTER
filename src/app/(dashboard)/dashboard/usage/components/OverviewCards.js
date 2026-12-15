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
        icon="bolt"
        chipIcon="saved_search"
        color="warning"
      />
      <StatTileCard
        label="Output Tokens"
        value={fmt(stats.totalCompletionTokens)}
        icon="arrow_downward"
        chipIcon="south_east"
        color="success"
      />
      <StatProgressCard
        label="Est. Cost"
        value={`~${fmtCost(stats.totalCost)}`}
        percent={stats.totalRequestCap > 0
          ? (100 * stats.totalCost) / stats.totalRequestCap
          : cachedPct}
        trend="up"
        color="danger"
        icon="payments"
      />
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
};
