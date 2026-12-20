import { NextResponse } from "next/server";
import { getProviderConnections, getDisabledModels } from "@/lib/db/index.js";
import { getModelsByProviderId, PROVIDER_ID_TO_ALIAS } from "open-sse/config/providerModels.js";
import { AI_PROVIDERS } from "@/shared/constants/providers.js";

export const dynamic = "force-dynamic";

// Providers that should never be offered as redirect targets in the reroute modal.
const EXCLUDED_REROUTE_PROVIDERS = new Set(["local-device", "mimo-free", "mmf"]);

export async function GET() {
  try {
    const connections = await getProviderConnections();
    const disabledModels = await getDisabledModels();

    // Active providers with at least one active connection or noAuth
    const activeProviderIds = new Set(
      connections
        .filter((c) => c.isActive !== false)
        .map((c) => c.provider)
    );
    for (const [id, provider] of Object.entries(AI_PROVIDERS)) {
      if (provider?.noAuth) {
        activeProviderIds.add(id);
      }
    }

    const providers = {};

    for (const providerId of activeProviderIds) {
      if (EXCLUDED_REROUTE_PROVIDERS.has(providerId)) continue;
      const alias = PROVIDER_ID_TO_ALIAS[providerId] || providerId;
      const models = getModelsByProviderId(providerId) || [];
      const disabledForProvider = disabledModels[alias] || disabledModels[providerId] || [];
      const display = AI_PROVIDERS[providerId] || {};
      // Skip TTS-only (or other media-only) providers — they cannot serve chat redirects.
      if (display.serviceKinds && !display.serviceKinds.includes("llm")) continue;

      const seen = new Set();
      const activeModels = [];
      for (const entry of models) {
        const model = typeof entry === "string" ? { id: entry, name: entry } : entry;
        if (!model?.id) continue;
        // Rerouting targets a chat request, so media/embedding/TTS models are noise.
        if (model.kind && model.kind !== "llm") continue;
        if (model.type === "tts") continue;
        if (disabledForProvider.includes(model.id)) continue;
        if (seen.has(model.id)) continue;
        seen.add(model.id);
        activeModels.push({
          id: model.id,
          name: model.name || model.id,
          value: `${providerId}/${model.id}`,
        });
      }

      if (activeModels.length > 0) {
        providers[providerId] = {
          id: providerId,
          alias,
          name: display.name || providerId,
          color: display.color || null,
          textIcon: display.textIcon || providerId.slice(0, 2).toUpperCase(),
          models: activeModels,
        };
      }
    }

    return NextResponse.json({ providers });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
