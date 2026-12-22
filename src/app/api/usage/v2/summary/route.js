import { NextResponse } from "next/server";
import { getUsageSummaryV2 } from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

function parseFilters(searchParams) {
  return {
    period: searchParams.get("period") || "7d",
    from: searchParams.get("from") || undefined,
    to: searchParams.get("to") || undefined,
    provider: searchParams.get("provider") || undefined,
    model: searchParams.get("model") || undefined,
    apiKeyId: searchParams.get("apiKeyId") || undefined,
    combo: searchParams.get("combo") || undefined,
    status: searchParams.get("status") || undefined,
  };
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const data = await getUsageSummaryV2(parseFilters(searchParams));
    return NextResponse.json(data);
  } catch (error) {
    console.error("[API] /api/usage/v2/summary failed:", error);
    return NextResponse.json({ error: "Failed to fetch usage summary" }, { status: 500 });
  }
}
