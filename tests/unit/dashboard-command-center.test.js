import { describe, expect, it } from "vitest";
import { buildSceneModel } from "../../src/app/(dashboard)/dashboard/command-center/sceneModel.js";
import { buildProviderHealth, flattenMonitoringSnapshot, formatRequestModel, getComboRoutingPresentation, getDecisionPresentation, getExitIpPresentation } from "../../src/app/(dashboard)/dashboard/command-center/dashboardUtils.js";

function fixture() {
  const first = {
    id: "req-1",
    clientModel: "coding-combo",
    provider: "anthropic",
    providerModel: "claude-sonnet",
    status: "active",
    hasStreamStarted: true,
    startTime: 1000,
  };
  const second = {
    id: "req-2",
    clientModel: "reasoning-combo",
    provider: "openai",
    providerModel: "gpt-test",
    status: "active",
    isThinking: true,
    startTime: 2000,
  };
  const snapshot = {
    keys: [
      { id: "key-a", name: "A", activeCount: 1, latestStartTime: 1000, requests: [first] },
      { id: "key-b", name: "B", activeCount: 1, latestStartTime: 2000, requests: [second] },
    ],
    totals: { active: 2, keys: 2 },
  };
  return { snapshot, requests: flattenMonitoringSnapshot(snapshot) };
}

describe("dashboard command center model", () => {
  it("links real requests to their key and provider and prioritizes the selection", () => {
    const { snapshot, requests } = fixture();
    const model = buildSceneModel(snapshot, requests, [
      { provider: "anthropic", name: "Anthropic" },
      { provider: "openai", name: "OpenAI" },
    ], "req-2");

    expect(model.paths).toHaveLength(2);
    expect(model.keys[0].id).toBe("key-b");
    expect(model.paths.find((path) => path.selected).request.id).toBe("req-2");
    expect(model.paths.every((path) => path.incoming && path.outgoing)).toBe(true);
    expect(model.router.active).toBe(2);
  });

  it("does not duplicate an already prefixed provider model", () => {
    expect(formatRequestModel({ provider: "nvidia", providerModel: "nvidia/kimi" })).toBe("nvidia/kimi");
    expect(formatRequestModel({ provider: "nvidia", providerModel: "kimi" })).toBe("nvidia/kimi");
  });

  it("shows combo name and effective routing strategy in live requests", () => {
    expect(getComboRoutingPresentation({ comboName: "dev", strategy: "smart", effectiveStrategy: "smart" })).toMatchObject({
      comboName: "dev",
      label: "Smart",
      bypassedSmart: false,
    });
    expect(getComboRoutingPresentation({ comboName: "dev", strategy: "smart", effectiveStrategy: "fallback" })).toMatchObject({
      comboName: "dev",
      label: "Smart → Priority",
      bypassedSmart: true,
    });
    expect(getComboRoutingPresentation({ comboName: "dev", strategy: "round-robin", effectiveStrategy: "round-robin" }).label).toBe("Round robin");
    expect(getComboRoutingPresentation({ strategy: "single", effectiveStrategy: "single" })).toBeNull();
    expect(getComboRoutingPresentation({ comboName: "adapter", strategy: "fallback", isCombo: false })).toBeNull();
  });

  it("presents the decision model badge and exit IP next to routing", () => {
    expect(getDecisionPresentation({ decisionUsed: true, decisionModel: "gemini/gemini-decision-2", decisionChoice: "gemini/gemini-2.5-flash" })).toMatchObject({
      label: "Decision: gemini/gemini-decision-2",
    });
    expect(getDecisionPresentation({ decisionUsed: false })).toBeNull();
    expect(getExitIpPresentation({ exitIp: "86.125.216.2", exitVia: "proxy" })).toMatchObject({
      label: "86.125.216.2",
      title: "Exit IP: 86.125.216.2 (proxy)",
    });
    expect(getExitIpPresentation({ exitIp: "direct", exitVia: "direct" })).toMatchObject({ label: "Direct" });
  });

  it("computes provider success and real latency percentiles", () => {
    const { snapshot, requests } = fixture();
    const stats = {
      byProvider: {
        anthropic: { requests: 3, promptTokens: 100, completionTokens: 50, cost: 1.25 },
      },
    };
    const history = [
      { provider: "anthropic", status: "success", latency: { ttft: 100, total: 1000 }, timestamp: "2026-01-01T00:00:00Z" },
      { provider: "anthropic", status: "success", latency: { ttft: 200, total: 2000 }, timestamp: "2026-01-01T00:01:00Z" },
      { provider: "anthropic", status: "error", latency: { ttft: 300, total: 3000 }, timestamp: "2026-01-01T00:02:00Z" },
    ];
    const health = buildProviderHealth([], requests, stats, history);
    const anthropic = health.find((provider) => provider.provider === "anthropic");

    expect(anthropic.successRate).toBeCloseTo(66.67, 1);
    expect(anthropic.ttftP50).toBe(200);
    expect(anthropic.ttftP95).toBe(300);
    expect(anthropic.totalP50).toBe(2000);
    expect(anthropic.totalP95).toBe(3000);
    expect(anthropic.p50).toBe(200);
    expect(anthropic.p95).toBe(300);
    expect(anthropic.status).toBe("active");
    expect(anthropic.cost).toBe(1.25);
    expect(snapshot.totals.active).toBe(2);
  });
});
