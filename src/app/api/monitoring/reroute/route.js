import { NextResponse } from "next/server";
import { manualRerouteRequest } from "@/lib/requestMonitor";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const { requestId, targetModel } = await request.json();
    if (!requestId) {
      return NextResponse.json({ error: "requestId required" }, { status: 400 });
    }

    const success = manualRerouteRequest(requestId, targetModel);
    if (!success) {
      return NextResponse.json({ error: "Request not found or not active" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
