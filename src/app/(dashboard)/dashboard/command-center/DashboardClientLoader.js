"use client";

import dynamic from "next/dynamic";

const DashboardCommandCenter = dynamic(() => import("./DashboardCommandCenter"), {
  ssr: false,
  loading: () => (
    <div className="command-center flex min-w-0 flex-col gap-4" aria-label="Loading routing command center">
      <div className="h-14 w-full animate-pulse rounded-xl bg-surface-2/60" />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => <div key={index} className="h-[91px] animate-pulse rounded-xl bg-surface-2/60" />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="h-[632px] animate-pulse rounded-2xl border border-border/60 bg-surface-2/50" />
        <div className="hidden h-[632px] animate-pulse rounded-2xl border border-border/60 bg-surface-2/50 xl:block" />
      </div>
    </div>
  ),
});

export default function DashboardClientLoader() {
  return <DashboardCommandCenter />;
}
