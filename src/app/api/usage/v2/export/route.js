import { NextResponse } from "next/server";
import { exportUsageRowsV2, sanitizeCsvCell } from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

const CSV_COLUMNS = [
  "timestamp", "requestId", "provider", "model", "connectionId", "apiKeyId", "apiKeyMasked",
  "comboName", "strategy", "endpoint", "status", "statusCode", "errorType", "attemptCount",
  "failoverFrom", "ttftMs", "latencyMs", "promptTokens", "completionTokens", "cachedTokens",
  "reasoningTokens", "rtkSavedTokens", "cost", "cacheSavedUsd",
];

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const format = (searchParams.get("format") || "json").toLowerCase();
    const rows = await exportUsageRowsV2({
      period: searchParams.get("period") || "30d",
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      provider: searchParams.get("provider") || undefined,
      model: searchParams.get("model") || undefined,
      apiKeyId: searchParams.get("apiKeyId") || undefined,
      combo: searchParams.get("combo") || undefined,
      status: searchParams.get("status") || undefined,
      limit: searchParams.get("limit") || 10000,
    });

    if (format === "csv") {
      const header = CSV_COLUMNS.join(",");
      const lines = rows.map((row) => CSV_COLUMNS.map((c) => sanitizeCsvCell(row[c])).join(","));
      const csv = [header, ...lines].join("\n");
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="hydrarouter-usage.csv"`,
        },
      });
    }

    return NextResponse.json({ rows, count: rows.length });
  } catch (error) {
    console.error("[API] /api/usage/v2/export failed:", error);
    return NextResponse.json({ error: "Failed to export usage" }, { status: 500 });
  }
}
