import { NextResponse } from "next/server";
import { scryptSync, createDecipheriv } from "node:crypto";
import {
  getProviderConnections,
  createProviderConnection,
  updateProviderConnection,
} from "@/models";

export const dynamic = "force-dynamic";

function decryptPayload(envelope, passphrase) {
  const key = scryptSync(passphrase, Buffer.from(envelope.salt, "base64"), 32);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(envelope.data, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString("utf8"));
}

export async function POST(request) {
  try {
    const body = await request.json();
    const dryRun = body?.dryRun !== false;
    let payload = body?.payload || body;

    if (payload?.encrypted) {
      const passphrase = body?.passphrase || "";
      if (!passphrase) {
        return NextResponse.json({ error: "Passphrase required for encrypted import" }, { status: 400 });
      }
      try {
        payload = decryptPayload(payload, passphrase);
      } catch {
        return NextResponse.json({ error: "Failed to decrypt payload (wrong passphrase or corrupted file)" }, { status: 400 });
      }
    }

    const incoming = Array.isArray(payload?.providerConnections) ? payload.providerConnections : [];
    const existing = await getProviderConnections();
    const byId = new Map(existing.map((c) => [c.id, c]));

    const diff = { create: [], update: [], conflicts: [] };
    for (const conn of incoming) {
      if (!conn?.provider) {
        diff.conflicts.push({ id: conn?.id || null, reason: "Missing provider" });
        continue;
      }
      if (conn.id && byId.has(conn.id)) {
        diff.update.push({ id: conn.id, provider: conn.provider, name: conn.name || null });
      } else {
        diff.create.push({ id: conn.id || null, provider: conn.provider, name: conn.name || null });
      }
    }

    if (dryRun) {
      return NextResponse.json({ dryRun: true, diff });
    }

    let created = 0;
    let updated = 0;
    for (const conn of incoming) {
      if (!conn?.provider) continue;
      if (conn.id && byId.has(conn.id)) {
        const { id, createdAt, updatedAt, ...rest } = conn;
        await updateProviderConnection(id, rest);
        updated += 1;
      } else {
        await createProviderConnection(conn);
        created += 1;
      }
    }

    return NextResponse.json({ dryRun: false, created, updated, diff });
  } catch (error) {
    console.error("[API] POST /api/providers/import failed:", error);
    return NextResponse.json({ error: error.message || "Import failed" }, { status: 400 });
  }
}
