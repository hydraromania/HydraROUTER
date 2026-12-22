"use client";

import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";

export function MetricCard({
  label,
  value,
  subtitle,
  hint,
  icon,
  color = "primary",
  trend,
  className,
}) {
  const trendColor = trend?.value > 0 ? "text-success" : trend?.value < 0 ? "text-danger" : "text-text-muted";
  const trendIcon = trend?.value > 0 ? "arrow_upward" : trend?.value < 0 ? "arrow_downward" : "trending_flat";

  return (
    <div className={cn("metric-card group", `metric-card-${color}`, className)}>
      <div className="metric-card-topline" aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="metric-card-label">{label}</span>
          <div className="metric-card-value num" data-numeric="true">{value}</div>
        </div>
        {icon && (
          <div className="metric-card-icon">
            <span className="material-symbols-outlined">{icon}</span>
          </div>
        )}
      </div>

      {(subtitle || trend) && (
        <div className="mt-2 flex items-center gap-2 overflow-hidden">
          {trend && (
            <span className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold bg-current/10", trendColor)}>
              <span className="material-symbols-outlined text-[12px]">{trendIcon}</span>
              {Math.abs(trend.value).toFixed(1)}%
            </span>
          )}
          {subtitle && <span className="truncate text-[11px] font-medium text-text-muted">{subtitle}</span>}
        </div>
      )}

      {hint && (
        <div className="metric-card-hint mt-1.5">
          <span className="size-1 shrink-0 rounded-full bg-current opacity-50" aria-hidden="true" />
          <span className="truncate">{hint}</span>
        </div>
      )}
    </div>
  );
}

MetricCard.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
  subtitle: PropTypes.string,
  hint: PropTypes.string,
  icon: PropTypes.string,
  color: PropTypes.oneOf(["primary", "success", "danger", "warning", "info", "neutral"]),
  trend: PropTypes.shape({ value: PropTypes.number.isRequired }),
  className: PropTypes.string,
};
