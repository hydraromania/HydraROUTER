import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getComboById: vi.fn(),
  updateCombo: vi.fn(),
  deleteCombo: vi.fn(),
  getComboByName: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  resetComboRotation: vi.fn(),
}));

vi.mock("@/lib/localDb", () => mocks);
vi.mock("open-sse/services/combo.js", () => ({
  resetComboRotation: mocks.resetComboRotation,
}));

import { PUT } from "../../src/app/api/combos/[id]/route.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getComboById.mockResolvedValue({ id: "combo-1", name: "old-name", models: ["gemini/model-a"] });
  mocks.getComboByName.mockResolvedValue(null);
  mocks.updateCombo.mockResolvedValue({ id: "combo-1", name: "new-name", models: ["gemini/model-a"] });
  mocks.getSettings.mockResolvedValue({
    comboStrategies: {
      "old-name": {
        fallbackStrategy: "smart",
        smartPolicy: "strict",
        routerModel: "oc/router",
        confidenceThreshold: 0.85,
      },
      untouched: { fallbackStrategy: "fusion" },
    },
  });
  mocks.updateSettings.mockResolvedValue({});
});

describe("combo rename strategy migration", () => {
  it("moves the complete strategy override to the new combo name", async () => {
    const request = new Request("http://localhost/api/combos/combo-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "new-name" }),
    });

    const response = await PUT(request, { params: Promise.resolve({ id: "combo-1" }) });

    expect(response.status).toBe(200);
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      comboStrategies: {
        untouched: { fallbackStrategy: "fusion" },
        "new-name": {
          fallbackStrategy: "smart",
          smartPolicy: "strict",
          routerModel: "oc/router",
          confidenceThreshold: 0.85,
        },
      },
    });
    expect(mocks.resetComboRotation).toHaveBeenCalledWith("old-name");
    expect(mocks.resetComboRotation).toHaveBeenCalledWith("new-name");
  });
});
