import { NextResponse } from "next/server";
import { getRequestLogs } from "@/lib/usageDb";

export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page"), 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get("pageSize"), 10) || 50));
    const result = await getRequestLogs({ page, pageSize });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[API ERROR] /api/usage/request-logs failed:", error);
    return NextResponse.json({ error: "Failed to fetch request logs" }, { status: 500 });
  }
}
