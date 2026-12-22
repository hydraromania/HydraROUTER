import { NextResponse } from "next/server";
import { getUsageTimeseriesV2 } from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const data = await getUsageTimeseriesV2({
      period: searchParams.get("period") || "7d",
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      granularity: searchParams.get("granularity") || "1h",
      provider: searchParams.get("provider") || undefined,
      model: searchParams.get("model") || undefined,
      apiKeyId: searchParams.get("apiKeyId") || undefined,
      combo: searchParams.get("combo") || undefined,
      status: searchParams.get("status") || undefined,
    });
    return NextResponse.json({ points: data });
  } catch (error) {
    console.error("[API] /api/usage/v2/timeseries failed:", error);
    return NextResponse.json({ error: "Failed to fetch usage timeseries" }, { status: 500 });
  }
}
