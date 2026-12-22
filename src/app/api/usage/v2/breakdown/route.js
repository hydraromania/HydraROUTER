import { NextResponse } from "next/server";
import { getUsageBreakdownV2 } from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const data = await getUsageBreakdownV2({
      period: searchParams.get("period") || "7d",
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      groupBy: searchParams.get("groupBy") || "provider",
      sort: searchParams.get("sort") || "costUsd",
      limit: searchParams.get("limit") || 50,
      provider: searchParams.get("provider") || undefined,
      model: searchParams.get("model") || undefined,
      apiKeyId: searchParams.get("apiKeyId") || undefined,
      combo: searchParams.get("combo") || undefined,
      status: searchParams.get("status") || undefined,
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error("[API] /api/usage/v2/breakdown failed:", error);
    return NextResponse.json({ error: "Failed to fetch usage breakdown" }, { status: 500 });
  }
}
