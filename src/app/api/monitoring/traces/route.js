import {
  getRoutingTraceById,
  getRoutingTraceByRequestId,
  listRoutingTraces,
} from "@/lib/routingTrace.js";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const requestId = searchParams.get("requestId");

  if (id || requestId) {
    const trace = id
      ? getRoutingTraceById(id)
      : getRoutingTraceByRequestId(requestId);
    if (!trace) {
      return Response.json({ error: "Routing trace not found" }, {
        status: 404,
        headers: NO_STORE_HEADERS,
      });
    }
    return Response.json(trace, { headers: NO_STORE_HEADERS });
  }

  const limit = searchParams.has("limit") ? searchParams.get("limit") : undefined;
  return Response.json({ traces: listRoutingTraces(limit) }, {
    headers: NO_STORE_HEADERS,
  });
}
