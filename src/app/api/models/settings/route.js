import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// GET /api/models/settings?key=provider/model  -> single model settings
// GET /api/models/settings                      -> all model settings
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key");
    const settings = await getSettings();
    const all = settings.modelSettings || {};
    if (key) return NextResponse.json({ key, value: all[key] || {} });
    return NextResponse.json({ settings: all });
  } catch (error) {
    return NextResponse.json({ error: "Failed to read model settings" }, { status: 500 });
  }
}

// PUT /api/models/settings  body: { key: "provider/model", value: { thinkingEnabled, timeout, vision, embedding } }
export async function PUT(request) {
  try {
    const body = await request.json();
    const { key, value } = body;
    if (!key || typeof key !== "string") {
      return NextResponse.json({ error: "key required" }, { status: 400 });
    }
    const settings = await getSettings();
    const all = { ...(settings.modelSettings || {}) };
    if (value && typeof value === "object") all[key] = { ...all[key], ...value };
    else delete all[key];
    await updateSettings({ modelSettings: all });
    return NextResponse.json({ success: true, key, value: all[key] || {} });
  } catch (error) {
    return NextResponse.json({ error: "Failed to save model settings" }, { status: 500 });
  }
}
