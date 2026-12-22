import { NextResponse } from "next/server";
import { reorderProviderConnections } from "@/models";

export const dynamic = "force-dynamic";

export async function PATCH(request) {
  try {
    const body = await request.json();
    const { provider, orderedIds } = body || {};
    if (!provider || !Array.isArray(orderedIds) || orderedIds.length === 0) {
      return NextResponse.json({ error: "provider and non-empty orderedIds array are required" }, { status: 400 });
    }
    await reorderProviderConnections(provider, orderedIds);
    return NextResponse.json({ ok: true, provider, count: orderedIds.length });
  } catch (error) {
    console.error("[API] PATCH /api/providers/reorder failed:", error);
    return NextResponse.json({ error: "Failed to reorder connections" }, { status: 500 });
  }
}
