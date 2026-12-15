import { Suspense } from "react";
import { CardSkeleton } from "@/shared/components/Loading";
import ProviderLimits from "../usage/components/ProviderLimits";
import Link from "next/link";
import { Button, PageHeader } from "@/shared/components";

export const metadata = {
  title: "Quota Tracker - HydraROUTER",
  description: "Track provider limits, usage resets, and quota capacity",
};

export default function QuotaPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Quota & Rate Limit Tracker"
        description="Real provider capacity, remaining quotas, cooldowns and upcoming reset cycles"
        icon="data_usage"
        eyebrow="Routing capacity"
        actions={<Link href="/dashboard/providers"><Button variant="secondary" icon="dns">Providers</Button></Link>}
      />

      <Suspense fallback={<CardSkeleton />}>
        <ProviderLimits />
      </Suspense>
    </div>
  );
}
