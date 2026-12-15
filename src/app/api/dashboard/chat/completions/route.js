import { handleChat } from "@/sse/handlers/chat.js";
import { initTranslators } from "open-sse/translator/index.js";

let initialized = false;

async function ensureInitialized() {
  if (!initialized) {
    await initTranslators();
    initialized = true;
  }
}

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/**
 * Dashboard chat endpoint.
 *
 * Authenticated by the dashboard session cookie (dashboardGuard deny-by-default
 * for /api/*), so the request is passed as a trusted dashboard call: the public
 * API-key gate does not apply, every other routing/fallback check still does.
 */
export async function POST(request) {
  await ensureInitialized();
  return await handleChat(request, null, { trustedDashboard: true });
}
