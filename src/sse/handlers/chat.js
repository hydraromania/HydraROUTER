import "open-sse/index.js";

import {
  getProviderCredentials,
  markAccountUnavailable,
  clearAccountError,
  extractApiKey,
  isValidApiKey,
  hasAvailableProviderConnection,
} from "../services/auth.js";
import { handleAntigravityQuotaError, clearAntigravityStrikes } from "../services/antigravityQuota.js";
import { getSettings } from "@/lib/localDb";
import { getModelInfo, getComboModels } from "../services/model.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { DEFAULT_HEADROOM_URL } from "@/lib/headroom/detect";
import { errorResponse, unavailableResponse, isHighDemandError } from "open-sse/utils/error.js";
import { upstreamResponseHeaders } from "open-sse/utils/upstreamHeaders.js";
import { handleComboChat, handleFusionChat, detectRequiredCapabilities, withWebSearchFallback } from "open-sse/services/combo.js";
import { augmentModelsWithCapacityAdapter, withCapacityAdapterStripping, getActiveAdapterStrategy } from "open-sse/services/capacityAdapter.js";
import { handleBypassRequest } from "open-sse/utils/bypassHandler.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { detectFormatByEndpoint } from "open-sse/translator/formats.js";
import { resolveSessionIdentity } from "open-sse/utils/sessionManager.js";
import * as log from "../utils/logger.js";
import { updateProviderCredentials, checkAndRefreshToken } from "../services/tokenRefresh.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { getKeyAccessContext, enforceKeyAccess, enforceKeyAccessResolved, filterAdapterModels } from "../services/keyAccess.js";
import { resolveSmartChoice } from "../services/systemoneRouter.js";
import { isModelBlockedForKey, consumeRerouteHint, clearRerouteHint } from "@/lib/requestMonitor.js";
import { getModelsByProviderId } from "open-sse/config/providerModels.js";
import { getDisabledModels } from "@/lib/db/index.js";
import { getProviderAlias, resolveProviderId } from "@/shared/constants/providers.js";
import { withRoutingTrace, updateRoutingTrace, recordRoutingEvent } from "@/lib/routingTrace.js";

const MAX_REDIRECTION_ATTEMPTS = 5;

// Combo members must respect the dashboard "disabled models" list: a model that
// was disabled (manually or after a 120s no-response timeout) is skipped instead
// of being retried on every combo request.
async function filterDisabledComboModels(models) {
  let disabled;
  try {
    disabled = await getDisabledModels();
  } catch {
    return models;
  }
  if (!disabled || Object.keys(disabled).length === 0) return models;

  return models.filter((entry) => {
    if (typeof entry !== "string") return true;
    const slash = entry.indexOf("/");
    if (slash <= 0) return true;
    const provider = entry.slice(0, slash);
    const modelId = entry.slice(slash + 1);
    const alias = getProviderAlias(provider) || provider;
    const list = new Set([
      ...(disabled[alias] || []),
      ...(disabled[provider] || []),
    ]);
    return !list.has(modelId);
  });
}

/**
 * Handle chat completion request
 * Supports: OpenAI, Claude, Gemini, OpenAI Responses API formats
 * Format detection and translation handled by translator
 */
export async function handleChat(request, clientRawRequest = null, options = {}) {
  return withRoutingTrace({}, async () => {
    try {
      const response = await handleChatRequest(request, clientRawRequest, options);
      const contentType = (response?.headers?.get?.("content-type") || "").toLowerCase();
      if (response?.ok === false) {
        recordRoutingEvent("request.error", "Request failed", { status: response.status, reason: "response-error" });
      } else if (!contentType.includes("text/event-stream")) {
        recordRoutingEvent("request.completed", "Request completed", { status: response?.status || 200 });
      }
      return response;
    } catch (error) {
      recordRoutingEvent("request.error", "Request failed", { status: 500, reason: error?.name || "exception" });
      throw error;
    }
  });
}

async function handleChatRequest(request, clientRawRequest = null, options = {}) {
  let body;
  try {
    body = await request.json();
  } catch {
    log.warn("CHAT", "Invalid JSON body");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  // Build clientRawRequest for logging (if not provided)
  if (!clientRawRequest) {
    const url = new URL(request.url);
    clientRawRequest = {
      endpoint: url.pathname,
      body,
      headers: Object.fromEntries(request.headers.entries())
    };
  }
  // Claude Code marks a 1M-context request as `<model>[1m]`; the marker matches
  // no combo, alias or provider/model pair, so it must not reach resolution.
  // The capability travels in the anthropic-beta header, forwarded as-is.
  const { model: modelStr, contextMarker } = stripModelContextMarker(body.model);
  if (contextMarker) body.model = modelStr;

  const session = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
  const sessionId = session?.sessionId || null;
  updateRoutingTrace({ clientModel: modelStr || null });

  // Request summary is emitted as the unified "▶" line in chatCore (has fmt/thinking/account)

  // Log API key (masked)
  const authHeader = request.headers.get("Authorization");
  const apiKey = extractApiKey(request);
  if (authHeader && apiKey) {
    const masked = log.maskKey(apiKey);
    log.debug("AUTH", `API Key: ${masked}`);
  } else {
    log.debug("AUTH", "No API key provided (local mode)");
  }

  // Dashboard callers authenticate with the session cookie (dashboardGuard), not an
  // API key, so the public API-key gate must not apply to them.
  const trustedDashboard = options?.trustedDashboard === true;

  // Enforce API key if enabled in settings
  const settings = await getSettings();
  if (settings.requireApiKey && !trustedDashboard) {
    if (!apiKey) {
      log.warn("AUTH", "Missing API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    }
    const valid = await isValidApiKey(apiKey);
    if (!valid) {
      log.warn("AUTH", "Invalid API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
    }
  }

  if (!modelStr) {
    log.warn("CHAT", "Missing model");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  }

  // Per-key access control: a restricted key may call only its listed combos and
  // models. Checked once on the requested target, before bypass, combo expansion
  // and any credential lookup; an allowed combo grants the members it routes to.
  const keyAccess = await getKeyAccessContext(request);
  const keyAccessDenied = await enforceKeyAccess(keyAccess, modelStr);
  if (keyAccessDenied) return keyAccessDenied;
  recordRoutingEvent("request.validated", "Request validated", {
    model: modelStr,
    hasApiKey: Boolean(apiKey),
    hasSession: Boolean(sessionId),
  });

  // Bypass naming/warmup requests before combo rotation to avoid wasting rotation slots
  const userAgent = request?.headers?.get("user-agent") || "";
  const bypassResponse = handleBypassRequest(body, modelStr, userAgent, !!settings.ccFilterNaming);
  if (bypassResponse) return bypassResponse.response || bypassResponse;

  const requiredCapabilities = detectRequiredCapabilities(body);

  // Check if model is a combo (has multiple models with fallback)
  const comboModels = await getComboModels(modelStr);
  if (comboModels) {
    // Skip models disabled from the dashboard (also covers 120s no-response auto-disable).
    const activeComboModels = await filterDisabledComboModels(comboModels);
    if (activeComboModels.length === 0) {
      log.warn("COMBO", `All models in combo "${modelStr}" are disabled`);
      return errorResponse(HTTP_STATUS.SERVICE_UNAVAILABLE, `[combo ${modelStr}] all models are disabled`);
    }

    // Check for combo-specific strategy first, fallback to global
    const comboStrategies = settings.comboStrategies || {};
    const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
    const comboStrategy = comboSpecificStrategy || settings.comboStrategy || "fallback";
    const augmentedModels = await filterAdapterModels(keyAccess, withWebSearchFallback(augmentModelsWithCapacityAdapter(activeComboModels, requiredCapabilities, settings), requiredCapabilities), activeComboModels);
    const adapterAdded = augmentedModels.filter((m) => !activeComboModels.includes(m));
    updateRoutingTrace({ comboName: modelStr, strategy: comboStrategy, isCombo: true });
    recordRoutingEvent("combo.selected", "Combo resolved", {
      comboName: modelStr,
      strategy: comboStrategy,
      capabilities: [...requiredCapabilities],
      candidates: augmentedModels,
      total: augmentedModels.length,
    });

    const routingContext = { keyAccess, comboModels };

    if (comboStrategy === "fusion") {
      log.info("CHAT", `Combo "${modelStr}" with ${activeComboModels.length} models (strategy: fusion)`);
      return handleFusionChat({
        body,
        models: activeComboModels,
        handleSingleModel: (b, m, isPanel) => {
          let cleanRawReq = clientRawRequest;
          if (isPanel && clientRawRequest) {
            const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
            cleanRawReq = {
              ...clientRawRequest,
              body: cleanBody,
              headers: { ...clientRawRequest.headers, "x-internal-request": "true" },
            };
          } else if (clientRawRequest) {
            // Judge model and other internal combo calls
            cleanRawReq = {
              ...clientRawRequest,
              headers: { ...clientRawRequest.headers, "x-internal-request": "true" },
            };
          }
          return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, null, 0, routingContext);
        },
        log,
        comboName: modelStr,
        judgeModel: comboStrategies[modelStr]?.judgeModel,
        tuning: comboStrategies[modelStr]?.fusionTuning,
      });
    }

    const comboStickyLimit = settings.comboStickyRoundRobinLimit;
    const comboCfg = comboStrategies[modelStr] || {};
    log.info("CHAT", `Combo "${modelStr}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
    return handleComboChat({
      body,
      models: augmentedModels,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, null, 0, routingContext),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy,
      comboStickyLimit,
      sessionId,
      smartPolicy: comboCfg.smartPolicy || "smart",
      sessionSticky: comboCfg.sessionSticky !== false,
      confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
      resolveSmartChoice: comboStrategy === "smart"
        ? (b, m) => resolveSmartChoice({
            body: b,
            models: m,
            routerModel: comboCfg.routerModel,
            log,
          })
        : null,
    });
  }

  // Single model request — may still switch to a capacity-adapter model if the
  // target lacks a capability the request needs (e.g. no vision, request has an image).
  const routingContext = { keyAccess, comboModels: null };
  const soloAugmented = await filterAdapterModels(keyAccess, withWebSearchFallback(augmentModelsWithCapacityAdapter([modelStr], requiredCapabilities, settings), requiredCapabilities), [modelStr]);
  if (soloAugmented.length > 1) {
    const adapterAdded = soloAugmented.filter((m) => m !== modelStr);
    const adapterStrategy = getActiveAdapterStrategy(requiredCapabilities, settings);
    updateRoutingTrace({ comboName: modelStr, strategy: adapterStrategy, isCombo: false });
    recordRoutingEvent("combo.selected", "Capacity adapter resolved", {
      comboName: modelStr,
      strategy: adapterStrategy,
      capabilities: [...requiredCapabilities],
      candidates: soloAugmented,
      total: soloAugmented.length,
      reason: "required-capabilities",
    });
    log.info("CHAT", `Capacity adapter for [${[...requiredCapabilities].join(",")}] on "${modelStr}" → trying ${soloAugmented.join(", ")}`);
    return handleComboChat({
      body,
      models: soloAugmented,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, null, 0, routingContext),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy: adapterStrategy
    });
  }

  updateRoutingTrace({ comboName: null, strategy: "single", isCombo: false });
  recordRoutingEvent("routing.single", "Single model selected", {
    model: modelStr,
    strategy: "single",
    capabilities: [...requiredCapabilities],
    candidates: [modelStr],
    total: 1,
  });
  return handleSingleModelChat(body, modelStr, clientRawRequest, request, apiKey, contextMarker ? `${modelStr.slice(modelStr.indexOf("/") + 1)}[${contextMarker}]` : null, 0, routingContext);
}

/**
 * Handle single model chat request
 */
async function handleSingleModelChat(body, modelStr, clientRawRequest = null, request = null, apiKey = null, requestedModel = null, redirectionAttempts = 0, routingContext = null) {
  if (redirectionAttempts > 5) {
    log.error("CHAT", "Too many model redirections (>5)");
    return errorResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, "Too many redirections");
  }
  const modelInfo = await getModelInfo(modelStr);

  // If provider is null, this might be a combo name - check and handle
  if (!modelInfo.provider) {
    if (redirectionAttempts > 0 && routingContext?.keyAccess) {
      const denied = await enforceKeyAccess(routingContext.keyAccess, modelStr);
      if (denied) return denied;
    }
    const comboModels = await getComboModels(modelStr);
    if (comboModels) {
      const chatSettings = await getSettings();
      // Check for combo-specific strategy first, fallback to global
      const comboStrategies = chatSettings.comboStrategies || {};
      const comboSpecificStrategy = comboStrategies[modelStr]?.fallbackStrategy;
      const comboStrategy = comboSpecificStrategy || chatSettings.comboStrategy || "fallback";
      const requiredCapabilities = detectRequiredCapabilities(body);
      // Nested combo (a combo member that is itself a combo): the access decision
      // was made on the outer target; only drop adapter models the key may not call.
      const keyAccess = await getKeyAccessContext(request);
      const augmentedModels = await filterAdapterModels(keyAccess, withWebSearchFallback(augmentModelsWithCapacityAdapter(comboModels, requiredCapabilities, chatSettings), requiredCapabilities), comboModels);
      const adapterAdded = augmentedModels.filter((m) => !comboModels.includes(m));
      const routingContext = { keyAccess, comboModels };

      if (comboStrategy === "fusion") {
        log.info("CHAT", `Combo "${modelStr}" with ${comboModels.length} models (strategy: fusion)`);
        return handleFusionChat({
          body,
          models: comboModels,
          handleSingleModel: (b, m, isPanel) => {
            let cleanRawReq = clientRawRequest;
            if (isPanel && clientRawRequest) {
              const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
              cleanRawReq = {
                ...clientRawRequest,
                body: cleanBody,
                headers: { ...clientRawRequest.headers, "x-internal-request": "true" },
              };
            }
            return handleSingleModelChat(b, m, cleanRawReq, request, apiKey, null, 0, routingContext);
          },
          log,
          comboName: modelStr,
          judgeModel: comboStrategies[modelStr]?.judgeModel,
          tuning: comboStrategies[modelStr]?.fusionTuning,
        });
      }

      const comboStickyLimit = chatSettings.comboStickyRoundRobinLimit;
      const comboCfg = comboStrategies[modelStr] || {};
      const nestedSession = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
      const nestedSessionId = nestedSession?.sessionId || null;
      log.info("CHAT", `Combo "${modelStr}" with ${augmentedModels.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
      return handleComboChat({
        body,
        models: augmentedModels,
        handleSingleModel: withCapacityAdapterStripping(
          (b, m) => handleSingleModelChat(b, m, clientRawRequest, request, apiKey, null, 0, routingContext),
          adapterAdded
        ),
        log,
        comboName: modelStr,
        comboStrategy,
        comboStickyLimit,
        sessionId: nestedSessionId,
        smartPolicy: comboCfg.smartPolicy || "smart",
        sessionSticky: comboCfg.sessionSticky !== false,
        confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
        resolveSmartChoice: comboStrategy === "smart"
          ? (b, m) => resolveSmartChoice({
              body: b,
              models: m,
              routerModel: comboCfg.routerModel,
              log,
            })
          : null,
      });
    }
    log.warn("CHAT", "Invalid model format", { model: modelStr });
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");
  }

  let { provider, model } = modelInfo;

  // Recovery candidates inherit the original request's authorization boundary.
  // A restricted combo grants its members; any other target must be explicitly
  // allowed for the key. Unrestricted requests keep provider-level recovery.
  const canUseRecoveredModel = async (candidateProvider, candidateModel) => {
    const keyAccess = routingContext?.keyAccess;
    if (!keyAccess) return true;

    for (const member of routingContext?.comboModels || []) {
      if (typeof member !== "string" || !member.includes("/")) continue;
      const memberInfo = await getModelInfo(member);
      if (memberInfo?.provider === candidateProvider && memberInfo?.model === candidateModel) return true;
    }

    const candidate = `${candidateProvider}/${candidateModel}`;
    return !(await enforceKeyAccessResolved(keyAccess, candidate, candidateProvider, candidateModel));
  };

  if (redirectionAttempts > 0 && !(await canUseRecoveredModel(provider, model))) {
    return errorResponse(HTTP_STATUS.FORBIDDEN, `Model ${provider}/${model} is not allowed for this API key`);
  }

  // A manual reroute from the dashboard cannot swap a stream that has already
  // been committed to the client. It leaves a one-shot hint instead; apply it
  // to the client's retry for the same source model.
  const manualRerouteTarget = consumeRerouteHint(apiKey, provider, model);
  if (manualRerouteTarget) {
    if (redirectionAttempts >= MAX_REDIRECTION_ATTEMPTS) {
      return errorResponse(HTTP_STATUS.SERVICE_UNAVAILABLE, "Too many redirections");
    }
    log.info("CHAT", `Applying manual reroute target ${manualRerouteTarget} for ${provider}/${model}`);
    return handleSingleModelChat(body, manualRerouteTarget, clientRawRequest, request, apiKey, null, redirectionAttempts + 1, routingContext);
  }

  const preferredConnectionId = request?.headers?.get("x-connection-id") || null;
  const pinnedOnly = request?.headers?.get("x-connection-id-pin") === "1";

  // Requirement 4 & 5 & 6: Redirect blocked model to next model in provider order
  const chatSettings = await getSettings();
  const tryConfiguredModelFallback = async (reason, status = null, sourceModel = model) => {
    if (redirectionAttempts >= MAX_REDIRECTION_ATTEMPTS) return null;
    const target = getConfiguredModelFallback(chatSettings, provider, sourceModel);
    if (!target) return null;

    const targetInfo = await getModelInfo(target);
    const currentCanonical = `${provider}/${sourceModel}`;
    const targetCanonical = targetInfo?.provider ? `${targetInfo.provider}/${targetInfo.model}` : target;
    if (targetCanonical === currentCanonical || routingContext?.fallbackVisited?.has(targetCanonical)) {
      return null;
    }

    if (routingContext?.keyAccess) {
      const allowed = targetInfo?.provider
        ? await canUseRecoveredModel(targetInfo.provider, targetInfo.model)
        : !(await enforceKeyAccess(routingContext.keyAccess, target));
      if (!allowed) return null;
    }

    const nextVisited = new Set(routingContext?.fallbackVisited || []);
    nextVisited.add(currentCanonical);
    const nextRoutingContext = { ...routingContext, fallbackVisited: nextVisited };

    log.warn("CHAT", `Model ${currentCanonical} failed (${reason}); redirecting to configured fallback ${target}`);
    recordRoutingEvent("model.redirect", "Configured fallback model redirect", {
      provider,
      from: sourceModel,
      to: target,
      status,
      reason,
    });
    return handleSingleModelChat(
      body,
      target,
      clientRawRequest,
      request,
      apiKey,
      null,
      redirectionAttempts + 1,
      nextRoutingContext
    );
  };

  const originalModel = model;
  model = await resolveUnblockedModel(provider, model, apiKey, chatSettings, { canUseModel: canUseRecoveredModel });
  if (model !== originalModel) {
    const configuredFallback = await tryConfiguredModelFallback("blocked", HTTP_STATUS.SERVICE_UNAVAILABLE, originalModel);
    if (configuredFallback) return configuredFallback;
  }

  // Provider recovery runs before combo-level failover. A combo is only an
  // aggregation interface: each member must first honor the provider's own
  // model order, connection rotation and cooldown state.
  const tryProviderRateLimitFallback = async (credentialKeyId = null) => {
    if (redirectionAttempts >= MAX_REDIRECTION_ATTEMPTS) return null;
    const nextModel = await resolveUnblockedModel(
      provider,
      model,
      credentialKeyId || apiKey,
      chatSettings,
      { force: true, llmOnly: true, startAfter: true, canUseModel: canUseRecoveredModel }
    );
    if (nextModel === model) return null;

    log.warn("CHAT", `Rate limit on ${provider}/${model}; trying provider fallback ${provider}/${nextModel}`);
    recordRoutingEvent("model.redirect", "Rate-limited model redirect", {
      provider,
      from: model,
      to: nextModel,
      status: 429,
      reason: "rate-limit",
    });
    return handleSingleModelChat(
      body,
      `${provider}/${nextModel}`,
      clientRawRequest,
      request,
      apiKey,
      null,
      redirectionAttempts + 1,
      routingContext
    );
  };

  // Extract userAgent from request
  const userAgent = request?.headers?.get("user-agent") || "";

  // Try with available accounts (fallback on errors)
  const excludeConnectionIds = new Set();
  let lastError = null;
  let lastStatus = null;
  let lastHeaders = null;

  while (true) {
    const credentials = await getProviderCredentials(provider, excludeConnectionIds, model, { requestedModel: requestedModel || model, preferredConnectionId, pinPreferredConnection: pinnedOnly });

    // All accounts unavailable. Before surfacing a cooldown to the combo (or
    // client), give the provider's configured model order a chance to recover.
    if (!credentials || credentials.allRateLimited) {
      const configuredFallback = await tryConfiguredModelFallback(
        credentials?.allRateLimited ? "all-rate-limited" : (lastStatus ? `upstream-${lastStatus}` : "no-credentials"),
        lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE
      );
      if (configuredFallback) return configuredFallback;
      if (credentials?.allRateLimited || lastStatus === HTTP_STATUS.RATE_LIMITED) {
        const fallbackResponse = await tryProviderRateLimitFallback(credentials?.connectionId || credentials?.apiKey);
        if (fallbackResponse) return fallbackResponse;
      }
      if (credentials?.allRateLimited) {
        const errorMsg = lastError || credentials.lastError || "Unavailable";
        const status = HTTP_STATUS.SERVICE_UNAVAILABLE;
        log.warn("CHAT", `[${provider}/${model}] ${errorMsg} (${credentials.retryAfterHuman})`);
        return unavailableResponse(status, `[${provider}/${model}] ${errorMsg}`, credentials.retryAfter, credentials.retryAfterHuman, lastHeaders);
      }
      if (excludeConnectionIds.size === 0) {
        log.warn("AUTH", `No active credentials for provider: ${provider}`);
        return errorResponse(HTTP_STATUS.NOT_FOUND, `No active credentials for provider: ${provider}`);
      }
      log.warn("CHAT", "No more accounts available", { provider });
      return errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable", lastHeaders);
    }

    // Account selection shown in the unified "▶" line (acc:...)
    const refreshedCredentials = await checkAndRefreshToken(provider, credentials);

    // Ensure real project ID is available for providers that need it (P0 fix: cold miss)
    if ((provider === "antigravity" || provider === "gemini-cli") && !refreshedCredentials.projectId) {
      const pid = await getProjectIdForConnection(credentials.connectionId, refreshedCredentials.accessToken, provider);
      if (pid) {
        refreshedCredentials.projectId = pid;
        // Persist to DB in background so subsequent requests have it immediately
        updateProviderCredentials(credentials.connectionId, { projectId: pid }).catch(() => { });
      }
    }

    // Manual blocks and local cooldowns are keyed by connection id. Timeout
    // blocks historically used the provider API key, so check both identities.
    const credentialKeyId = credentials?.connectionId || credentials?.apiKey || apiKey;
    const unblockedModel = await resolveUnblockedModel(provider, model, credentialKeyId, chatSettings, {
      canUseModel: canUseRecoveredModel,
      alternateKey: credentials?.apiKey,
    });
    if (unblockedModel !== model) {
      const configuredFallback = await tryConfiguredModelFallback("blocked", HTTP_STATUS.SERVICE_UNAVAILABLE);
      if (configuredFallback) return configuredFallback;
      if (redirectionAttempts < MAX_REDIRECTION_ATTEMPTS) {
        log.info("CHAT", `Rerouting blocked ${provider}/${model} -> ${provider}/${unblockedModel}`);
        return handleSingleModelChat(body, `${provider}/${unblockedModel}`, clientRawRequest, request, apiKey, null, redirectionAttempts + 1, routingContext);
      }
      return errorResponse(HTTP_STATUS.SERVICE_UNAVAILABLE, `[${provider}/${model}] is blocked and no fallback model is available`);
    }

    // chatCore remains the authoritative token-aware preflight. Credential
    // selection already excluded known blocked/cooling-down connections.
    const providerThinking = (chatSettings.providerThinking || {})[provider] || null;
    const result = await handleChatCore({
      body: { ...body, model: `${provider}/${model}` },
      modelInfo: { provider, model },
      credentials: refreshedCredentials,
      log,
      clientRawRequest,
      connectionId: credentials.connectionId,
      userAgent,
      apiKey,
      comboName: routingContext?.comboName || null,
      strategy: routingContext?.strategy || null,
      ccFilterNaming: !!chatSettings.ccFilterNaming,
      rtkEnabled: !!chatSettings.rtkEnabled,
      headroomEnabled: !!chatSettings.headroomEnabled,
      headroomUrl: chatSettings.headroomUrl || DEFAULT_HEADROOM_URL,
      headroomCompressUserMessages: !!chatSettings.headroomCompressUserMessages,
      headroomTimeoutMs: chatSettings.headroomTimeoutMs,
      cavemanEnabled: !!chatSettings.cavemanEnabled,
      cavemanLevel: chatSettings.cavemanLevel || "full",
      ponytailEnabled: !!chatSettings.ponytailEnabled,
      ponytailLevel: chatSettings.ponytailLevel || "full",
      customPromptEnabled: !!chatSettings.customPromptEnabled,
      customPrompt: chatSettings.customPrompt || "",
      providerThinking,
      // Per-provider user overrides (custom headers / connect timeout) from settings
      providerOverrides: (chatSettings.providerOverrides || {})[provider] || null,
      // Detect source format by endpoint + body
      sourceFormatOverride: request?.url ? detectFormatByEndpoint(new URL(request.url).pathname, body) : null,
      onCredentialsRefreshed: async (newCreds) => {
        await updateProviderCredentials(credentials.connectionId, {
          ...newCreds,
          existingProviderSpecificData: credentials.providerSpecificData,
          testStatus: "active"
        });
      },
      onRequestSuccess: async () => {
        await clearAccountError(credentials.connectionId, credentials, model);
        // "Consecutive" strikes: a success clears the breaker for this pair.
        clearAntigravityStrikes(credentials.connectionId, model);
      }
    });

    if (result.success) return result.response;

    if (result.localRateLimit) {
      // chatCore already consulted the shared tracker. Rotate the connection,
      // but do not manufacture an upstream 429 or increment its strike count.
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = HTTP_STATUS.RATE_LIMITED;
      lastHeaders = upstreamResponseHeaders(result.response?.headers);
      continue;
    }

    // Upstream 503 "high demand": the model is capacity-constrained, not the
    // credential. Rotating API keys would just repeat the same 503 (and can
    // take minutes); move to the next LLM in the provider order instead.
    if (isHighDemandError(result.status, result.error)) {
      const configuredFallback = await tryConfiguredModelFallback("high-demand", result.status);
      if (configuredFallback) return configuredFallback;
      if (redirectionAttempts < MAX_REDIRECTION_ATTEMPTS) {
        const nextModel = await resolveUnblockedModel(
          provider,
          model,
          credentials?.connectionId || credentials?.apiKey || apiKey,
          chatSettings,
          { force: true, llmOnly: true, startAfter: true, canUseModel: canUseRecoveredModel, alternateKey: credentials?.apiKey }
        );
        if (nextModel !== model) {
          log.warn("CHAT", `High demand on ${provider}/${model}; redirecting to ${provider}/${nextModel}`);
          recordRoutingEvent("model.redirect", "High-demand model redirect", {
            provider,
            from: model,
            to: nextModel,
            status: result.status,
          });
          return handleSingleModelChat(
            body,
            `${provider}/${nextModel}`,
            clientRawRequest,
            request,
            apiKey,
            null,
            redirectionAttempts + 1,
            routingContext
          );
        }
      }
      return result.response;
    }

    // Requirement 3 & 6: Automatic redirection on thinking timeout or manual reroute
    if (result.status === 499) {
      // Dashboard "Stop" button: the client asked to cancel — do not reroute to
      // another model or account. Return the error to the client as-is.
      if (result.stoppedByUser) {
        log.info("CHAT", "Request stopped by user; returning error to client");
        return result.response;
      }
      log.info("CHAT", `Request redirected/aborted. Triggering fallback redirection... (attempt ${redirectionAttempts + 1})`);

      let nextModelStr = null;
      const manualTarget = typeof result.rerouteTo === "string" ? result.rerouteTo.trim() : "";
      if (manualTarget) {
        nextModelStr = manualTarget.includes("/") ? manualTarget : `${provider}/${manualTarget}`;
        if (nextModelStr === `${provider}/${model}`) nextModelStr = null;
        // This HTTP request is being swapped right now, so the retry hint is
        // already fulfilled; do not redirect the following request too.
        if (nextModelStr && result.manualReroute) clearRerouteHint(apiKey);
      }

      if (!nextModelStr) {
        const configuredFallback = await tryConfiguredModelFallback("redirect-abort", 499);
        if (configuredFallback) return configuredFallback;
        // requestMonitor records timeout blocks against the provider API key;
        // persisted manual blocks use the connection id. Check both identities.
        const nextModel = await resolveUnblockedModel(provider, model, credentials?.connectionId || credentials?.apiKey || apiKey, chatSettings, {
          canUseModel: canUseRecoveredModel,
          alternateKey: credentials?.apiKey,
        });
        if (nextModel !== model) nextModelStr = `${provider}/${nextModel}`;
      }

      if (nextModelStr && redirectionAttempts < MAX_REDIRECTION_ATTEMPTS) {
        log.info("CHAT", `Rerouting ${provider}/${model} -> ${nextModelStr}`);
        return handleSingleModelChat(body, nextModelStr, clientRawRequest, request, apiKey, null, redirectionAttempts + 1, routingContext);
      }
      return result.response;
    }

    // Antigravity 409/429: refresh live quota to get exact resetAt before locking
    let quotaResetMs = null;
    let resetsAtMs = result.resetsAtMs;
    if (provider === "antigravity" && (result.status === 409 || result.status === 429)) {
      quotaResetMs = await handleAntigravityQuotaError(
        credentials.connectionId, result.status, model,
        refreshedCredentials.accessToken, credentials.providerSpecificData
      );
      if (quotaResetMs) resetsAtMs = quotaResetMs;
    }

    // Exhausted Antigravity model is blocked only in RAM cache until upstream resetAt.
    // Do not persist a modelLock_* for this path.
    const shouldFallback = provider === "antigravity" && quotaResetMs
      ? true
      : (await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model, resetsAtMs, !!routingContext?.comboModels)).shouldFallback;

    if (shouldFallback) {
      log.warn("FALLBACK", `⇄ ACC:${credentials.connectionName} UNAVAILABLE (${result.status}) → NEXT ACCOUNT`);
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = result.status;
      lastHeaders = upstreamResponseHeaders(result.response?.headers);
      continue;
    }

    const configuredFallback = await tryConfiguredModelFallback(`error-${result.status || "unknown"}`, result.status);
    if (configuredFallback) return configuredFallback;
    return result.response;
  }
}

function getConfiguredModelFallback(settings, provider, model) {
  const all = settings?.modelSettings || {};
  const alias = getProviderAlias(provider);
  const raw = all[`${provider}/${model}`]?.fallbackModel
    || (alias ? all[`${alias}/${model}`]?.fallbackModel : null);
  const target = typeof raw === "string" ? raw.trim() : "";
  if (!target) return null;
  if (target === `${provider}/${model}` || (alias && target === `${alias}/${model}`)) return null;
  return target;
}

async function resolveUnblockedModel(provider, requestedModel, keyId, settings, options = {}) {
  const { force = false, llmOnly = true, startAfter = false, canUseModel = null, alternateKey = null } = options;
  const isBlockedForRouting = async (modelId) => {
    if (await isModelBlockedForKey(provider, modelId, keyId)) return true;
    return Boolean(alternateKey && alternateKey !== keyId && await isModelBlockedForKey(provider, modelId, alternateKey));
  };
  const isBlocked = await isBlockedForRouting(requestedModel);
  if (!isBlocked && !force) return requestedModel;

  if (isBlocked) {
    log.warn("CHAT", `Model ${provider}/${requestedModel} is blocked for key ${keyId ? String(keyId).slice(0, 8) : "local"}. Finding next model in order...`);
  }

  const models = getModelsByProviderId(provider) || [];
  const modelIds = models
    .filter(m => !llmOnly || typeof m === "string" || !m.kind || m.kind === "llm")
    .map(m => typeof m === "string" ? m : m.id);
  const customOrder = (settings.providerModelOrders || {})[provider] || [];

  const orderedIds = [...modelIds].sort((a, b) => {
    const idxA = customOrder.indexOf(a);
    const idxB = customOrder.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return 0;
  });
  const candidates = startAfter ? rotateAfter(orderedIds, requestedModel) : orderedIds;

  for (const mId of candidates) {
    if (mId === requestedModel) continue;
    if (canUseModel && !(await canUseModel(provider, mId))) continue;
    if (await isBlockedForRouting(mId)) continue;
    // A different order entry is not a usable fallback when every active
    // connection has it disabled, manually blocked, locked or rate-limited.
    if (!(await hasAvailableProviderConnection(provider, mId))) {
      log.info("CHAT", `Skipping unavailable fallback ${provider}/${mId}`);
      continue;
    }
    log.info("CHAT", `Redirected ${provider}/${requestedModel} -> ${provider}/${mId}`);
    return mId;
  }

  return requestedModel;
}

// Rotate forward from the requested model instead of restarting at the top of
// the provider order: a capacity-constrained model should hand off to the next
// LLM in the preference list.
function rotateAfter(orderedIds, requestedModel) {
  const idx = orderedIds.indexOf(requestedModel);
  if (idx === -1) return orderedIds;
  return [...orderedIds.slice(idx + 1), ...orderedIds.slice(0, idx)];
}

export async function manualBlockRedirectForKey(provider, model, keyId) {
  const models = getModelsByProviderId(provider) || [];
  const modelIds = models
    .filter((entry) => typeof entry === "string" || !entry.kind || entry.kind === "llm")
    .map((entry) => typeof entry === "string" ? entry : entry.id);
  const settings = await getSettings();
  const customOrder = (settings.providerModelOrders || {})[provider] || [];

  const orderedIds = [...modelIds].sort((a, b) => {
    const idxA = customOrder.indexOf(a);
    const idxB = customOrder.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return 0;
  });

  for (const mId of orderedIds) {
    if (mId === model) continue;
    const blocked = await isModelBlockedForKey(provider, mId, null);
    if (!blocked) return mId;
  }

  return null;
}
