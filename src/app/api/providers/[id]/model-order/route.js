import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/db/index.js";

export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const { id } = await params;
  const settings = await getSettings();
  const orders = settings.providerModelOrders || {};
  return NextResponse.json({ order: orders[id] || [] });
}

export async function POST(request, { params }) {
  try {
    const { id } = await params;
    const { order } = await request.json();
    if (!Array.isArray(order) || order.length > 200 || order.some((model) => typeof model !== "string" || !model.trim())) {
      return NextResponse.json({ error: "order must contain up to 200 non-empty model IDs" }, { status: 400 });
    }

    const settings = await getSettings();
    const orders = { ...(settings.providerModelOrders || {}) };
    orders[id] = [...new Set(order.map((model) => model.trim()))];

    await updateSettings({ providerModelOrders: orders });
    return NextResponse.json({ success: true, order: orders[id] });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
