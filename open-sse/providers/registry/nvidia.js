export default {
  id: "nvidia",
  priority: 20,
  alias: "nvidia",
  display: {
    name: "NVIDIA NIM",
    icon: "developer_board",
    color: "#76B900",
    textIcon: "NV",
    website: "https://developer.nvidia.com/nim",
    notice: {
      text: "API key required. NVIDIA currently provides no free endpoints for these models.",
      apiKeyUrl: "https://build.nvidia.com/settings/api-keys",
    },
  },
  category: "apikey",
  rateLimits: { rpdResetHour: 0 },
  authType: "apikey",
  authModes: ["apikey"],
  transport: {
    baseUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    validateUrl: "https://integrate.api.nvidia.com/v1/models",
  },
  models: [
    // NVIDIA free-tier endpoints can queue for minutes before the first token
    // (measured: kimi ~107s, minimax ~119-144s, step ~139s, glm ~283s). The
    // generic 120s no-response / 60s thinking watchdogs killed healthy models,
    // so every chat model here gets an explicit, larger budget.
    { id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "minimaxai/minimax-m3.1-flash", name: "MiniMax M3.1 Flash", contextLength: 262144, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "stepfun-ai/step-5-preview", name: "Step 5 Preview", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    // NVIDIA-published models: the NIM id carries an "nvidia/" publisher prefix, but the
    // registry id must NOT repeat the provider alias — /v1/models strips a leading alias
    // prefix, so a stored "nvidia/x" is published as "nvidia/x" yet routed as model "x",
    // which 404s upstream. Keep the bare id and restore the full NIM id via upstreamModelId.
    { id: "nemotron-3.5-super-vl-120b-a12b", name: "Nemotron 3.5 Super VL", upstreamModelId: "nvidia/nemotron-3.5-super-vl-120b-a12b", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "nemotron-3.5-decision-8b", name: "Nemotron 3.5 Decision 8B", upstreamModelId: "nvidia/nemotron-3.5-decision-8b", contextLength: 131072, kind: "systemone" },
    { id: "nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", upstreamModelId: "nvidia/nemotron-3-ultra-550b-a55b", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "thinkingmachines/inkling-2-small", name: "Inkling 2 Small", contextLength: 1000000, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 20, rpd: 200 },
    { id: "thinkingmachines/inkling-2-mini", name: "Inkling 2 Mini", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 20, rpd: 200 },
    { id: "qwen/qwen4-35b-a3b", name: "Qwen4 35B A3B", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "perplexity-ai/pplx-decider-v1.3", name: "Perplexity Decider v1.3", contextLength: 32768, kind: "systemone" },
    // Upstream id uses dots: integrate.api.nvidia.com answers 404 for the dashed form.
    // forceStream: the non-streaming lane never returns headers for this queued
    // endpoint (proxy fetch connect timeout after ~249s); SSE answers reliably.
    { id: "z-ai/glm-5-3-flash", name: "GLM 5.3 Flash", upstreamModelId: "z-ai/glm-5.3-flash", forceStream: true, contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
  ],
  serviceKinds: ["llm","tts","stt","embedding","systemone"],
  ttsConfig: {
    baseUrl: "https://integrate.api.nvidia.com/v1/audio/speech",
    authType: "apikey",
    authHeader: "bearer",
    format: "nvidia-tts",
  },
  sttConfig: { baseUrl: "https://integrate.api.nvidia.com/v1/audio/transcriptions", authType: "apikey", authHeader: "bearer", format: "nvidia-asr" },
  embeddingConfig: { baseUrl: "https://integrate.api.nvidia.com/v1/embeddings", authType: "apikey", authHeader: "bearer" },
  systemoneConfig: { baseUrl: "https://integrate.api.nvidia.com/v1/systemone", authType: "apikey", authHeader: "bearer" },
};
