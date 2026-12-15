import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  getProviderConnections: vi.fn(async () => [
    { provider: "anthropic", isActive: true },
    { provider: "openai", isActive: false },
  ]),
  getDisabledModels: vi.fn(async () => ({ anthropic: ["claude-old"] })),
}));

vi.mock("@/lib/db/index.js", () => db);
vi.mock("@/shared/constants/providers.js", () => ({
  AI_PROVIDERS: {
    anthropic: { name: "Anthropic", color: "#D97757", textIcon: "AN" },
  },
}));
vi.mock("open-sse/config/providerModels.js", () => ({
  PROVIDER_ID_TO_ALIAS: { anthropic: "anthropic" },
  getModelsByProviderId: (providerId) => providerId === "anthropic"
    ? [
        { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
        { id: "claude-old", name: "Claude Old" },
        { id: "claude-embed", name: "Claude Embed", kind: "embedding" },
      ]
    : [],
}));

const { GET } = await import("../../src/app/api/monitoring/internal-models/route.js");

describe("/api/monitoring/internal-models", () => {
  it("returns only active providers and chat-capable, enabled models", async () => {
    const response = await GET();
    const data = await response.json();

    expect(data.providers.openai).toBeUndefined();
    expect(data.providers.anthropic).toMatchObject({
      id: "anthropic",
      alias: "anthropic",
      name: "Anthropic",
      color: "#D97757",
      textIcon: "AN",
    });
    expect(data.providers.anthropic.models).toEqual([
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", value: "anthropic/claude-sonnet-4-5" },
    ]);
  });
});
