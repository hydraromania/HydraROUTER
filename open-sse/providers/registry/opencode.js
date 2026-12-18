export default {
  id: "opencode",
  priority: 40,
  hasFree: true,
  alias: "oc",
  uiAlias: "oc",
  display: {
    name: "OpenCode Free",
    icon: "terminal",
    color: "#E87040",
    textIcon: "OC",
  },
  category: "free",
  noAuth: true,
  rateLimits: { rpm: 10, tpm: 2000000, rpd: 300, rpdResetHour: 0 },
  transport: {
    baseUrl: "https://opencode.ai",
    headers: {
      "x-opencode-client": "desktop",
    },
    forceStream: true,
    noAuth: true,
    reasoningInject: {
      scope: "all",
    },
    quirks: {
      forceAutoToolChoiceModels: ["muse-spark-1.3-contributor-free"],
      reasoningAliasFields: true,
    },
  },
  // Live free catalogue, 2026-12-16. Keep ids in sync with /zen/v1/models;
  // modelsFetcher supplies additions between releases.
  models: [
    { id: "big-pickle", name: "Big Pickle", contextLength: 200000 },
    { id: "mimo-v2.6-flash-free", name: "MiMo V2.6 Flash Free", contextLength: 200000 },
    { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash 1214 Free", contextLength: 200000 },
    { id: "iceman-free", name: "Iceman Free", contextLength: 262144 },
    { id: "nemotron-3.5-super-vl-free", name: "Nemotron 3.5 Super VL Free", contextLength: 1048576 },
    { id: "jev-1.13-free", name: "Jev 1.13 Free", kind: "systemone", contextLength: 64000 },
    { id: "nemotron-3.5-lightning-free", name: "Nemotron 3.5 Lightning Free", contextLength: 262144 },
    { id: "hy4-flash-free", name: "Hy4 Flash Free", contextLength: 1048576 },
    { id: "subq-savant-1.4-free", name: "SubQ Savant 1.4 Free", targetFormat: "openai-responses", contextLength: 4194304 },
    { id: "muse-ember-1.1-free", name: "Muse Ember 1.1 Free", targetFormat: "openai-responses", contextLength: 1048576 },
    { id: "flint-v1.1-free", name: "Flint 1.1 Free", contextLength: 262144 },
  ],
  serviceKinds: ["llm", "systemone"],
  systemoneConfig: {
    baseUrl: "https://opencode.ai/zen/v1/systemone",
    headers: {
      "x-opencode-client": "desktop",
      "User-Agent": "opencode/1.18.31",
    },
  },
  modelsFetcher: { url: "https://opencode.ai/zen/v1/models", type: "opencode-free" },
  passthroughModels: true,
};
