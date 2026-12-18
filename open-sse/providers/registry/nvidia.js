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
    { id: "nvidia/nemotron-3.5-super-vl-120b-a12b", name: "Nemotron 3.5 Super VL", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "nvidia/nemotron-3.5-bolt-e4b", name: "Nemotron 3.5 Bolt E4B", contextLength: 65536, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "nvidia/nemotron-3.5-lightning-30b-a3b", name: "Nemotron 3.5 Lightning 30B", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 5, rpd: 20 },
    { id: "nvidia/nemotron-3.5-decision-8b", name: "Nemotron 3.5 Decision 8B", contextLength: 131072, kind: "systemone" },
    { id: "thinkingmachines/inkling-2-small", name: "Inkling 2 Small", contextLength: 1048576, connectTimeoutMs: 300000, noResponseTimeoutMs: 300000, thinkingTimeoutMs: 180000, rpm: 20, rpd: 200 },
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
