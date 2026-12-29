// Regression check: proxyFetch.js must survive double instantiation in one process
// (next dev loads it twice — server chunk + SSR chunk). Without the global-marker
// guard, instance #2 captures instance #1's patchedFetch as its "original" and
// every fetch ping-pongs until RangeError: Maximum call stack size exceeded.
// Run: node tests/unit/proxyfetch-double-instantiation.test.mjs
import assert from "node:assert";

const sentinelCalls = [];
globalThis.fetch = async (url) => { sentinelCalls.push(String(url)); return new Response("ok", { status: 200 }); };

const base = new URL("../../open-sse/utils/proxyFetch.js", import.meta.url).href;
const m1 = await import(`${base}?v=1`); // instance 1
const m2 = await import(`${base}?v=2`); // instance 2 (cache-busted query = separate module)

await globalThis.fetch("https://example.com/a", {}); // patched global (instance 1)
await m2.proxyAwareFetch("https://example.com/b", {}); // instance 2 export (never patched global)
await m1.proxyAwareFetch("https://example.com/c", {}); // instance 1 export

assert.deepStrictEqual(sentinelCalls, [
  "https://example.com/a",
  "https://example.com/b",
  "https://example.com/c",
], `expected one sentinel call per fetch, got: ${JSON.stringify(sentinelCalls)}`);
console.log("PASS: double-instantiated proxyFetch has no recursion (3 fetches → 3 sentinel calls)");
