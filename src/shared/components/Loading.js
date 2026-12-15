"use client";

import { cn } from "@/shared/utils/cn";

// Adminty counter-rotating ring loader (theme-loader .ball-scale)
function RingLoader({ rings, sizeClass, className }) {
  return (
    <span className={cn("adm-loader inline-block", sizeClass, className)} aria-hidden="true">
      {Array.from({ length: rings }).map((_, i) => (
        <span key={i} className="ring" style={{ ["--i"]: i }} />
      ))}
    </span>
  );
}

// Spinner loading
export function Spinner({ size = "md", className }) {
  const sizes = {
    sm: "size-4",
    md: "size-6",
    lg: "size-8",
    xl: "size-12",
  };

  return (
    <span
      className={cn(
        "material-symbols-outlined animate-spin text-brand-500",
        sizes[size],
        className
      )}
    >
      progress_activity
    </span>
  );
}

// Adminty ring loader — drop-in for waiting states
export function AdminLoader({ size = "md", className }) {
  const config = size === "sm"
    ? { rings: 3, sizeClass: "ring-sm" }
    : size === "lg"
      ? { rings: 7, sizeClass: "" }
      : { rings: 5, sizeClass: "ring-md" };
  return <RingLoader rings={config.rings} sizeClass={config.sizeClass} className={className} />;
}

// Full page loading — Adminty rings + wave bars
export function PageLoading({ message = "Loading..." }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-bg">
      <AdminLoader size="lg" className="w-[70px] h-[70px]" />
      <span className="mt-4 flex flex-col items-center gap-2">
        <span className="adm-wave">
          {Array.from({ length: 5 }).map((_, i) => (
            <span key={i} />
          ))}
        </span>
        <p className="text-text-muted">{message}</p>
      </span>
    </div>
  );
}

// Skeleton loading — Adminty shimmer sweep instead of plain pulse
export function Skeleton({ className, ...props }) {
  return (
    <div
      className={cn(
        "adm-shimmer rounded-[10px]",
        className
      )}
      {...props}
    />
  );
}

// Card skeleton — Adminty card-loader structure with shimmer
export function CardSkeleton() {
  return (
    <div className="p-6 rounded-[14px] border border-border-subtle bg-surface shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between mb-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="size-10 rounded-[10px]" />
      </div>
      <Skeleton className="h-8 w-16 mb-2" />
      <Skeleton className="h-3 w-20" />
    </div>
  );
}

export default function Loading({ type = "spinner", ...props }) {
  switch (type) {
    case "page":
      return <PageLoading {...props} />;
    case "skeleton":
      return <Skeleton {...props} />;
    case "card":
      return <CardSkeleton {...props} />;
    default:
      return <Spinner {...props} />;
  }
}
