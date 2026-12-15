import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  REDACTED_VALUE,
  redactHeaders,
  redactSensitiveFields,
  redactSensitiveText,
  redactUrl,
} from "../../open-sse/utils/redaction.js";

const fsState = vi.hoisted(() => ({ writes: [], appends: [] }));

vi.mock("fs", () => ({
  existsSync: vi.fn(() => true),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn((filePath, content) => {
    fsState.writes.push({ filePath, content });
  }),
  appendFileSync: vi.fn((filePath, content) => {
    fsState.appends.push({ filePath, content });
  }),
}));

const originalLoggingFlag = process.env.ENABLE_REQUEST_LOGS;
process.env.ENABLE_REQUEST_LOGS = "true";
const { createRequestLogger, logError } = await import("../../open-sse/utils/requestLogger.js");
if (originalLoggingFlag === undefined) delete process.env.ENABLE_REQUEST_LOGS;
else process.env.ENABLE_REQUEST_LOGS = originalLoggingFlag;

function writtenJson(index = 0) {
  return JSON.parse(fsState.writes[index].content);
}

describe("request-log credential redaction", () => {
  beforeEach(() => {
    fsState.writes.length = 0;
    fsState.appends.length = 0;
  });

  it("masks credential headers, body fields, and URL query secrets", async () => {
    const logger = await createRequestLogger("openai", "openai", "model-a");

    logger.logTargetRequest(
      "https://provider.example/v1/chat?api_key=url-secret&trace=visible",
      {
        Authorization: "Bearer header-secret",
        "x-api-key": "provider-secret",
        "x-9r-cli-token": "cli-secret",
        "Ocp-Apim-Subscription-Key": "subscription-secret",
        "X-Secret-Key": "secret-key-secret",
        Location: "https://callback.example/hook?code=location-secret#access_token=fragment-secret",
        "x-request-id": "request-123",
      },
      {
        apiKey: "body-secret",
        nested: { access_token: "nested-secret", prompt: "hello" },
        callbackUrl: "https://callback.example/hook?token=callback-secret",
      },
    );

    const record = writtenJson();
    expect(record.headers.Authorization).toBe(REDACTED_VALUE);
    expect(record.headers["x-api-key"]).toBe(REDACTED_VALUE);
    expect(record.headers["x-9r-cli-token"]).toBe(REDACTED_VALUE);
    expect(record.headers["Ocp-Apim-Subscription-Key"]).toBe(REDACTED_VALUE);
    expect(record.headers["X-Secret-Key"]).toBe(REDACTED_VALUE);
    expect(record.headers.Location).not.toContain("location-secret");
    expect(record.headers.Location).not.toContain("fragment-secret");
    expect(record.headers["x-request-id"]).toBe("request-123");
    expect(record.body.apiKey).toBe(REDACTED_VALUE);
    expect(record.body.nested.access_token).toBe(REDACTED_VALUE);
    expect(record.body.nested.prompt).toBe("hello");

    const serialized = fsState.writes[0].content;
    expect(serialized).not.toContain("url-secret");
    expect(serialized).not.toContain("header-secret");
    expect(serialized).not.toContain("provider-secret");
    expect(serialized).not.toContain("cli-secret");
    expect(serialized).not.toContain("subscription-secret");
    expect(serialized).not.toContain("secret-key-secret");
    expect(serialized).not.toContain("location-secret");
    expect(serialized).not.toContain("fragment-secret");
    expect(serialized).not.toContain("body-secret");
    expect(serialized).not.toContain("nested-secret");
    expect(serialized).not.toContain("callback-secret");
  });

  it("masks credentials embedded in the client endpoint URL", async () => {
    const logger = await createRequestLogger("openai", "openai", "model-a");

    logger.logClientRawRequest(
      "/v1/chat/completions?key=endpoint-secret&trace=visible",
      {},
      { model: "model-a" },
    );

    const record = writtenJson();
    expect(record.endpoint).not.toContain("endpoint-secret");
    expect(record.endpoint).toContain("trace=visible");
  });

  it("masks provider response credentials and error text", async () => {
    const logger = await createRequestLogger("openai", "openai", "model-a");

    logger.logProviderResponse(
      401,
      "Unauthorized",
      { "set-cookie": "session=response-secret", "x-request-id": "request-456" },
      { error: "Bearer response-secret" },
    );
    logger.logError(new Error("upstream rejected Bearer error-secret"), {
      api_key: "request-body-secret",
    });

    const response = writtenJson(0);
    const error = writtenJson(1);
    expect(response.headers["set-cookie"]).toBe(REDACTED_VALUE);
    expect(response.headers["x-request-id"]).toBe("request-456");
    expect(error.error).not.toContain("error-secret");
    expect(error.requestBody.api_key).toBe(REDACTED_VALUE);

    const serialized = fsState.writes.map((entry) => entry.content).join("\n");
    expect(serialized).not.toContain("response-secret");
    expect(serialized).not.toContain("request-body-secret");
  });

  it("redacts the legacy error log sink as well", () => {
    logError("openai", {
      error: new Error("Bearer legacy-secret"),
      url: "https://provider.example/v1?token=url-secret",
      model: "model-a",
      requestBody: { client_secret: "body-secret" },
    });

    expect(fsState.appends).toHaveLength(1);
    const serialized = fsState.appends[0].content;
    expect(serialized).not.toContain("legacy-secret");
    expect(serialized).not.toContain("url-secret");
    expect(serialized).not.toContain("body-secret");
  });

  it("redacts streaming chunks without mutating ordinary output", async () => {
    const logger = await createRequestLogger("openai", "openai", "model-a");
    logger.appendProviderChunk(JSON.stringify({
      api_key: "chunk-secret",
      token: "token-secret",
      authorization: "authorization-secret",
      content: "visible",
    }));

    const serialized = fsState.appends[0].content;
    expect(serialized).not.toContain("chunk-secret");
    expect(serialized).not.toContain("token-secret");
    expect(serialized).not.toContain("authorization-secret");
    expect(serialized).toContain("visible");
  });
});

describe("redaction helpers", () => {
  it("accepts Headers instances and preserves non-sensitive values", () => {
    const headers = new Headers({
      Authorization: "Bearer secret",
      "x-provider-token": "secret-2",
      "x-request-id": "visible",
    });
    expect(redactHeaders(headers)).toEqual({
      authorization: REDACTED_VALUE,
      "x-provider-token": REDACTED_VALUE,
      "x-request-id": "visible",
    });
  });

  it("masks URL userinfo, sensitive query parameters, and OAuth fragments", () => {
    const redacted = redactUrl("https://user:pass@provider.example/v1?key=secret&visible=yes");
    expect(redacted).not.toContain("user");
    expect(redacted).not.toContain("pass");
    expect(redacted).not.toContain("secret");
    expect(redacted).toContain("visible=yes");

    const fragment = redactUrl(
      "https://client.example/cb#access_token=fragment-secret&state=visible",
    );
    expect(fragment).not.toContain("fragment-secret");
    expect(fragment).toContain("state=visible");
  });

  it("redacts sensitive parameters in malformed URLs", () => {
    const redacted = redactUrl("http://[broken?api_key=malformed-secret&visible=yes");
    expect(redacted).not.toContain("malformed-secret");
    expect(redacted).toContain("visible=yes");
  });

  it("redacts credentials embedded in URL-bearing headers", () => {
    const redacted = redactHeaders({
      Location: "https://client.example/cb?code=oauth-secret",
    });
    expect(redacted.Location).not.toContain("oauth-secret");
  });

  it("does not expose credential fields on class instances", () => {
    class Payload {
      constructor() {
        this.apiKey = "class-secret";
        this.message = "visible";
      }
    }

    const redacted = redactSensitiveFields(new Payload());
    expect(redacted.apiKey).toBe(REDACTED_VALUE);
    expect(redacted.message).toBe("visible");
  });

  it("does not let special object keys mutate prototypes", () => {
    const payload = JSON.parse('{"__proto__":{"apiKey":"nested-secret"},"safe":"visible"}');
    const redacted = redactSensitiveFields(payload);

    expect(Object.getPrototypeOf(redacted)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(redacted, "__proto__")).toBe(true);
    expect(redacted.__proto__.apiKey).toBe(REDACTED_VALUE);
    expect({}.apiKey).toBeUndefined();
  });

  it("masks common credential shapes in diagnostic text", () => {
    const text = redactSensitiveText(
      'Authorization: Bearer abc.def api_key="secret-value" password="two words" token=token-value jwt=jwt-value subscription_key=subscription-value',
    );
    expect(text).not.toContain("abc.def");
    expect(text).not.toContain("secret-value");
    expect(text).not.toContain("two words");
    expect(text).not.toContain("token-value");
    expect(text).not.toContain("jwt-value");
    expect(text).not.toContain("subscription-value");
  });

  it("keeps numeric status codes readable while masking opaque codes", () => {
    const text = redactSensitiveText("status code: 500 oauth code=opaque-secret");
    expect(text).toContain("500");
    expect(text).not.toContain("opaque-secret");
  });

  it("masks credential fields in structured payloads", () => {
    const redacted = redactSensitiveFields({
      jwt: "jwt-secret",
      subscription_key: "subscription-secret",
      auth: "auth-secret",
      nested: { token: "nested-token" },
      safe: "visible",
    });
    expect(redacted.jwt).toBe(REDACTED_VALUE);
    expect(redacted.subscription_key).toBe(REDACTED_VALUE);
    expect(redacted.auth).toBe(REDACTED_VALUE);
    expect(redacted.nested.token).toBe(REDACTED_VALUE);
    expect(redacted.safe).toBe("visible");
  });
});
