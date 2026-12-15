import { monitorEmitter } from "@/lib/requestMonitor";
import { buildMonitoringSnapshot } from "@/lib/monitoringSnapshot";

export const dynamic = "force-dynamic";

export async function GET() {
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const sendUpdate = async () => {
        if (closed) return;
        try {
          const snapshot = await buildMonitoringSnapshot();
          if (closed) return;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`));
        } catch {
          closed = true;
          monitorEmitter.off("update", sendUpdate);
        }
      };

      sendUpdate();
      monitorEmitter.on("update", sendUpdate);

      const interval = setInterval(() => {
        if (closed) {
          clearInterval(interval);
          return;
        }
        sendUpdate();
      }, 1000);
    },
    cancel() {
      closed = true;
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
