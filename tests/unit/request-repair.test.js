import { describe, it, expect, vi, beforeEach } from "vitest";
import "../translator/registerAll.js";

const { executeMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
}));

vi.mock("../../open-sse/executors/index.js", () => ({
  getExecutor: () => ({
    noAuth: true,
    execute: executeMock,
  }),
}));

vi.mock("../../open-sse/utils/requestLogger.js", () => ({
  createRequestLogger: async () => ({
    logClientRawRequest: vi.fn(),
    logRawRequest: vi.fn(),
    logTargetRequest: vi.fn(),
    logProviderResponse: vi.fn(),
    logConvertedResponse: vi.fn(),
    logError: vi.fn(),
  }),
}));

vi.mock("../../open-sse/utils/stream.js", () => ({
  COLORS: { red: "", reset: "" },
  createPassthroughStreamWithLogger: vi.fn(() => new TransformStream()),
  createSSETransformStreamWithLogger: vi.fn(() => new TransformStream()),
}));

vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
}));

const {
  repairRequestBody,
  applyLearnedRepairs,
  clearLearnedRepairs,
} = await import("../../open-sse/translator/concerns/requestRepair.js");
const { handleChatCore } = await import("../../open-sse/handlers/chatCore.js");

beforeEach(() => {
  vi.clearAllMocks();
  clearLearnedRepairs();
});

describe("requestRepair unit rules", () => {
  it("repairs Gemini thinkingLevel MINIMAL → low (no collateral changes) and remembers it", () => {
    const msg = "Thinking level MINIMAL is not supported for this model. Please retry with other thinking level.";
    const body = {
      generationConfig: {
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false },
      },
    };

    const repaired = repairRequestBody(body, msg, { provider: "gemini", model: "gemini-3.8-flash" });
    expect(repaired?.reason).toBe("thinkingLevel minimal->low");
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingLevel: "low", includeThoughts: false },
    });

    // Subsequent request gets repaired proactively before hitting upstream
    const nextBody = {
      generationConfig: {
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false },
      },
    };
    expect(applyLearnedRepairs(nextBody, { provider: "gemini", model: "gemini-3.8-flash" })).toBe(true);
    expect(nextBody.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low", includeThoughts: false });

    // Unrelated level is left untouched
    const highBody = { generationConfig: { thinkingConfig: { thinkingLevel: "high", includeThoughts: true } } };
    expect(applyLearnedRepairs(highBody, { provider: "gemini", model: "gemini-3.8-flash" })).toBe(false);
    expect(highBody.generationConfig.thinkingConfig.thinkingLevel).toBe("high");

    // Another model is not affected
    const otherModel = { generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } } };
    expect(applyLearnedRepairs(otherModel, { provider: "gemini", model: "gemini-3-pro" })).toBe(false);
    expect(otherModel.generationConfig.thinkingConfig.thinkingLevel).toBe("minimal");
  });

  it("repairs wrapped request.generationConfig.thinkingConfig (gemini-cli / antigravity)", () => {
    const body = {
      request: {
        generationConfig: {
          thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false },
        },
      },
    };
    const repaired = repairRequestBody(
      body,
      "Thinking level MINIMAL is not supported for this model.",
      { provider: "antigravity", model: "gemini-future" }
    );
    expect(repaired).not.toBeNull();
    expect(body.request.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low", includeThoughts: false });
  });

  it("escalates through the model's own declared levels and collapses the learned chain", () => {
    const opts = { provider: "gemini", model: "gemini-3-pro" };
    const makeBody = () => ({ generationConfig: { thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false } } });

    // Declared set for gemini-3-pro: minimal | low | medium | high → drop.
    const b1 = makeBody();
    expect(repairRequestBody(b1, "Thinking level MINIMAL is not supported for this model.", opts)?.reason)
      .toBe("thinkingLevel minimal->low");
    expect(repairRequestBody(b1, "Thinking level LOW is not supported for this model.", opts)?.reason)
      .toBe("thinkingLevel low->medium");
    expect(repairRequestBody(b1, "Thinking level MEDIUM is not supported for this model.", opts)?.reason)
      .toBe("thinkingLevel medium->high");
    expect(repairRequestBody(b1, "Thinking level HIGH is not supported for this model.", opts)?.reason)
      .toBe("thinkingLevel high->drop");
    expect(b1.generationConfig.thinkingConfig).toBeUndefined();

    // A fresh request jumps straight to the learned final state in one pass.
    const b2 = makeBody();
    expect(applyLearnedRepairs(b2, opts)).toBe(true);
    expect(b2.generationConfig.thinkingConfig).toBeUndefined();

    // Explicitly requesting the last failing rung also drops thinking.
    const b3 = { generationConfig: { thinkingConfig: { thinkingLevel: "high" } } };
    expect(applyLearnedRepairs(b3, opts)).toBe(true);
    expect(b3.generationConfig.thinkingConfig).toBeUndefined();
  });

  it("repairs any Gemini family from the model's declared levels (3.8, 3.x, wrapped antigravity)", () => {
    // 3.8 declares low|medium|high, so an unknown "minimal" starts at the lowest rung.
    const b1 = { generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } } };
    expect(repairRequestBody(b1, "Thinking level MINIMAL is not supported for this model.", { provider: "gemini", model: "gemini-3.8-flash" })?.reason)
      .toBe("thinkingLevel minimal->low");
    expect(b1.generationConfig.thinkingConfig.thinkingLevel).toBe("low");

    // Proto-style Gemini error that never says "not supported".
    const b2 = { generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } } };
    expect(repairRequestBody(
      b2,
      'Invalid value at \'generation_config.thinking_config.thinking_level\' (TYPE_ENUM), "minimal"',
      { provider: "vertex", model: "gemini-3.8-flash" }
    )?.reason).toBe("thinkingLevel minimal->low");
    expect(b2.generationConfig.thinkingConfig.thinkingLevel).toBe("low");

    // Wrapped antigravity/gemini-cli body climbs to the next declared level.
    const b3 = { request: { generationConfig: { thinkingConfig: { thinkingLevel: "medium" } } } };
    expect(repairRequestBody(b3, "Thinking level MEDIUM is not supported for this model.", { provider: "antigravity", model: "gemini-3.8-flash-high" })?.reason)
      .toBe("thinkingLevel medium->high");
    expect(b3.request.generationConfig.thinkingConfig.thinkingLevel).toBe("high");
  });

  it("drops thinkingConfig when Gemini reports thinking itself is unsupported", () => {
    const body = { generationConfig: { thinkingConfig: { thinkingLevel: "low", includeThoughts: true } } };
    expect(repairRequestBody(body, "Thinking is not supported for this model.", { provider: "gemini", model: "gemini-old" }))
      .not.toBeNull();
    expect(body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it("handles snake_case unknown-field payloads and rejects only includeThoughts when that is the culprit", () => {
    const b1 = { generationConfig: { thinkingConfig: { thinkingLevel: "low" } } };
    expect(repairRequestBody(
      b1,
      'Invalid JSON payload received. Unknown name "thinking_config" at \'generation_config\': Cannot find field.',
      { provider: "gemini", model: "gemini-2.0-flash" }
    )?.reason).toBe("drop thinkingConfig");
    expect(b1.generationConfig.thinkingConfig).toBeUndefined();

    const b2 = { generationConfig: { thinkingConfig: { thinkingLevel: "low", includeThoughts: true } } };
    expect(repairRequestBody(
      b2,
      'Unknown name "include_thoughts" at \'generation_config.thinking_config\': Cannot find field.',
      { provider: "vertex", model: "gemini-3-pro" }
    )?.reason).toBe("drop includeThoughts");
    expect(b2.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
  });

  it("falls back to the static ladder when the model declares no levels", () => {
    const body = { generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } } };
    expect(repairRequestBody(body, "Thinking level MINIMAL is not supported for this model.", { provider: "gemini", model: "gemini-old" })?.reason)
      .toBe("thinkingLevel minimal->low");
    expect(body.generationConfig.thinkingConfig.thinkingLevel).toBe("low");
  });

  it("repairs a Gemini thinkingBudget of 0 when the model cannot disable thinking", () => {
    const body = { generationConfig: { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } } };
    const repaired = repairRequestBody(
      body,
      "Budget 0 cannot be used for this model because thinking cannot be disabled.",
      { provider: "gemini", model: "gemini-2.5-pro" }
    );
    expect(repaired?.reason).toBe("thinkingBudget 0->1024");
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 1024, includeThoughts: false });
  });

  it("repairs max_tokens, Claude thinking.type, and unknown fields", () => {
    const b1 = { max_tokens: 1024 };
    expect(repairRequestBody(b1, "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.")).not.toBeNull();
    expect(b1).toEqual({ max_completion_tokens: 1024 });

    const b2 = { thinking: { type: "enabled", budget_tokens: 4096 } };
    expect(repairRequestBody(b2, '"thinking.type.enabled" is not supported for this model. Use "thinking.type.adaptive"')).not.toBeNull();
    expect(b2).toEqual({ thinking: { type: "adaptive" } });

    const b3 = { thinking: { type: "adaptive" }, messages: [] };
    expect(repairRequestBody(b3, 'thinking.type.adaptive is not supported for this model')).not.toBeNull();
    expect(b3).toEqual({ thinking: { type: "enabled", budget_tokens: 1024 }, messages: [] });

    const b4 = { thinking: { type: "enabled" }, messages: [] };
    expect(repairRequestBody(b4, "thinking.budget_tokens is required when thinking is enabled")).not.toBeNull();
    expect(b4).toEqual({ thinking: { type: "enabled", budget_tokens: 1024 }, messages: [] });

    const b5 = { thinking: { type: "enabled" }, messages: [] };
    expect(repairRequestBody(b5, 'invalid request body: json: unknown field "thinking"')).not.toBeNull();
    expect(b5).toEqual({ messages: [] });
  });

  it("maps an unsupported reasoning effort value mentioned without the field name", () => {
    const b1 = { reasoning_effort: "minimal" };
    expect(repairRequestBody(b1, "Unsupported value: 'minimal' is not supported with this model. Supported values are: 'low', 'medium', and 'high'.")).not.toBeNull();
    expect(b1.reasoning_effort).toBe("low");

    const b2 = { reasoning: { effort: "max", summary: "auto" } };
    expect(repairRequestBody(b2, "Invalid value: 'max'. Supported values are: 'low', 'medium', and 'high'.")).not.toBeNull();
    expect(b2.reasoning).toEqual({ effort: "xhigh", summary: "auto" });
  });

  it("returns null for non-repairable 400 errors (auth, missing messages, etc.)", () => {
    const body = { generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } } };
    expect(repairRequestBody(body, "API key not valid. Please pass a valid API key.")).toBeNull();
    expect(repairRequestBody(body, "Request payload size exceeds the limit.")).toBeNull();
    expect(repairRequestBody(null, "Thinking level MINIMAL is not supported")).toBeNull();
  });
});

describe("handleChatCore automatic 400 self-repair", () => {
  const makeArgs = () => ({
    body: {
      model: "gemini/gemini-3-future",
      stream: false,
      reasoning_effort: "none",
      messages: [{ role: "user", content: "hi" }],
    },
    modelInfo: { provider: "gemini", model: "gemini-3-future" },
    credentials: { apiKey: "test-key", providerSpecificData: {} },
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), line: vi.fn(), errorLine: vi.fn() },
    connectionId: "conn-1",
    rtkEnabled: false,
    headroomEnabled: false,
    cavemanEnabled: false,
    ponytailEnabled: false,
    clientRawRequest: { endpoint: "/v1/chat/completions", body: {}, headers: { accept: "application/json" } },
  });

  const err400 = (level) => ({
    error: {
      code: 400,
      message: `Thinking level ${level} is not supported for this model. Please retry with other thinking level.`,
      status: "INVALID_ARGUMENT",
    },
  });

  const okGemini = {
    candidates: [{ content: { role: "model", parts: [{ text: "repaired-ok" }] }, finishReason: "STOP" }],
  };

  function mockUpstream() {
    const seen = [];
    executeMock.mockImplementation(async ({ body }) => {
      const level = body.generationConfig?.thinkingConfig?.thinkingLevel ?? "none";
      seen.push(level);
      const failed = ["minimal", "low", "medium", "high"].includes(level) && seen.filter((l) => l === level).length === 1;
      const payload = failed ? err400(level.toUpperCase()) : okGemini;
      return {
        response: new Response(JSON.stringify(payload), {
          status: failed ? 400 : 200,
          headers: { "content-type": "application/json" },
        }),
        url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-future:generateContent",
        headers: {},
        transformedBody: body,
      };
    });
    return seen;
  }

  it("escalates the thinking level on 400s, retries automatically, then caches the repair", async () => {
    const seen = mockUpstream();

    // minimal → 400, low → 400, medium → 400, high → 400, thinking dropped → 200
    const r1 = await handleChatCore(makeArgs());
    expect(r1.success).toBe(true);
    expect(seen).toEqual(["minimal", "low", "medium", "high", "none"]);

    // The learned chain now applies in one pass, before dispatch.
    const r2 = await handleChatCore(makeArgs());
    expect(r2.success).toBe(true);
    expect(seen).toEqual(["minimal", "low", "medium", "high", "none", "none"]);
  });

  it("does not retry non-400 errors or non-repairable 400s", async () => {
    executeMock.mockImplementation(async ({ body }) => ({
      response: new Response(
        JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }),
        { status: 400, headers: { "content-type": "application/json" } }
      ),
      url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-future:generateContent",
      headers: {},
      transformedBody: body,
    }));

    const r = await handleChatCore(makeArgs());
    expect(r.success).toBe(false);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });
});
