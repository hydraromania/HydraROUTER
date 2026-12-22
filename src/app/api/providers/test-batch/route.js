import { NextResponse } from "next/server";
import { getProviderConnections } from "@/models";
import {
  FREE_PROVIDERS,
  OAUTH_PROVIDERS,
  APIKEY_PROVIDERS,
  OPENAI_COMPATIBLE_PREFIX,
  ANTHROPIC_COMPATIBLE_PREFIX,
} from "@/shared/constants/providers";
import { testSingleConnection } from "../[id]/test/testUtils.js";
import { recordHealthCheck } from "@/lib/db/repos/healthChecksRepo";

const DEFAULT_CONCURRENCY = 5;
const MAX_CONCURRENCY = 15;
const PER_CONN_TIMEOUT_MS = 10_000;

async function runWithTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Health check timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function testOneConnection(conn) {
  try {
    const data = await runWithTimeout(testSingleConnection(conn.id), PER_CONN_TIMEOUT_MS);
    const result = {
      provider: conn.provider,
      connectionId: conn.id,
      connectionName: conn.name || conn.email || conn.provider,
      authType: conn.authType || getAuthGroup(conn.provider, conn),
      valid: data.valid,
      latencyMs: data.latencyMs || 0,
      error: data.error || null,
      diagnosis: data.diagnosis || null,
      statusCode: data.statusCode || null,
      testedAt: data.testedAt || new Date().toISOString(),
    };
    recordHealthCheck({
      connectionId: conn.id,
      provider: conn.provider,
      valid: result.valid,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      errorType: result.diagnosis?.type || null,
      errorMessage: result.error,
      checkedAt: result.testedAt,
    }).catch(() => {});
    return result;
  } catch (error) {
    const result = {
      provider: conn.provider,
      connectionId: conn.id,
      connectionName: conn.name || conn.email || conn.provider,
      authType: conn.authType || getAuthGroup(conn.provider, conn),
      valid: false,
      latencyMs: 0,
      error: error.message,
      diagnosis: { type: "network_error", source: "local", code: null, message: error.message },
      statusCode: null,
      testedAt: new Date().toISOString(),
    };
    recordHealthCheck({
      connectionId: conn.id,
      provider: conn.provider,
      valid: false,
      errorType: "network_error",
      errorMessage: result.error,
      checkedAt: result.testedAt,
    }).catch(() => {});
    return result;
  }
}

async function runPool(items, concurrency, worker, signal, onResult) {
  let cursor = 0;
  const results = [];
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) break;
      const idx = cursor++;
      const res = await worker(items[idx]);
      results[idx] = res;
      if (onResult) await onResult(res, idx);
    }
  });
  await Promise.all(workers);
  return results.filter(Boolean);
}

function getAuthGroup(providerId, connection = null) {
  // Prioritize authType from connection if available
  if (connection?.authType) {
    if (connection.authType === "oauth") {
      // Check if it's a free provider
      if (FREE_PROVIDERS[providerId]) return "free";
      return "oauth";
    }
    return connection.authType;
  }
  
  // Fallback to constants
  if (FREE_PROVIDERS[providerId]) return "free";
  if (OAUTH_PROVIDERS[providerId]) return "oauth";
  if (APIKEY_PROVIDERS[providerId]) return "apikey";
  if (
    typeof providerId === "string" &&
    (providerId.startsWith(OPENAI_COMPATIBLE_PREFIX) || providerId.startsWith(ANTHROPIC_COMPATIBLE_PREFIX))
  )
    return "compatible";
  return "apikey";
}

function isCompatibleProvider(providerId) {
  return (
    typeof providerId === "string" &&
    (providerId.startsWith(OPENAI_COMPATIBLE_PREFIX) || providerId.startsWith(ANTHROPIC_COMPATIBLE_PREFIX))
  );
}

// POST /api/providers/test-batch - Test multiple connections by group
export async function POST(request) {
  try {
    const body = await request.json();
    const { mode, providerId } = body;

    if (!mode) {
      return NextResponse.json({ error: "mode is required" }, { status: 400 });
    }

    const allConnections = await getProviderConnections({ isActive: true });

    let connectionsToTest = [];
    if (mode === "provider" && providerId) {
      connectionsToTest = allConnections.filter((c) => c.provider === providerId);
    } else if (mode === "oauth") {
      connectionsToTest = allConnections.filter((c) => getAuthGroup(c.provider, c) === "oauth");
    } else if (mode === "free") {
      connectionsToTest = allConnections.filter((c) => getAuthGroup(c.provider, c) === "free");
    } else if (mode === "apikey") {
      connectionsToTest = allConnections.filter((c) => getAuthGroup(c.provider, c) === "apikey");
    } else if (mode === "compatible") {
      connectionsToTest = allConnections.filter((c) => isCompatibleProvider(c.provider));
    } else if (mode === "all") {
      connectionsToTest = allConnections;
    } else {
      return NextResponse.json(
        { error: "Invalid mode. Use: provider, oauth, free, apikey, compatible, all" },
        { status: 400 }
      );
    }

    if (connectionsToTest.length === 0) {
      return NextResponse.json({
        mode,
        providerId: providerId || null,
        results: [],
        summary: { total: 0, passed: 0, failed: 0 },
        testedAt: new Date().toISOString(),
      });
    }

    const concurrency = Math.min(
      MAX_CONCURRENCY,
      Math.max(1, Number(body.concurrency) || DEFAULT_CONCURRENCY)
    );
    const wantsSse = request.headers?.get?.("accept")?.includes("text/event-stream") || body.stream === true;

    if (wantsSse) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (event, payload) => {
            try {
              controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
            } catch {}
          };
          const results = await runPool(connectionsToTest, concurrency, testOneConnection, request.signal, (res) => {
            send("result", res);
          });
          send("summary", {
            mode,
            providerId: providerId || null,
            testedAt: new Date().toISOString(),
            summary: {
              total: results.length,
              passed: results.filter((r) => r.valid).length,
              failed: results.filter((r) => !r.valid).length,
            },
          });
          controller.close();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const results = await runPool(connectionsToTest, concurrency, testOneConnection, request.signal);

    return NextResponse.json({
      mode,
      providerId: providerId || null,
      results,
      testedAt: new Date().toISOString(),
      summary: {
        total: results.length,
        passed: results.filter((r) => r.valid).length,
        failed: results.filter((r) => !r.valid).length,
      },
    });
  } catch (error) {
    console.log("Error in batch test:", error);
    return NextResponse.json({ error: "Batch test failed" }, { status: 500 });
  }
}
