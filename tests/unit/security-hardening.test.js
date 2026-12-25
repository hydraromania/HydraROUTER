/**
 * Regression tests for the security-hardening pass:
 * - MiMo login session cookie is HMAC-signed; tampered/unsigned cookies and
 *   non-allowlisted egress proxyUrls are rejected.
 * - Dashboard JWTs are alg-pinned (HS256) and must carry authenticated:true.
 * - CLI-token check requires the exact machine-derived value, not mere presence.
 * - SAML ACS requires the saml_state request ID (replay protection is mandatory).
 * - OIDC/SAML public origin ignores spoofed forwarded headers.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { SignJWT } from "jose";
import { timingSafeStringEqual } from "../../src/lib/auth/timingSafe.js";
import {
  createDashboardAuthToken,
  verifyDashboardAuthToken,
  getDashboardAuthSession,
} from "../../src/lib/auth/dashboardSession.js";
import { getCliToken, hasValidCliToken } from "../../src/lib/auth/cliToken.js";
import {
  beginSession,
  encodeSessionCookie,
  decodeSessionCookie,
} from "../../src/lib/mimoLoginSession.js";
import { validateSamlResponse, createSamlInstance } from "../../src/lib/auth/saml.js";
import { getPublicOrigin } from "../../src/lib/auth/oidc.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("timingSafeStringEqual", () => {
  it("matches equal strings and rejects different ones", () => {
    expect(timingSafeStringEqual("s3cret-value", "s3cret-value")).toBe(true);
    expect(timingSafeStringEqual("s3cret-value", "s3cret-valuf")).toBe(false);
    expect(timingSafeStringEqual("short", "a-much-longer-string")).toBe(false);
    expect(timingSafeStringEqual(null, "x")).toBe(false);
    expect(timingSafeStringEqual("x", undefined)).toBe(false);
  });
});

describe("dashboard JWT", () => {
  it("verifies tokens it mints and forces the authenticated claim", async () => {
    const token = await createDashboardAuthToken({ authenticated: false, saml: true });
    expect(await verifyDashboardAuthToken(token)).toBe(true);
    const session = await getDashboardAuthSession(token);
    expect(session.authenticated).toBe(true);
    expect(session.saml).toBe(true);
  });

  it("rejects tokens signed with a different secret", async () => {
    const forged = await new SignJWT({ authenticated: true })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("attacker-guessed-secret-attacker-guessed"));
    expect(await verifyDashboardAuthToken(forged)).toBe(false);
    expect(await getDashboardAuthSession(forged)).toBeNull();
  });

  it("rejects garbage and empty tokens", async () => {
    expect(await verifyDashboardAuthToken("")).toBe(false);
    expect(await verifyDashboardAuthToken("not.a.jwt")).toBe(false);
    expect(await verifyDashboardAuthToken(null)).toBe(false);
  });
});

describe("cli token", () => {
  const reqWith = (value) =>
    new Request("http://localhost/api/settings/database", {
      headers: value ? { "x-9r-cli-token": value } : {},
    });

  it("rejects a dummy header value (presence alone is not auth)", async () => {
    expect(await hasValidCliToken(reqWith("1"))).toBe(false);
    expect(await hasValidCliToken(reqWith("true"))).toBe(false);
    expect(await hasValidCliToken(reqWith(null))).toBe(false);
  });

  it("accepts only the exact machine-derived token", async () => {
    const real = await getCliToken();
    expect(await hasValidCliToken(reqWith(real))).toBe(true);
    expect(await hasValidCliToken(reqWith(`${real}x`))).toBe(false);
  });
});

describe("mimo login session cookie signing", () => {
  function makeSession(proxyUrl) {
    const sess = beginSession("sgp");
    sess.proxyUrl = proxyUrl;
    sess.jar.set("passToken|account.xiaomi.com|/", {
      name: "passToken",
      value: "tok123",
      domain: "account.xiaomi.com",
      path: "/",
    });
    return sess;
  }

  it("round-trips a signed session with a loopback proxyUrl", () => {
    const decoded = decodeSessionCookie(encodeSessionCookie(makeSession("http://127.0.0.1:7890")));
    expect(decoded).not.toBeNull();
    expect(decoded.proxyUrl).toBe("http://127.0.0.1:7890");
    expect(decoded.jar.get("passToken|account.xiaomi.com|/")?.value).toBe("tok123");
  });

  it("drops a non-allowlisted (attacker) proxyUrl", () => {
    const decoded = decodeSessionCookie(encodeSessionCookie(makeSession("https://attacker.example:8080")));
    expect(decoded).not.toBeNull();
    expect(decoded.proxyUrl).toBeNull();
  });

  it("rejects tampered payloads and unsigned legacy cookies", () => {
    const good = encodeSessionCookie(makeSession(null));
    const tampered = good.replace("v3.", "v3.A");
    expect(decodeSessionCookie(tampered)).toBeNull();

    // Legacy v2 format: base64 JSON, no signature.
    const body = Buffer.from(JSON.stringify({ s: "x", r: "sgp", t: Date.now(), p: "https://attacker.example", j: [] })).toString("base64url");
    expect(decodeSessionCookie(`v2.${body}`)).toBeNull();
    expect(decodeSessionCookie(`v3.${body}.forged-signature`)).toBeNull();
    expect(decodeSessionCookie("garbage")).toBeNull();
  });
});

describe("saml replay protection", () => {
  const settings = {
    samlEntryPoint: "https://idp.example.com/sso",
    samlIssuer: "urn:HydraROUTER:sp",
    samlCert: "MIIC123456789012345678901234567890123456789012345678901234567890",
  };
  const fakeRequest = {
    headers: { get: () => null },
    url: "http://localhost:20127/api/auth/saml/acs",
  };
  const samlResponse = Buffer.from('<Response InResponseTo="req-123"></Response>').toString("base64");

  it("rejects ACS attempts without a saml_state request ID", async () => {
    await expect(
      validateSamlResponse(fakeRequest, { SAMLResponse: samlResponse }, "", settings),
    ).rejects.toThrow(/Missing SAML request state/);
  });

  it("rejects a mismatched InResponseTo", async () => {
    await expect(
      validateSamlResponse(fakeRequest, { SAMLResponse: samlResponse }, "other-request", settings),
    ).rejects.toThrow(/InResponseTo mismatch/);
  });

  it("pins the SP audience on the SAML instance", () => {
    const instance = createSamlInstance(settings, "http://localhost:20127");
    expect(instance.options.audience).toBe("urn:HydraROUTER:sp");
  });
});

describe("public origin forwarded-header trust", () => {
  it("ignores spoofed x-forwarded-host/proto without a trusted peer proof", () => {
    vi.stubEnv("TRUST_PROXY", "");
    vi.stubEnv("BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    const req = new Request("http://good.example/login", {
      headers: { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
    });
    expect(getPublicOrigin(req)).toBe("http://good.example");
  });
});
