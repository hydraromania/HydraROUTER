import { NextResponse } from "next/server";
import { randomBytes, scryptSync, createCipheriv } from "node:crypto";
import { getProviderConnections, getProviderNodes } from "@/models";

export const dynamic = "force-dynamic";

const SECRET_FIELDS = new Set([
  "apiKey", "accessToken", "refreshToken", "idToken", "sessionToken", "secretAccessKey",
]);

function stripSecrets(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_FIELDS.has(k)) continue;
    if (k === "providerSpecificData" && v && typeof v === "object") {
      out[k] = stripSecrets(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function encryptPayload(plaintext, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: true,
    alg: "aes-256-gcm",
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: ciphertext.toString("base64"),
  };
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const includeSecrets = searchParams.get("includeSecrets") === "true";
    const passphrase = searchParams.get("passphrase") || "";

    if (includeSecrets && passphrase.length < 8) {
      return NextResponse.json(
        { error: "Passphrase of at least 8 characters is required when includeSecrets=true" },
        { status: 400 }
      );
    }

    const [connections, nodes] = await Promise.all([
      getProviderConnections(),
      getProviderNodes(),
    ]);

    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      includeSecrets,
      providerNodes: nodes,
      providerConnections: includeSecrets ? connections : connections.map(stripSecrets),
    };

    if (includeSecrets) {
      return NextResponse.json(encryptPayload(JSON.stringify(payload), passphrase));
    }
    return NextResponse.json(payload);
  } catch (error) {
    console.error("[API] GET /api/providers/export failed:", error);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
