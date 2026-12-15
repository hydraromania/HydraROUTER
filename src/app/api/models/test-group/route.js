import { NextResponse } from "next/server";
import { getProviderConnections } from "@/lib/db/index.js";
import { getProviderAlias } from "@/shared/constants/providers.js";
import { isModelLockActive } from "open-sse/services/accountFallback.js";
import { pingModelByKind } from "../test/ping.js";

export const dynamic = "force-dynamic";

// POST /api/models/test-group - Test one model against every connection (key) of a provider
export async function POST(request) {
  try {
    const { provider, model } = await request.json();
    if (!provider || !model) return NextResponse.json({ error: "Provider and model are required" }, { status: 400 });
    const connections = await getProviderConnections({ provider });
    if (!connections.length) return NextResponse.json({ ok: false, error: "No connections for provider", total: 0, passed: 0, results: [] });

    const alias = getProviderAlias(provider);
    const results = [];
    for (const connection of connections) {
      if (isModelLockActive(connection, model)) {
        results.push({ keyId: connection.id, connectionName: connection.name || connection.id, ok: false, skipped: true, error: "Connection is locked for this model", latencyMs: null });
        continue;
      }
      const result = await pingModelByKind(`${alias}/${model}`, "llm", undefined, { connectionId: connection.id }).catch((err) => ({ ok: false, error: err.message }));
      results.push({ keyId: connection.id, connectionName: connection.name || connection.id, ok: !!result.ok, error: result.error || null, latencyMs: result.latencyMs ?? null });
    }
    const passed = results.filter((r) => r.ok).length;
    const skipped = results.filter((r) => r.skipped).length;
    const error = skipped ? `${skipped}/${results.length} connection(s) locked, not tested` : undefined;
    return NextResponse.json({ ok: passed === results.length, passed, total: results.length, skipped, error, results });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
