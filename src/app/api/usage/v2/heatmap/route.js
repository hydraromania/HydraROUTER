import { NextResponse } from "next/server";
import { getUsageHeatmapV2 } from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const data = await getUsageHeatmapV2({
      period: searchParams.get("period") || "30d",
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      metric: searchParams.get("metric") || "requests",
      provider: searchParams.get("provider") || undefined,
      model: searchParams.get("model") || undefined,
      apiKeyId: searchParams.get("apiKeyId") || undefined,
      combo: searchParams.get("combo") || undefined,
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error("[API] /api/usage/v2/heatmap failed:", error);
    return NextResponse.json({ error: "Failed to fetch usage heatmap" }, { status: 500 });
  }
}
