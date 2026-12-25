"use client";

import { cn } from "@/shared/utils/cn";

export const TINTS = {
  primary: {
    bar: "adm-progress-bar primary",
    chip: "adm-chip bg-primary text-white",
    tile: "bg-primary text-white",
    tintIcon: "adm-tint-primary",
    text: "text-primary",
  },
  success: {
    bar: "adm-progress-bar success",
    chip: "adm-chip bg-success text-white",
    tile: "bg-success text-white",
    tintIcon: "adm-tint-success",
    text: "text-success",
  },
  danger: {
    bar: "adm-progress-bar danger",
    chip: "adm-chip bg-danger text-white",
    tile: "bg-danger text-white",
    tintIcon: "adm-tint-danger",
    text: "text-danger",
  },
  warning: {
    bar: "adm-progress-bar warning",
    chip: "adm-chip bg-warning text-white",
    tile: "bg-warning text-white",
    tintIcon: "adm-tint-warning",
    text: "text-warning",
  },
  info: {
    bar: "adm-progress-bar info",
    chip: "adm-chip bg-info text-white",
    tile: "bg-info text-white",
    tintIcon: "adm-tint-info",
    text: "text-info",
  },
};

const clip = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

/**
 * Adminty `statustic-progress-card` — badge % + big count + blinking progress bar.
 */
export function StatProgressCard({
  label,
  value,
  percent,
  trend = "up",
  color = "primary",
  icon,
  className,
}) {
  const t = TINTS[color] || TINTS.primary;
  const pct = clip(percent);
  const trendIcon = trend === "down" ? "arrow_downward" : trend === "flat" ? "trending_flat" : "arrow_upward";
  return (
    <div className={cn("metric-card flex min-w-0 flex-col gap-2", `metric-card-${color}`, className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-text-muted">{label}</span>
        {icon && <span className={cn("material-symbols-outlined shrink-0 text-[20px]", t.text)}>{icon}</span>}
      </div>
      <div className="flex items-end justify-between gap-2">
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", t.tintIcon)}>
          {pct}%
          <span className="material-symbols-outlined text-[14px]">{trendIcon}</span>
        </span>
        <span className="min-w-0 truncate text-right text-xl font-bold">{value}</span>
      </div>
      <div className="adm-progress mt-2">
        <div className={t.bar} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Adminty `widget-statstic-card` — colored corner icon that grows on hover,
 * big count + trend arrow, optional pill badge.
 */
export function StatTrendCard({
  label,
  subtitle,
  value,
  trend = "up",
  color = "primary",
  icon,
  badge,
  className,
}) {
  const t = TINTS[color] || TINTS.primary;
  const trendClasses = { down: "text-danger", flat: "text-text-muted" };
  const trendIcon = trend === "down" ? "arrow_downward" : trend === "flat" ? "trending_flat" : "arrow_upward";
  return (
    <div className={cn("metric-card group", `metric-card-${color}`, className)}>
      <div className="metric-card-topline" aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="metric-card-label">{label}</span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="metric-card-value">{value}</div>
            {badge != null ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", t.tintIcon)}>{badge}</span> : null}
            {trend !== "flat" ? <span className={cn("material-symbols-outlined text-[20px]", trendClasses[trend])}>{trendIcon}</span> : null}
          </div>
        </div>
        {icon ? <div className={cn("metric-card-icon", t.tintIcon)}><span className="material-symbols-outlined">{icon}</span></div> : null}
      </div>
      {subtitle ? <div className={cn("metric-card-hint", t.text)}>{subtitle}</div> : null}
    </div>
  );
}

/**
 * Adminty `widget-card-1` — floating icon chip + colored label + big value + hint row.
 */
export function StatTileCard({
  label,
  value,
  hint,
  color = "primary",
  icon,
  chipIcon,
  className,
  trend,
}) {
  const t = TINTS[color] || TINTS.primary;
  const trendColor = trend?.value > 0 ? "text-success" : trend?.value < 0 ? "text-danger" : "text-text-muted";
  const trendIcon = trend?.value > 0 ? "arrow_upward" : trend?.value < 0 ? "arrow_downward" : "trending_flat";

  return (
    <div className={cn("metric-card group", `metric-card-${color}`, className)}>
      <div className="metric-card-topline" aria-hidden="true" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="metric-card-label">{label}</span>
            {trend && (
              <span className={cn("flex items-center gap-0.5 text-[10px] font-bold", trendColor)}>
                <span className="material-symbols-outlined text-[12px]">{trendIcon}</span>
                {Math.abs(trend.value).toFixed(1)}%
              </span>
            )}
          </div>
          <div className="metric-card-value">{value}</div>
        </div>
        <div className={cn("metric-card-icon", t.tintIcon)}>
          <span className="material-symbols-outlined">{chipIcon || icon || "analytics"}</span>
        </div>
      </div>
      {hint ? (
        <div className="metric-card-hint">
          <span className="size-1 rounded-full bg-current opacity-50" aria-hidden="true" />
          <span className="min-w-0 truncate">{hint}</span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Adminty `widget-visitor-card` — solid color tile with big count and a rotating glyph.
 */
export function VisitorTile({ label, value, icon, color = "primary", className }) {
  const t = TINTS[color] || TINTS.primary;
  return (
    <div
      className={cn(
        "adm-card-lift adm-visitor-tile relative overflow-hidden rounded-[10px] px-4 py-5 text-center",
        t.tile,
        className
      )}
    >
      {icon && <span className="material-symbols-outlined adm-visitor-glyph">{icon}</span>}
      <div className="relative">
        <div className="truncate text-2xl font-bold tabular-nums">{value}</div>
        <div className="mt-1 text-xs font-medium opacity-85">{label}</div>
      </div>
    </div>
  );
}

/**
 * Adminty `social-card` — colored tile with icon block and sliding download circle.
 */
export function SocialTile({ title, subtitle, icon, color = "primary", actionIcon = "arrow_downward", onClick, className }) {
  const t = TINTS[color] || TINTS.primary;
  return (
    <div
      onClick={onClick}
      className={cn(
        "adm-card-lift adm-social-tile relative cursor-pointer overflow-hidden rounded-[10px] p-4 text-white",
        t.tile.replace("text-white", ""),
        className
      )}
    >
      <div className="flex items-center gap-3">
        <div className="flex items-center justify-center rounded-[8px] bg-white/25 p-3">
          {icon && <span className="material-symbols-outlined text-[22px]">{icon}</span>}
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{title}</div>
          {subtitle && <div className="truncate text-xs opacity-85">{subtitle}</div>}
        </div>
      </div>
      <button
        type="button"
        aria-label="More"
        onClick={(e) => { e.stopPropagation(); if (onClick) onClick(e); }}
        className="material-symbols-outlined adm-download-circle not-italic"
      >
        {actionIcon}
      </button>
    </div>
  );
}

/**
 * Adminty radial percentage ring (conic-gradient sweep, animated on mount).
 * percent: 0-100.
 */
export function RadialBar({ percent, size = 72, color = "primary", label, className }) {
  const pct = clip(percent);
  const ringColors = {
    primary: "#01a9ac",
    success: "#0ac282",
    danger: "#fe5d70",
    warning: "#fe9365",
    info: "#3B82F6",
  };
  const c = ringColors[color] || ringColors.primary;
  return (
    <div
      role="img"
      aria-label={label || `${pct}%`}
      className={cn("relative grid place-items-center rounded-full", className)}
      style={{
        width: size,
        height: size,
        background: `conic-gradient(${c} ${pct * 3.6}deg, rgba(148, 163, 184, 0.22) 0deg)`,
        transition: "background 600ms ease-out",
      }}
    >
      <div
        className="grid place-items-center rounded-full bg-surface text-[11px] font-semibold"
        style={{ width: size - 12, height: size - 12 }}
      >
        {label || `${pct}%`}
      </div>
    </div>
  );
}

/**
 * Adminty counter-rotating ring loader (theme-loader .ball-scale).
 */
export function AdmLoader({ size = "md", className }) {
  const sizeClass = size === "sm" ? "ring-sm" : size === "md" && "ring-md";
  const loops = size === "sm" ? 3 : 5;
  return (
    <div className={cn("adm-loader inline-block", sizeClass, className)} aria-hidden="true">
      {Array.from({ length: loops }).map((_, i) => (
        <div
          key={i}
          className="ring"
          style={{ ["--i"]: i, position: "absolute", inset: 0 }}
        />
      ))}
    </div>
  );
}

/**
 * Adminty wave bars loader.
 */
export function WaveBars({ className }) {
  return (
    <span className={cn("adm-wave", className)} aria-hidden="true">
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} />
      ))}
    </span>
  );
}
