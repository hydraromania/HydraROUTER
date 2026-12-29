#!/usr/bin/env node
// Watch the two non-manually-blocked nvidia models and log when they get blocked.
// Read-only: never writes to the DB. Appends to the log when a block state changes.
// Usage: node scripts/nvidia-block-watch.mjs
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import Database from "better-sqlite3";

const DATA_DIR = process.env.DATA_DIR || "/var/lib/hydrarouter";
const DB_FILE = path.join(DATA_DIR, "db", "data.sqlite");
const LOG_FILE = path.join(DATA_DIR, "nvidia-block-watch.log");
const MODELS = ["qwen/qwen4-35b-a3b", "thinkingmachines/inkling-2-mini"];
const POLL_MS = 30_000;

const { getModelRateLimits, setModelLimitOverrides } = await import("../open-sse/config/modelRateLimits.js");

function log(msg) {
  const line = `${new Date().toISOString()} | ${msg}`;
  fs.appendFileSync(LOG_FILE, line + "\n");
  console.log(line);
}

function stateOf(row, model, limits, connections, now) {
  const key = row.keyId;
  if (row.manualBlockUntil > now) return { model, key, status: "MANUAL BLOCK (până în 2100)", reason: "blocare manuală permanentă — deblocare din Rate Limits" };
  if (row.rateLimitedUntil > now) return { model, key, status: "429 cooldown", reason: `cooldown 429 — expira în ${Math.ceil((row.rateLimitedUntil - now) / 1000)}s` };
  if (Number.isFinite(limits.rpd) && row.rpdCount >= limits.rpd) return { model, key, status: "RPD exceeded", reason: `cota zilnică epuizată — ${row.rpdCount}/${limits.rpd} (resetează la ${new Date(row.rpdResetAt).toLocaleString("ro-RO", { timeZone: limits.resetTz })})` };
  if (Number.isFinite(limits.rpm) && row.rpmCount >= limits.rpm) return { model, key, status: "RPM exceeded", reason: `limită pe minut depășită — ${row.rpmCount}/${limits.rpm}` };
  return { model, key, status: "OK", reason: `${row.rpdCount}/${limits.rpd} RPD · ${row.rpmCount}/${limits.rpm} RPM` };
}

async function tick() {
  const db = new Database(DB_FILE, { readonly: true });
  try {
    const settingsRaw = db.prepare("SELECT data FROM settings WHERE id = 1").get()?.data;
    let overrides = {};
    try { overrides = JSON.parse(settingsRaw)?.rateLimitOverrides || {}; } catch { overrides = {}; }
    setModelLimitOverrides(overrides);

    const rows = db.prepare("SELECT keyId, modelId, rpmCount, rpdCount, rpmResetAt, rpdResetAt, rateLimitedUntil, manualBlockUntil FROM rateLimits WHERE providerId = 'nvidia' AND modelId IN (?, ?)").all(...MODELS);
    const connectionsRaw = db.prepare("SELECT id, name FROM providerConnections WHERE lower(provider) LIKE '%nvidia%'").all();
    const connections = new Map(connectionsRaw.map((c) => [c.id, c.name || c.id]));

    const states = [];
    for (const model of MODELS) {
      const limits = getModelRateLimits("nvidia", model);
      const now = Date.now();
      for (const row of rows.filter((r) => r.modelId === model)) {
        states.push(stateOf(row, model, limits, connections, now));
      }
    }

    for (const s of states) {
      const sig = `${s.status}|${s.reason}`;
      const id = `${s.model}|${s.key}`;
      const prev = globalThis.__prev?.[id];
      const name = connections.get(s.key) || s.key;
      if (prev === undefined) {
        log(`BASELINE | ${s.model} | ${name} (${s.key.slice(0, 8)}) → ${s.status} — ${s.reason}`);
      } else if (prev !== sig) {
        const kind = s.status === "OK" ? "RESOLVED" : "BLOCK";
        log(`${kind} | ${s.model} | ${name} (${s.key.slice(0, 8)}) → ${s.status} — ${s.reason}`);
      }
      globalThis.__prev = globalThis.__prev || {};
      globalThis.__prev[id] = sig;
    }
  } finally {
    db.close();
  }
}

globalThis.__prev = {};
try {
  await tick();
  console.log("--- watcher started, baseline logged ---");
} catch (err) {
  log(`WATCH-ERROR — ${err?.message || err}`);
}

for (;;) {
  await new Promise((r) => setTimeout(r, POLL_MS));
  try {
    await tick();
  } catch (err) {
    try { log(`WATCH-ERROR — ${err?.message || err}`); } catch {}
  }
}
