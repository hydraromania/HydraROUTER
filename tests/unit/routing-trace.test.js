import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let routingTrace;

beforeEach(async () => {
  vi.resetModules();
  delete globalThis._routingTrace;
  routingTrace = await import("../../src/lib/routingTrace.js");
});

afterEach(() => {
  vi.useRealTimers();
  delete globalThis._routingTrace;
});

function createTrace(clientModel, requestId = `${clientModel}-request`) {
  let traceId;
  routingTrace.withRoutingTrace({ clientModel }, () => {
    traceId = routingTrace.attachMonitoredRequest(requestId, { provider: "test", model: clientModel });
  });
  return { traceId, requestId };
}

describe("routingTrace", () => {
  it("isolates concurrent asynchronous trace contexts", async () => {
    const results = await Promise.all(["alpha", "beta"].map((name, index) => (
      routingTrace.withRoutingTrace({ clientModel: name }, async () => {
        const requestId = `request-${name}`;
        const traceId = routingTrace.attachMonitoredRequest(requestId, { provider: "test", model: name });
        await new Promise((resolve) => setTimeout(resolve, (1 - index) * 5));
        routingTrace.updateRoutingTrace({ comboName: `combo-${name}`, strategy: "fallback" });
        routingTrace.recordRoutingEvent("combo.attempt.started", "Attempt started", {
          model: name,
          index: 0,
          total: 1,
        });
        return { traceId, requestId, name };
      })
    )));

    for (const { traceId, requestId, name } of results) {
      const trace = routingTrace.getRoutingTraceByRequestId(requestId);
      expect(trace.id).toBe(traceId);
      expect(trace.clientModel).toBe(name);
      expect(trace.comboName).toBe(`combo-${name}`);
      expect(trace.requestIds).toEqual([requestId]);
      expect(trace.events.at(-1).metadata.model).toBe(name);
    }

    const first = routingTrace.getRoutingTraceById(results[0].traceId);
    const second = routingTrace.getRoutingTraceById(results[1].traceId);
    expect(first.events).toHaveLength(2);
    expect(second.events).toHaveLength(2);
    expect(first.events[0].id).toBe(1);
    expect(first.events[1].id).toBe(2);
  });

  it("keeps configured and effective routing strategies separate", () => {
    routingTrace.withRoutingTrace({ clientModel: "combo-model" }, () => {
      const requestId = "effective-routing-request";
      routingTrace.attachMonitoredRequest(requestId, {});
      routingTrace.updateRoutingTrace({ comboName: "dev", strategy: "smart" });
      expect(routingTrace.getRoutingTraceByRequestId(requestId)).toMatchObject({
        strategy: "smart",
        effectiveStrategy: "smart",
      });

      routingTrace.updateRoutingTrace({ effectiveStrategy: "fallback" });
      expect(routingTrace.getRoutingTraceByRequestId(requestId)).toMatchObject({
        strategy: "smart",
        effectiveStrategy: "fallback",
      });
    });
  });

  it("recursively removes credentials and conversation payloads", () => {
    const { traceId } = createTrace("safe-model", "sanitize-request");

    routingTrace.withRoutingTrace({ clientModel: "temporary" }, () => {});
    let sanitizedTraceId;
    routingTrace.withRoutingTrace({
      clientModel: "safe-model",
      authorization: "Bearer secret",
      body: { messages: ["private conversation"] },
    }, () => {
      sanitizedTraceId = routingTrace.attachMonitoredRequest("sanitize-request-2", {});
      routingTrace.recordRoutingEvent("provider.response", "Provider response", {
        status: 200,
        nested: {
          apiKey: "sk-secret",
          clientApiKey: "client-secret",
          token: "token-secret",
          cookie: "session=secret",
          headers: { authorization: "Bearer secret" },
          request: { body: "private" },
          response: { body: "private" },
          messages: ["private"],
          prompt: "private",
          safe: {
            confidence: 0.75,
            candidates: ["provider/model", { model: "provider/other", reason: "capability" }],
          },
        },
        array: ["ok", undefined, 42, null, new Date(0), () => "secret"],
      });
    });

    const trace = routingTrace.getRoutingTraceById(sanitizedTraceId);
    const event = trace.events.at(-1);
    expect(event.metadata).toEqual({
      status: 200,
      nested: {
        safe: {
          confidence: 0.75,
          candidates: ["provider/model", { model: "provider/other", reason: "capability" }],
        },
      },
      array: ["ok", 42, null],
    });
    expect(JSON.stringify(trace)).not.toContain("secret");
    expect(JSON.stringify(trace)).not.toContain("private");
    expect(traceId).not.toBe(sanitizedTraceId);
  });

  it("associates monitored requests and returns defensive lookup copies", () => {
    const { traceId, requestId } = createTrace("lookup-model", "lookup-request");

    routingTrace.withRoutingTrace({ clientModel: "lookup-model" }, () => {
      expect(routingTrace.attachMonitoredRequest(requestId, { provider: "test" })).not.toBe(traceId);
    });

    const attached = routingTrace.withRoutingTrace({ clientModel: "lookup-model" }, () => {
      const id = routingTrace.attachMonitoredRequest("lookup-request-2", { provider: "test" });
      routingTrace.attachMonitoredRequest("lookup-request-2", { provider: "test" });
      routingTrace.recordRoutingEvent("request.completed", "Completed", { status: 200 });
      return id;
    });

    expect(routingTrace.getTraceIdForRequest("lookup-request-2")).toBe(attached);
    expect(routingTrace.getRoutingTraceByRequestId("lookup-request-2").id).toBe(attached);
    expect(routingTrace.getRoutingTraceById(attached).requestIds).toEqual(["lookup-request-2"]);
    expect(routingTrace.getRoutingTraceById(attached).status).toBe("completed");
    expect(routingTrace.getRoutingTraceById(attached).endedAt).not.toBeNull();
    expect(routingTrace.getRoutingTraceByRequestId("missing")).toBeNull();
    expect(routingTrace.getTraceIdForRequest("missing")).toBeNull();

    const copy = routingTrace.getRoutingTraceById(attached);
    copy.requestIds.push("mutated");
    copy.events[0].metadata.provider = "mutated";
    expect(routingTrace.getRoutingTraceById(attached).requestIds).toEqual(["lookup-request-2"]);
    expect(routingTrace.getRoutingTraceById(attached).events[0].metadata.provider).toBe("test");
  });

  it("expires traces and their request lookups after the retention window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const old = createTrace("old-model", "old-request");

    vi.advanceTimersByTime(61 * 60 * 1000);
    const recent = createTrace("recent-model", "recent-request");

    expect(routingTrace.getRoutingTraceById(old.traceId)).toBeNull();
    expect(routingTrace.getRoutingTraceByRequestId(old.requestId)).toBeNull();
    expect(routingTrace.getTraceIdForRequest(old.requestId)).toBeNull();
    expect(routingTrace.getRoutingTraceById(recent.traceId)).not.toBeNull();
  });

  it("caps retention at 200 traces and limits recent list results", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const first = createTrace("model-0", "request-0");
    let last;
    for (let i = 1; i <= 200; i++) {
      last = createTrace(`model-${i}`, `request-${i}`);
    }

    expect(routingTrace.getRoutingTraceById(first.traceId)).toBeNull();
    expect(routingTrace.getTraceIdForRequest(first.requestId)).toBeNull();
    expect(routingTrace.getRoutingTraceById(last.traceId)).not.toBeNull();
    expect(routingTrace.listRoutingTraces(300)).toHaveLength(200);
    expect(routingTrace.listRoutingTraces(1)).toHaveLength(1);
    expect(routingTrace.listRoutingTraces(1)[0].id).toBe(last.traceId);
  });
});
