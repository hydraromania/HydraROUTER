import { NextResponse } from "next/server";
import {
  getBudgetUtilization,
  upsertBudget,
  deleteBudget,
} from "@/lib/db/repos/analyticsV2Repo";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const budgets = await getBudgetUtilization();
    return NextResponse.json({ budgets });
  } catch (error) {
    console.error("[API] GET /api/usage/v2/budgets failed:", error);
    return NextResponse.json({ error: "Failed to fetch budgets" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const budget = await upsertBudget(body);
    return NextResponse.json({ budget }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Invalid budget payload" }, { status: 400 });
  }
}

export async function PUT(request) {
  try {
    const body = await request.json();
    if (!body?.id) return NextResponse.json({ error: "Budget id is required" }, { status: 400 });
    const budget = await upsertBudget(body);
    return NextResponse.json({ budget });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Invalid budget payload" }, { status: 400 });
  }
}

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Budget id is required" }, { status: 400 });
    await deleteBudget(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[API] DELETE /api/usage/v2/budgets failed:", error);
    return NextResponse.json({ error: "Failed to delete budget" }, { status: 500 });
  }
}
