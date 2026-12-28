// Availability matching for the basic-chat model picker (ModelPickerModal):
// badges must appear only for models of active providers, and must match
// locks stored under the raw model id or the `__all` connection-wide form.
import { describe, expect, it } from "vitest";
import {
  buildAvailabilityMap,
  statusForModel,
} from "../../src/app/(dashboard)/dashboard/basic-chat/modelAvailability.js";

const groups = [
  { providerId: "anthropic", models: [] },
  { providerId: "openai", models: [] },
];

describe("buildAvailabilityMap — active providers only", () => {
  it("keeps entries for providers present in groups", () => {
    const map = buildAvailabilityMap(groups, [
      { provider: "anthropic", model: "claude-x", status: "cooldown" },
    ]);
    expect(map.get("anthropic::claude-x")).toEqual({ provider: "anthropic", model: "claude-x", status: "cooldown" });
  });

  it("drops entries for inactive providers", () => {
    const map = buildAvailabilityMap(groups, [
      { provider: "inactive-provider", model: "some-model", status: "unavailable" },
    ]);
    expect(map.size).toBe(0);
  });

  it("tolerates missing availability", () => {
    expect(buildAvailabilityMap(groups, undefined).size).toBe(0);
  });
});

describe("statusForModel — id forms", () => {
  it("matches the raw id behind the provider prefix", () => {
    const map = buildAvailabilityMap(groups, [
      { provider: "anthropic", model: "claude-sonnet-4", status: "cooldown" },
    ]);
    const model = { id: "anthropic/claude-sonnet-4", providerId: "anthropic" };
    expect(statusForModel(model, map)?.status).toBe("cooldown");
  });

  it("matches a connection-wide __all outage", () => {
    const map = buildAvailabilityMap(groups, [
      { provider: "openai", model: "__all", status: "unavailable" },
    ]);
    const model = { id: "openai/gpt-5", providerId: "openai" };
    expect(statusForModel(model, map)?.status).toBe("unavailable");
  });

  it("matches bare ids without a provider prefix", () => {
    const map = buildAvailabilityMap(groups, [
      { provider: "openai", model: "gpt-4o", status: "cooldown" },
    ]);
    const model = { id: "gpt-4o", providerId: "openai" };
    expect(statusForModel(model, map)?.status).toBe("cooldown");
  });

  it("returns null for healthy models", () => {
    const map = buildAvailabilityMap(groups, []);
    expect(statusForModel({ id: "anthropic/claude-x", providerId: "anthropic" }, map)).toBeNull();
  });
});