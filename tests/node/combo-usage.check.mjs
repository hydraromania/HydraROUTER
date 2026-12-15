import assert from "node:assert/strict";
import test from "node:test";

import { getComboUsage } from "../../src/lib/comboUsage.js";

test("aggregates usage for the models contained in a combo", () => {
  const stats = {
    byModel: {
      "gpt-4o (openai)": {
        rawModel: "gpt-4o",
        requests: 2,
        promptTokens: 30,
        completionTokens: 10,
        cost: 0.01,
        lastUsed: "2026-12-09T10:00:00.000Z",
      },
      "claude-3-5-sonnet (anthropic)": {
        rawModel: "claude-3-5-sonnet",
        requests: 1,
        promptTokens: 20,
        completionTokens: 5,
        cost: 0.02,
        lastUsed: "2026-12-10T10:00:00.000Z",
      },
      "other-model (openai)": {
        rawModel: "other-model",
        requests: 9,
        promptTokens: 90,
        completionTokens: 90,
        cost: 0.09,
      },
    },
  };

  const usage = getComboUsage(stats, {
    name: "test-combo",
    models: ["openai/gpt-4o", "anthropic/claude-3-5-sonnet"],
  });

  assert.deepEqual(usage, {
    requests: 3,
    promptTokens: 50,
    completionTokens: 15,
    cost: 0.03,
    lastUsed: "2026-12-10T10:00:00.000Z",
  });
});

test("keeps supporting direct combo-name usage entries", () => {
  const usage = getComboUsage(
    { byModel: { "legacy-combo": { requests: 1, promptTokens: 2, completionTokens: 3, cost: 0.04 } } },
    { name: "legacy-combo", models: [] },
  );

  assert.equal(usage.requests, 1);
  assert.equal(usage.cost, 0.04);
});
