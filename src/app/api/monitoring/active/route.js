import { buildMonitoringSnapshot } from "@/lib/monitoringSnapshot";

export const dynamic = "force-dynamic";

export async function GET() {
  const snapshot = await buildMonitoringSnapshot();
  return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
}
