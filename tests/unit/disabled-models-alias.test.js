import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDisabledModels: vi.fn(),
  disableModels: vi.fn(),
  enableModels: vi.fn(),
}));

vi.mock("@/lib/disabledModelsDb", () => mocks);

import { GET, POST, DELETE } from "../../src/app/api/models/disabled/route.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDisabledModels.mockResolvedValue({
    codex: ["gpt-canonical"],
    cx: ["gpt-alias"],
  });
  mocks.disableModels.mockResolvedValue(undefined);
  mocks.enableModels.mockResolvedValue(undefined);
});

describe("disabled model provider aliases", () => {
  it("returns the union of canonical and legacy alias rows", async () => {
    const response = await GET(new Request("http://localhost/api/models/disabled?providerAlias=cx"));
    const data = await response.json();

    expect(data.ids.sort()).toEqual(["gpt-alias", "gpt-canonical"]);
  });

  it("writes and clears both identities so direct and combo routing agree", async () => {
    await POST(new Request("http://localhost/api/models/disabled", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerAlias: "cx", ids: ["gpt-test"] }),
    }));
    expect(mocks.disableModels.mock.calls.map((call) => call[0]).sort()).toEqual(["codex", "cx"]);

    await DELETE(new Request("http://localhost/api/models/disabled?providerAlias=cx&id=gpt-test", { method: "DELETE" }));
    expect(mocks.enableModels.mock.calls.map((call) => call[0]).sort()).toEqual(["codex", "cx"]);
  });
});
