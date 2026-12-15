// Hosted/native web-search tools across OpenAI, Claude and Gemini request shapes.
export function isWebSearchTool(tool) {
  const type = typeof tool?.type === "string" ? tool.type.toLowerCase() : "";
  return type === "web_search"
    || type === "web_search_preview"
    || type.startsWith("web_search_")
    || tool?.google_search !== undefined
    || tool?.googleSearch !== undefined;
}
