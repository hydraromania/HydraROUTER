"use client";

import PropTypes from "prop-types";
import { StatTileCard } from "@/shared/components/AdmintyWidgets";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const fmtCost = (n) => `$${(n || 0).toFixed(2)}`;

export default function OverviewCards({ stats, v2Summary }) {
  const cachedPct = stats.totalPromptTokens > 0
    ? (100 * (stats.totalCachedTokens || 0)) / stats.totalPromptTokens
    : 0;

  const prev = v2Summary?.prevPeriod || {};

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 sm:gap-4">
      <StatTileCard
        label="Total Requests"
        value={fmt(stats.totalRequests)}
        icon="swap_vert"
        chipIcon="swap_vertical_circle"
        color="primary"
        trend={prev.requestsDeltaPct != null ? { value: prev.requestsDeltaPct } : null}
      />
      <StatTileCard
        label="Est. Cost"
        value={fmtCost(stats.totalCost)}
        icon="payments"
        chipIcon="payments"
        color="primary"
        trend={prev.costDeltaPct != null ? { value: prev.costDeltaPct } : null}
        hint={v2Summary?.projectedMonthlyCostUsd ? `Projected: $${v2Summary.projectedMonthlyCostUsd.toFixed(2)}/mo` : "Total cost this period"}
      />
      <StatTileCard
        label="Cached Efficiency"
        value={fmt(stats.totalCachedTokens)}
        hint={`${cachedPct.toFixed(1)}% hit rate · $${(v2Summary?.cacheSavedUsd || 0).toFixed(2)} saved`}
        icon="bolt"
        chipIcon="saved_search"
        color="success"
      />
      <StatTileCard
        label="Input Tokens"
        value={fmt(stats.totalPromptTokens)}
        icon="arrow_upward"
        chipIcon="north_east"
        color="info"
      />
      <StatTileCard
        label="Output Tokens"
        value={fmt(stats.totalCompletionTokens)}
        icon="arrow_downward"
        chipIcon="south_east"
        color="success"
      />
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
  v2Summary: PropTypes.object,
};
