import { NextResponse } from "next/server";
import { buildMonitoringSnapshot } from "@/lib/monitoringSnapshot";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await buildMonitoringSnapshot();
    return NextResponse.json({ requests: snapshot });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
