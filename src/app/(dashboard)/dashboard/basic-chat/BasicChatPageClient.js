"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { Badge, Button, Card, Input, Select, StatusBadge } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { getModelsByProviderId } from "@/shared/constants/models";
import { isAnthropicCompatibleProvider, isOpenAICompatibleProvider } from "@/shared/constants/providers";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { getJson } from "@/shared/utils/request";
import { consumeSSE, fetchEventStream } from "@/shared/utils/sse";
import { trimMessagesForContext } from "@/shared/utils/chatContext";
import ModelPickerModal from "./ModelPickerModal";

const requestFrame = (callback) => (
  typeof globalThis.requestAnimationFrame === "function"
    ? globalThis.requestAnimationFrame(callback)
    : setTimeout(callback, 16)
);

const cancelFrame = (id) => {
  if (typeof globalThis.cancelAnimationFrame === "function") globalThis.cancelAnimationFrame(id);
  else clearTimeout(id);
};

const STORAGE_KEYS = {
  sessions: "basic-chat.sessions",
  activeSessionId: "basic-chat.activeSessionId",
  activeProviderId: "basic-chat.activeProviderId",
  draft: "basic-chat.draft",
};

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `chat_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function safeParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function textValue(value) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(" ");
  if (typeof value === "object") {
    if (typeof value.message === "string") return value.message;
    if (typeof value.error === "string") return value.error;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function humanize(value = "") {
  return String(value)
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim() || "Unknown";
}

function formatRelativeTime(value) {
  if (!value) return "Now";
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "Now";
  const diffMinutes = Math.max(1, Math.round((Date.now() - time) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  return `${Math.round(diffHours / 24)}d`;
}

function makeSessionTitle(text = "") {
  const normalized = textValue(text).replace(/\s+/g, " ").trim();
  if (!normalized) return "New chat";
  return normalized.length > 52 ? `${normalized.slice(0, 52).trimEnd()}…` : normalized;
}

function buildUserContent(message) {
  const text = textValue(message.content).trim();
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];

  if (attachments.length === 0) return text;

  const content = [];
  if (text) content.push({ type: "text", text });

  for (const attachment of attachments) {
    if (attachment?.dataUrl) {
      content.push({ type: "image_url", image_url: { url: attachment.dataUrl } });
    }
  }

  return content.length > 0 ? content : text;
}

const ChatMessageRow = memo(function ChatMessageRow({
  message,
  assistantName,
  isStreaming,
  liveText,
  isEditing,
  editValue,
  onEditChange,
  onEditSave,
  onEditCancel,
  onCopy,
  onRegenerate,
  onEdit,
  onRetry,
  copied,
}) {
  const isUser = message.role === "user";
  const content = textValue(message.content) || (isStreaming ? liveText : "");
  const isError = message.status === "error";
  const renderedContent = isStreaming ? content : message.content;
  const useMarkdown = !isUser && !isStreaming && renderedContent && !isEditing;

  return (
    <div className={cn("group flex w-full gap-3", isUser ? "justify-end" : "justify-start")}>
      <div className={cn("flex w-full flex-col", isUser ? "items-end" : "items-start")}>
        {!isUser && !isEditing ? (
          <div className="mb-1.5 flex items-center gap-2 ml-1">
            <span className="grid size-5 place-items-center rounded-lg bg-brand-500/10 text-brand-500">
              <span className="material-symbols-outlined text-[14px]">auto_awesome</span>
            </span>
            <span className="text-xs font-semibold text-text-muted">{assistantName}</span>
          </div>
        ) : null}

        <div
          className={cn(
            "relative flex flex-col gap-1",
            isUser ? "max-w-[85%] rounded-2xl rounded-br-md bg-surface-2 border border-border-subtle px-4 py-2.5" : "w-full",
            isError ? "bg-red-500/5 border-red-500/10" : ""
          )}
        >
          {message.attachments?.length ? (
            <div className="mt-2 mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {message.attachments.map((attachment) => (
                <a key={attachment.id} href={attachment.dataUrl} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
                  <Image src={attachment.dataUrl} alt={attachment.name} width={320} height={112} unoptimized className="h-28 w-full object-cover" loading="lazy" />
                </a>
              ))}
            </div>
          ) : null}

          {isEditing ? (
            <div className="mt-1 space-y-2">
              <textarea
                value={editValue}
                onChange={(event) => onEditChange(event.target.value)}
                rows={3}
                className="w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text-main outline-none focus:border-brand-500/50 focus:ring-2 focus:ring-brand-500/20"
              />
              <div className="flex items-center gap-2">
                <Button size="xs" icon="send" onClick={onEditSave}>Save & resend</Button>
                <Button size="xs" variant="ghost" onClick={onEditCancel}>Cancel</Button>
              </div>
            </div>
          ) : isError ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-red-500">
                <span className="material-symbols-outlined text-[16px]">error</span>
                <span className="break-words">{content || "Request failed"}</span>
              </span>
              <Button size="xs" variant="secondary" icon="refresh" onClick={onRetry}>Retry</Button>
            </div>
          ) : (
            <div className={cn(
              "text-[15px] leading-7 break-words",
              isUser ? "whitespace-pre-wrap" : "chat-markdown",
              isStreaming ? "animate-[caret-blink_1s_step-end_infinite]" : ""
            )}>
              {useMarkdown ? (
                <Markdown text={renderedContent} />
              ) : (
                <>
                  {content}
                  {isStreaming && !liveText ? <span className="inline-block">▋</span> : null}
                </>
              )}
            </div>
          )}

          {!isEditing && !isStreaming ? (
            <div className="mt-2 flex items-center justify-end gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
              <button
                type="button"
                onClick={onCopy}
                className="rounded-md p-1.5 text-text-muted transition hover:bg-surface-2 hover:text-text-main"
                title="Copy message"
                aria-label="Copy message"
              >
                <span className="material-symbols-outlined text-[16px]">{copied ? "check" : "content_copy"}</span>
              </button>
              {isUser ? (
                <button
                  type="button"
                  onClick={onEdit}
                  className="rounded-md p-1.5 text-text-muted transition hover:bg-surface-2 hover:text-text-main"
                  title="Edit prompt"
                  aria-label="Edit prompt"
                >
                  <span className="material-symbols-outlined text-[16px]">edit</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="rounded-md p-1.5 text-text-muted transition hover:bg-surface-2 hover:text-text-main"
                  title="Regenerate response"
                  aria-label="Regenerate response"
                >
                  <span className="material-symbols-outlined text-[16px]">refresh</span>
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
});

async function fileToDataUrl(file) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

// Downscale pasted/attached screenshots so long localStorage sessions and
// payloads stay sane (matches Claude-style upload limits).
function downscaleDataUrl(dataUrl, maxEdge) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
      if (scale === 1) return resolve(dataUrl);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function imageFileToAttachment(file) {
  const dataUrl = await downscaleDataUrl(await fileToDataUrl(file), 1568);
  return {
    id: createId(),
    name: file.name || `screenshot_${Date.now()}.png`,
    type: file.type || "image/png",
    size: file.size,
    dataUrl,
  };
}

const Markdown = memo(function Markdown({ text }) {
  const [html, setHtml] = useState("");
  useEffect(() => {
    let cancelled = false;
    Promise.all([import("marked"), import("dompurify")]).then(([marked, dompurify]) => {
      const raw = marked.marked.parse(text || "", { gfm: true, breaks: true });
      const clean = dompurify.default.sanitize(raw);
      if (!cancelled) setHtml(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [text]);
  return (
    <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: html }} />
  );
});

function cloneSession(session) {
  return {
    ...session,
    messages: Array.isArray(session.messages) ? session.messages.map((message) => ({ ...message })) : [],
  };
}

function getProviderLabel(connection) {
  return connection?.name || humanize(connection?.provider || connection?.id || "provider");
}

function normalizeStaticModel(model, connection) {
  if (!model?.id) return null;
  return {
    id: `${connection.provider}/${model.id}`,
    requestModel: `${connection.provider}/${model.id}`,
    name: model.name || model.id,
    providerId: connection.provider,
    providerName: getProviderLabel(connection),
    source: "static",
  };
}

function normalizeLiveModel(model, connection) {
  const rawId = typeof model === "string" ? model : model?.id || model?.name || model?.model || "";
  if (!rawId) return null;

  const displayName = typeof model === "string"
    ? model
    : model?.name || model?.displayName || rawId;

  let requestModel = rawId;
  const isCompatible = isOpenAICompatibleProvider(connection.provider) || isAnthropicCompatibleProvider(connection.provider);
  if (isCompatible && !rawId.includes("/")) {
    requestModel = `${connection.provider}/${rawId}`;
  }

  return {
    id: requestModel,
    requestModel,
    name: displayName,
    providerId: connection.provider,
    providerName: getProviderLabel(connection),
    source: "live",
  };
}

function parseProviderModelsPayload(data) {
  if (Array.isArray(data?.models)) return data.models;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data)) return data;
  return [];
}

function dedupeModels(models) {
  const map = new Map();
  for (const model of models) {
    if (!model?.id) continue;
    if (!map.has(model.id)) map.set(model.id, model);
  }
  return Array.from(map.values());
}

export default function BasicChatPageClient() {
  const [providerGroups, setProviderGroups] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [sessions, setSessions] = useState(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = safeParse(globalThis.localStorage.getItem(STORAGE_KEYS.sessions), []);
      return Array.isArray(saved) ? saved.map((session) => ({
        ...session,
        messages: Array.isArray(session.messages) ? session.messages : [],
      })) : [];
    } catch { return []; }
  });
  const [activeSessionId, setActiveSessionId] = useState(() => {
    if (typeof window === "undefined") return "";
    return globalThis.localStorage.getItem(STORAGE_KEYS.activeSessionId) || "";
  });
  const [activeProviderId, setActiveProviderId] = useState(() => {
    if (typeof window === "undefined") return "";
    return globalThis.localStorage.getItem(STORAGE_KEYS.activeProviderId) || "";
  });
  const [activeModelId, setActiveModelId] = useState("");
  const [draft, setDraft] = useState(() => {
    if (typeof window === "undefined") return "";
    return globalThis.localStorage.getItem(STORAGE_KEYS.draft) || "";
  });
  const [attachments, setAttachments] = useState([]);
  const [isSending, setIsSending] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState("");
  const [streamingText, setStreamingText] = useState("");
  const [isHydrated, setIsHydrated] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [mobilePanel, setMobilePanel] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState("");
  const [editingDraft, setEditingDraft] = useState("");
  const [copiedMessageId, setCopiedMessageId] = useState("");
  const [modelModalOpen, setModelModalOpen] = useState(false);
  const [availability, setAvailability] = useState([]);
  const [pickerProviders, setPickerProviders] = useState({});
  const [pickerLoaded, setPickerLoaded] = useState(false);
  const fileInputRef = useRef(null);
  const abortRef = useRef(null);
  const initializedRef = useRef(false);
  const scrollRef = useRef(null);
  const autoScrollRef = useRef(true);
  const textareaRef = useRef(null);
  const { getCaps } = useModelCaps();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsHydrated(true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      setLoadingData(true);
      setLoadError("");

      try {
        const providersData = await getJson("/api/providers", { cache: "no-store", dedupe: true });
        const connections = Array.isArray(providersData?.connections)
          ? providersData.connections.filter((connection) => connection?.isActive !== false)
          : [];

        if (connections.length === 0) {
          if (!cancelled) {
            setProviderGroups([]);
            setLoadError("No providers connected yet.");
          }
          return;
        }

        const providerMap = new Map();

        for (const connection of connections) {
          const providerId = connection.provider || connection.id;
          const providerName = getProviderLabel(connection);
          const providerType = isOpenAICompatibleProvider(providerId)
            ? "openai-compatible"
            : isAnthropicCompatibleProvider(providerId)
              ? "anthropic-compatible"
              : providerId;

          if (!providerMap.has(providerId)) {
            providerMap.set(providerId, {
              providerId,
              providerName,
              providerType,
              connections: [],
              models: [],
            });
          }

          const group = providerMap.get(providerId);
          group.providerName = group.providerName || providerName;
          group.providerType = group.providerType || providerType;
          group.connections.push(connection);

          const staticModels = getModelsByProviderId(providerId)
            .map((model) => normalizeStaticModel(model, connection))
            .filter(Boolean);
          group.models.push(...staticModels);
        }

        const liveResults = await Promise.all(
          connections.map(async (connection) => {
            try {
              const data = await getJson(`/api/providers/${connection.id}/models`, {
                cache: "no-store",
                timeout: 8000,
                retries: 1,
                dedupe: true,
              });
              const models = parseProviderModelsPayload(data)
                .map((model) => normalizeLiveModel(model, connection))
                .filter(Boolean);
              return { connection, models };
            } catch {
              return { connection, models: [] };
            }
          })
        );

        for (const result of liveResults) {
          const providerId = result.connection.provider || result.connection.id;
          const group = providerMap.get(providerId);
          if (!group) continue;
          group.models.push(...result.models);
        }

        const normalized = Array.from(providerMap.values())
          .map((group) => ({
            ...group,
            models: dedupeModels(group.models).sort((a, b) => a.name.localeCompare(b.name)),
          }))
          .filter((group) => group.models.length > 0)
          .sort((a, b) => a.providerName.localeCompare(b.providerName));

        if (!cancelled) {
          setProviderGroups(normalized);
          if (normalized.length === 0) {
            setLoadError("Providers connected but no models available.");
          }
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(textValue(error?.message) || "Failed to load providers/models.");
          setProviderGroups([]);
        }
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    }

    loadData();
    return () => {
      cancelled = true;
    };
  }, []);

  // Model availability (cooldowns/outages), refreshed each time the picker opens.
  useEffect(() => {
    if (!modelModalOpen) return undefined;
    let cancelled = false;
    getJson("/api/models/availability", { cache: "no-store" })
      .then((data) => {
        if (!cancelled) setAvailability(Array.isArray(data?.models) ? data.models : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [modelModalOpen]);

  const modelIndex = useMemo(() => {
    const map = new Map();
    for (const group of providerGroups) {
      for (const model of group.models) {
        map.set(model.id, {
          ...model,
          providerId: group.providerId,
          providerName: group.providerName,
        });
      }
    }
    return map;
  }, [providerGroups]);

  // Same catalog route the live-request reroute modal uses: active providers
  // and their models — no per-connection (key) catalogs involved.
  useEffect(() => {
    let cancelled = false;
    getJson("/api/monitoring/internal-models", { cache: "no-store" })
      .then((data) => {
        if (!cancelled) setPickerProviders(data?.providers || {});
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPickerLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const pickerGroups = useMemo(() => {
    const fromRoute = Object.values(pickerProviders)
      .filter((provider) => provider?.models?.length > 0)
      .map((provider) => ({
        providerId: provider.id,
        providerName: provider.name || provider.id,
        models: provider.models.map((model) => ({
          id: model.value,
          requestModel: model.value,
          name: model.name,
          providerId: provider.id,
          providerName: provider.name || provider.id,
        })),
      }))
      .sort((a, b) => a.providerName.localeCompare(b.providerName));
    // Route failed or empty — fall back to the connection-derived groups.
    return fromRoute.length > 0 ? fromRoute : providerGroups;
  }, [pickerProviders, providerGroups]);

  const pickerIndex = useMemo(() => {
    const map = new Map();
    for (const group of pickerGroups) {
      for (const model of group.models) map.set(model.id, model);
    }
    return map;
  }, [pickerGroups]);

  const activeProviderGroup = useMemo(() => {
    return providerGroups.find((group) => group.providerId === activeProviderId)
      || pickerGroups.find((group) => group.providerId === activeProviderId)
      || providerGroups[0]
      || pickerGroups[0]
      || null;
  }, [providerGroups, pickerGroups, activeProviderId]);

  const activeModel = useMemo(() => {
    if (activeModelId) {
      const direct = modelIndex.get(activeModelId) || pickerIndex.get(activeModelId);
      if (direct) return direct;
    }
    if (activeSessionId) {
      const session = sessions.find((item) => item.id === activeSessionId);
      if (session?.modelId) {
        const fromSession = modelIndex.get(session.modelId) || pickerIndex.get(session.modelId);
        if (fromSession) return fromSession;
      }
    }
    return activeProviderGroup?.models?.[0] || null;
  }, [activeModelId, modelIndex, pickerIndex, activeProviderGroup, sessions, activeSessionId]);

  const currentSession = useMemo(() => sessions.find((session) => session.id === activeSessionId) || null, [sessions, activeSessionId]);
  const currentMessages = useMemo(() => currentSession?.messages || [], [currentSession]);
  const sessionItems = useMemo(() => {
    const sorted = [...sessions].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    const query = historyQuery.trim().toLowerCase();
    if (!query) return sorted;
    return sorted.filter((session) => {
      const haystack = `${session.title || ""} ${(session.messages || []).map((message) => textValue(message.content)).join(" ")}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [sessions, historyQuery]);
  const canSend = !isSending && !!activeModel && (draft.trim().length > 0 || attachments.length > 0);
  const providerOptions = useMemo(() => {
    const options = providerGroups.map((group) => ({ value: group.providerId, label: group.providerName }));
    for (const group of pickerGroups) {
      if (!options.some((option) => option.value === group.providerId)) {
        options.push({ value: group.providerId, label: group.providerName });
      }
    }
    return options;
  }, [providerGroups, pickerGroups]);
  const modelOptions = useMemo(
    () => (activeProviderGroup?.models || []).map((model) => ({ value: model.id, label: model.name })),
    [activeProviderGroup]
  );
  const activeCaps = activeModel ? getCaps(activeModel.requestModel || activeModel.id) : null;
  const estimatedTokens = useMemo(() => {
    const chars = draft.length + currentMessages.reduce((total, message) => total + textValue(message.content).length, 0);
    return Math.max(1, Math.ceil(chars / 4));
  }, [draft, currentMessages]);
  const contextWindow = Number(activeCaps?.contextWindow) || 0;
  const contextPercent = contextWindow ? Math.min(100, Math.round((estimatedTokens / contextWindow) * 100)) : 0;

  useEffect(() => {
    if (!isHydrated) return;
    try {
      globalThis.localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(sessions));
      globalThis.localStorage.setItem(STORAGE_KEYS.activeSessionId, activeSessionId);
      globalThis.localStorage.setItem(STORAGE_KEYS.activeProviderId, activeProviderId);
      globalThis.localStorage.setItem(STORAGE_KEYS.draft, draft);
    } catch {
      // Ignore storage errors.
    }
  }, [isHydrated, sessions, activeSessionId, activeProviderId, draft]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      autoScrollRef.current = distance < 96;
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (!autoScrollRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [streamingText, currentMessages.length]);

  useEffect(() => {
    autoScrollRef.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeSessionId]);

  useEffect(() => {
    if (!isHydrated || loadingData || !pickerLoaded || initializedRef.current) return;
    if (providerGroups.length === 0 && pickerGroups.length === 0) return;

    const savedProvider = providerGroups.find((group) => group.providerId === activeProviderId)
      || pickerGroups.find((group) => group.providerId === activeProviderId)
      || providerGroups[0]
      || pickerGroups[0];
    const savedModel = (activeModelId && (modelIndex.get(activeModelId) || pickerIndex.get(activeModelId)))
      || savedProvider.models[0];

    if (sessions.length > 0) {
      const session = sessions.find((item) => item.id === activeSessionId) || sessions[0];
      const sessionModel = (session?.modelId && (modelIndex.get(session.modelId) || pickerIndex.get(session.modelId)))
        || savedModel;
      initializedRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveSessionId(session.id);
      setActiveProviderId(sessionModel?.providerId || savedProvider.providerId);
      setActiveModelId(sessionModel?.id || savedModel.id);
      return;
    }

    const session = {
      id: createId(),
      title: "New chat",
      providerId: savedProvider.providerId,
      providerName: savedProvider.providerName,
      modelId: savedModel.id,
      modelName: savedModel.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };

    initializedRef.current = true;
    setSessions([session]);
    setActiveSessionId(session.id);
    setActiveProviderId(savedProvider.providerId);
    setActiveModelId(savedModel.id);
  }, [isHydrated, loadingData, pickerLoaded, providerGroups, pickerGroups, modelIndex, pickerIndex, sessions, activeSessionId, activeProviderId, activeModelId]);

  const updateSession = (sessionId, updater) => {
    setSessions((prev) => prev.map((session) => (session.id === sessionId ? updater(cloneSession(session)) : session)));
  };

  const ensureSessionForModel = (model) => {
    if (!model) return null;
    return {
      id: createId(),
      title: "New chat",
      providerId: model.providerId,
      providerName: model.providerName,
      modelId: model.id,
      modelName: model.name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [],
    };
  };

  const handleNewChat = () => {
    if (!activeModel) return;
    const session = ensureSessionForModel(activeModel);
    if (!session) return;
    setSessions((prev) => [session, ...prev]);
    setActiveSessionId(session.id);
    setActiveProviderId(session.providerId);
    setActiveModelId(session.modelId);
    setDraft("");
    setAttachments([]);
    setStreamingMessageId("");
    setStreamingText("");
  };

  const handleSelectSession = (sessionId) => {
    const session = sessions.find((item) => item.id === sessionId);
    if (!session) return;
    setActiveSessionId(sessionId);
    setActiveProviderId(session.providerId || activeProviderId);
    setActiveModelId(session.modelId || activeModelId);
    setMobilePanel(null);
  };

  const handleDeleteCurrentChat = () => {
    if (!activeSessionId) return;
    const nextSessions = sessions.filter((session) => session.id !== activeSessionId);
    const fallback = nextSessions[0] || null;
    setSessions(nextSessions);
    if (fallback) {
      setActiveSessionId(fallback.id);
      setActiveProviderId(fallback.providerId);
      setActiveModelId(fallback.modelId);
    } else {
      setActiveSessionId("");
      setActiveProviderId("");
      setActiveModelId("");
    }
  };

  const handleSelectProvider = (providerId) => {
    const group = providerGroups.find((item) => item.providerId === providerId)
      || pickerGroups.find((item) => item.providerId === providerId);
    if (!group || group.models.length === 0) return;
    const nextModel = group.models[0];

    const current = sessions.find((session) => session.id === activeSessionId);
    if (current && current.messages.length > 0) {
      const session = ensureSessionForModel(nextModel);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    } else if (current) {
      setSessions((prev) => prev.map((item) => (item.id === current.id ? {
        ...item,
        providerId: group.providerId,
        providerName: group.providerName,
        modelId: nextModel.id,
        modelName: nextModel.name,
      } : item)));
      setActiveSessionId(current.id);
    }

    setActiveProviderId(group.providerId);
    setActiveModelId(nextModel.id);
  };

  const handleSelectModel = (modelId) => {
    const model = modelIndex.get(modelId) || pickerIndex.get(modelId);
    if (!model) return;

    const current = sessions.find((session) => session.id === activeSessionId);
    if (current && current.messages.length > 0) {
      const session = ensureSessionForModel(model);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    } else if (current) {
      setSessions((prev) => prev.map((item) => (item.id === current.id ? {
        ...item,
        providerId: model.providerId,
        providerName: model.providerName,
        modelId: model.id,
        modelName: model.name,
      } : item)));
      setActiveSessionId(current.id);
    } else {
      const session = ensureSessionForModel(model);
      if (!session) return;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
    }

    setActiveProviderId(model.providerId);
    setActiveModelId(model.id);
  };

  const handleAttachFiles = async (event) => {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) {
      event.target.value = "";
      return;
    }
    const converted = await Promise.all(images.map(imageFileToAttachment));
    setAttachments((prev) => [...prev, ...converted]);
    event.target.value = "";
  };

  const removeAttachment = (attachmentId) => {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== attachmentId));
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const finalizeSessionTitle = (sessionId, titleSeed) => {
    const title = makeSessionTitle(titleSeed);
    updateSession(sessionId, (session) => ({
      ...session,
      title: session.title === "New chat" ? title : session.title,
      updatedAt: new Date().toISOString(),
    }));
  };

  const runCompletion = async ({ sessionId, model, history, assistantMessageId, titleSeed }) => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setIsSending(true);
    setStreamingMessageId(assistantMessageId);
    setStreamingText("");

    const requestMessages = (history || []).map((message) => ({
      role: message.role,
      content: message.role === "user" ? buildUserContent(message) : message.content,
    }));

    // Keep the prompt inside the model's actual window so long chats don't
    // fail with a 400. Fall back to a conservative 24k when caps are unknown.
    const caps = getCaps(model.requestModel || model.id) || {};
    const maxTokens = Math.max(2048, Number(caps.contextWindow) || 24000);
    const maxOutput = Number(caps.maxOutput) || 4096;
    const reserveTokens = Math.min(
      Math.max(1024, Math.min(maxOutput, 8192)),
      Math.floor(maxTokens / 4),
    );
    const context = trimMessagesForContext(requestMessages, {
      maxTokens,
      reserveTokens,
      minRecentMessages: 4,
      notice: true,
    });

    // Batch stream updates to one paint per frame instead of one per token.
    let frame = 0;
    let pendingText = "";
    const flush = () => {
      frame = 0;
      setStreamingText(pendingText);
    };
    const schedule = (text) => {
      pendingText = text;
      if (!frame) frame = requestFrame(flush);
    };

    try {
      const response = await fetchEventStream("/api/dashboard/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: model.requestModel || model.id,
          messages: context.messages,
          stream: true,
        }),
        signal: controller.signal,
        connectTimeout: 30000,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(textValue(errorData.error || errorData.message || `Request failed (${response.status})`));
      }

      // Providers that ignore stream:true answer with plain JSON. Show that
      // instead of silently ending with an empty bubble.
      const contentType = response.headers?.get?.("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await response.json().catch(() => ({}));
        const fallbackText = textValue(
          data?.choices?.[0]?.message?.content
          || data?.output_text
          || data?.content?.[0]?.text
          || data?.error?.message
          || data?.error
          || "",
        );
        updateSession(sessionId, (currentSession) => ({
          ...currentSession,
          messages: currentSession.messages.map((message) => (
            message.id === assistantMessageId
              ? { ...message, content: fallbackText || "No response content.", status: "done" }
              : message
          )),
          updatedAt: new Date().toISOString(),
        }));
        if (titleSeed) finalizeSessionTitle(sessionId, titleSeed);
        return;
      }

      const result = await consumeSSE(response, {
        signal: controller.signal,
        onText: schedule,
      });

      const finalText = result.text || pendingText;
      if (frame) {
        cancelFrame(frame);
        frame = 0;
      }

      updateSession(sessionId, (currentSession) => ({
        ...currentSession,
        messages: currentSession.messages.map((message) => (
          message.id === assistantMessageId
            ? { ...message, content: finalText, status: "done" }
            : message
        )),
        updatedAt: new Date().toISOString(),
      }));
      if (titleSeed) finalizeSessionTitle(sessionId, titleSeed);
    } catch (error) {
      if (frame) {
        cancelFrame(frame);
        frame = 0;
      }

      if (error?.name === "AbortError") {
        // Keep whatever streamed so far instead of dropping it on Stop.
        const partial = pendingText;
        updateSession(sessionId, (currentSession) => ({
          ...currentSession,
          messages: currentSession.messages.map((message) => (
            message.id === assistantMessageId
              ? { ...message, content: partial || message.content, status: partial ? "done" : "stopped" }
              : message
          )),
          updatedAt: new Date().toISOString(),
        }));
      } else {
        const errorText = textValue(error?.message || error);
        updateSession(sessionId, (currentSession) => ({
          ...currentSession,
          messages: currentSession.messages.map((message) => (
            message.id === assistantMessageId
              ? { ...message, content: message.content || `Error: ${errorText}`, status: "error" }
              : message
          )),
          updatedAt: new Date().toISOString(),
        }));
        setLoadError(errorText || "Failed to send message.");
      }
    } finally {
      if (frame) {
        cancelFrame(frame);
        frame = 0;
      }
      setIsSending(false);
      setStreamingMessageId("");
      setStreamingText("");
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const sendMessage = async () => {
    const model = activeModel || activeProviderGroup?.models?.[0] || null;
    if (!model) return;

    const userText = draft.trim();
    if (!userText && attachments.length === 0) return;

    let sessionId = activeSessionId;
    let session = sessions.find((item) => item.id === sessionId);
    if (!session) {
      session = ensureSessionForModel(model);
      if (!session) return;
      sessionId = session.id;
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(sessionId);
    }

    const userMessage = {
      id: createId(),
      role: "user",
      content: userText,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        type: attachment.type,
        dataUrl: attachment.dataUrl,
      })),
      createdAt: new Date().toISOString(),
    };

    const assistantMessageId = createId();
    const assistantMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      status: "streaming",
    };

    const nextMessages = [...(session.messages || []), userMessage, assistantMessage];
    setSessions((prev) => prev.map((item) => (item.id === sessionId ? {
      ...item,
      providerId: model.providerId,
      providerName: model.providerName,
      modelId: model.id,
      modelName: model.name,
      messages: nextMessages,
      updatedAt: new Date().toISOString(),
      title: item.title === "New chat" ? makeSessionTitle(userText) : item.title,
    } : item)));
    setDraft("");
    setAttachments([]);
    setLoadError("");

    await runCompletion({
      sessionId,
      model,
      history: nextMessages.slice(0, -1),
      assistantMessageId,
      titleSeed: userText,
    });
  };

  const copyMessage = async (message) => {
    const text = textValue(message.content);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // fallback intentionally omitted; browsers block clipboard outside user gesture
    }
    setCopiedMessageId(message.id);
    setTimeout(() => setCopiedMessageId(""), 1500);
  };

  const regenerateFrom = async (session, userIndex, newContent) => {
    const model = modelIndex.get(session.modelId) || pickerIndex.get(session.modelId) || activeModel;
    if (!model) return;
    const messages = session.messages || [];
    const userMessage = newContent === undefined ? { ...messages[userIndex] } : { ...messages[userIndex], content: newContent };
    const history = [...messages.slice(0, userIndex), userMessage];
    const assistantMessageId = createId();
    const assistantMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      status: "streaming",
    };
    setSessions((prev) =>
      prev.map((item) =>
        item.id === session.id ? { ...item, messages: [...history, assistantMessage], updatedAt: new Date().toISOString() } : item
      )
    );
    setLoadError("");
    await runCompletion({
      sessionId: session.id,
      model,
      history,
      assistantMessageId,
      titleSeed: textValue(userMessage.content),
    });
  };

  const startEdit = (messageId) => {
    const message = currentMessages.find((item) => item.id === messageId);
    setEditingMessageId(messageId);
    setEditingDraft(textValue(message?.content));
  };

  const cancelEdit = () => {
    setEditingMessageId("");
    setEditingDraft("");
  };

  const saveEdit = async () => {
    if (!editingMessageId) return;
    const session = currentSession;
    if (!session) return;
    const index = currentMessages.findIndex((message) => message.id === editingMessageId);
    if (index < 0 || currentMessages[index].role !== "user") return;
    await regenerateFrom(session, index, editingDraft.trim());
    setEditingMessageId("");
    setEditingDraft("");
  };

  const regenerateMessage = (messageId) => {
    if (!editingMessageId && isSending) return;
    const session = currentSession;
    if (!session) return;
    const messages = currentMessages;
    const assistantIndex = messages.findIndex((message) => message.id === messageId);
    if (assistantIndex < 0) return;
    let userIndex = -1;
    for (let index = assistantIndex; index >= 0; index -= 1) {
      if (messages[index].role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex < 0) return;
    regenerateFrom(session, userIndex);
  };

  const retryMessage = (messageId) => {
    regenerateMessage(messageId);
  };

  const canRetryLast = currentMessages.some(
    (message) => message.role === "assistant" && message.status === "error",
  );

  const retryLast = () => {
    if (isSending) return;
    const session = sessions.find((item) => item.id === activeSessionId);
    if (!session) return;

    const messages = session.messages || [];
    let assistantIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === "assistant" && messages[index].status === "error") {
        assistantIndex = index;
        break;
      }
    }
    if (assistantIndex === -1) return;

    let userIndex = -1;
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (messages[index].role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex === -1) return;

    const model = modelIndex.get(session.modelId) || pickerIndex.get(session.modelId) || activeModel;
    if (!model) return;

    const assistantMessageId = createId();
    const assistantMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      status: "streaming",
    };

    const history = messages.slice(0, userIndex + 1);
    setSessions((prev) => prev.map((item) => (item.id === session.id ? {
      ...item,
      messages: [...history, assistantMessage],
      updatedAt: new Date().toISOString(),
    } : item)));
    setLoadError("");

    runCompletion({
      sessionId: session.id,
      model,
      history,
      assistantMessageId,
      titleSeed: textValue(history[userIndex]?.content),
    });
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (editingMessageId) {
        saveEdit();
      } else if (canSend) {
        sendMessage();
      }
    }
  };

  // Attach screenshots pasted from anywhere on the chat page (Ctrl+V).
  useEffect(() => {
    const onPaste = (event) => {
      if (editingMessageId) return;
      const items = Array.from(event.clipboardData?.items || []);
      if (!items.some((item) => item.type.startsWith("image/"))) return;
      event.preventDefault();
      const files = items.map((item) => item.getAsFile()).filter(Boolean);
      Promise.all(files.map(imageFileToAttachment)).then((converted) => {
        setAttachments((prev) => [...prev, ...converted]);
      });
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [editingMessageId]);

  const modelLabel = activeModel ? `${activeModel.name}` : "Select model";
  const modelSubLabel = activeModel ? activeModel.requestModel : "Choose from connected providers";

  const examplePrompts = [
    "Explain how quantum computing works in simple terms.",
    "Write a Python script to scrape a website with Puppeteer.",
    "Summarize the key points of a long article into bullet points.",
    "Help me debug this TypeScript error: ...",
    "Plan a 3-day trip to Tokyo with a food focus.",
  ];

  const keyboardHints = [
    { key: "Enter", label: "Send message" },
    { key: "Shift + Enter", label: "New line" },
  ];

  const getSessionBadge = (session) => {
    const errors = (session.messages || []).filter((message) => message.status === "error").length;
    return errors > 0 ? <StatusBadge status="error" size="sm">Errors</StatusBadge> : null;
  };

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-bg text-text-main">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-surface/70 px-3 backdrop-blur-xl sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="sm" icon="menu" onClick={() => setMobilePanel("history")} className="lg:hidden" aria-label="Open history">
            History
          </Button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-text-main">
              {currentSession?.title || "New chat"}
            </h1>
            <p className="flex items-center gap-1.5 truncate text-[11px] text-text-muted">
              {activeModel ? (
                <>
                  <ProviderIcon
                    providerId={activeModel.providerId}
                    size={13}
                    className="shrink-0 rounded-[3px]"
                    fallbackText={activeModel.providerId?.slice(0, 2).toUpperCase()}
                  />
                  <span className="truncate">{activeModel.providerName} · {activeModel.name}</span>
                </>
              ) : "No provider connected"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" icon="add" onClick={handleNewChat} disabled={!activeModel} aria-label="New chat">
            <span className="hidden sm:inline">New chat</span>
          </Button>
          <Button variant="ghost" size="sm" icon="delete" onClick={handleDeleteCurrentChat} disabled={!activeSessionId || sessions.length === 0} aria-label="Clear chat">
            <span className="hidden sm:inline">Clear</span>
          </Button>
          <Button variant="ghost" size="sm" icon="tune" onClick={() => setMobilePanel("settings")} className="lg:hidden" aria-label="Open settings">
            Settings
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden shrink-0 flex-col border-r border-border/70 bg-surface/50 lg:w-[280px] lg:flex">
          <div className="flex flex-col gap-3 p-3">
            <Button size="sm" fullWidth icon="add" onClick={handleNewChat} disabled={!activeModel}>
              New conversation
            </Button>
            <Select
              value={activeProviderId}
              onChange={(event) => handleSelectProvider(event.target.value)}
              options={providerOptions}
              placeholder="Choose provider"
              disabled={loadingData || providerOptions.length === 0}
              selectClassName="py-1.5 px-3 text-xs"
            />
            <Input
              value={historyQuery}
              onChange={(event) => setHistoryQuery(event.target.value)}
              placeholder="Search conversations"
              icon="search"
              inputClassName="py-1.5 px-3 pr-10"
            />
            <div className="space-y-0.5 overflow-y-auto custom-scrollbar">
              <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-subtle">Recent</p>
              {sessionItems.length === 0 ? (
                <p className="px-3 py-2 text-sm text-text-muted">No conversations yet.</p>
              ) : (
                sessionItems.map((session) => {
                  const isActive = session.id === activeSessionId;
                  const latestMessage = [...(session.messages || [])].reverse().find((message) => message.role === "user") || session.messages?.[0];
                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => handleSelectSession(session.id)}
                      className={cn(
                        "w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition",
                        isActive
                          ? "border-brand-500/25 bg-brand-500/10 text-text-main"
                          : "border-transparent text-text-muted hover:bg-surface-2 hover:text-text-main"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{session.title}</p>
                        <p className="truncate text-xs opacity-70">{textValue(latestMessage?.content) || "Empty chat"}</p>
                      </div>
                      <span className="text-[10px] opacity-60 shrink-0">{formatRelativeTime(session.updatedAt)}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-w-0 flex-1 flex-col overflow-hidden">
            <div ref={scrollRef} className="flex-1 overflow-y-auto custom-scrollbar pt-6 px-4">
              {loadError ? (
                <div className="mx-auto max-w-3xl mb-6 px-4 rounded-lg border border-red-500/20 bg-red-500/5 px-4 py-3">
                  <div className="flex items-start gap-3">
                    <span className="material-symbols-outlined text-[20px] text-red-500">error</span>
                    <div className="flex-1 text-sm text-red-500 leading-6">{loadError}</div>
                    {canRetryLast ? (
                      <button
                        type="button"
                        onClick={retryLast}
                        disabled={isSending}
                        className="mt-1 shrink-0 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-600 transition disabled:opacity-50"
                      >
                        Retry last
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {currentMessages.length === 0 ? (
                <div className="flex min-h-[40vh] flex-col items-center justify-center px-6 text-center">
                  <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-brand-500/20 bg-gradient-to-br from-brand-500/15 to-transparent text-brand-500">
                    <span className="material-symbols-outlined text-[26px]">chat</span>
                  </div>
                  <div className="mt-5 space-y-2">
                    <h2 className="text-base font-semibold text-text-main">Start a new conversation</h2>
                    <p className="text-sm text-text-muted leading-6">
                      Ask anything. Paste screenshots with Ctrl+V or attach images.
                    </p>
                  </div>
                  <div className="mt-8 flex flex-col gap-2 items-center">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-text-subtle">Model</p>
                    <div className="grid w-full max-w-md grid-cols-2 gap-2 sm:grid-cols-4">
                      {modelOptions.slice(0, 4).map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => handleSelectModel(option.value)}
                          className={cn(
                            "group flex flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs transition-all duration-150",
                            activeModelId === option.value
                              ? "border-brand-500 bg-brand-500/10 shadow-[0_0_0_1px_var(--color-brand-500)]"
                              : "border-border-subtle bg-surface-2/50 hover:border-brand-500/40 hover:bg-surface-2"
                          )}
                        >
                          <ProviderIcon
                            providerId={activeProviderGroup?.providerId}
                            size={20}
                            className="rounded-[5px]"
                            fallbackText={activeProviderGroup?.providerId?.slice(0, 2).toUpperCase()}
                          />
                          <span className={cn("w-full truncate text-[10px] font-medium", activeModelId === option.value ? "text-primary" : "text-text-main")}>
                            {option.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-8 flex flex-col gap-2 items-center">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-text-subtle">Try one of these</p>
                    <div className="flex gap-2 flex-wrap justify-center">
                      {examplePrompts.map((prompt, index) => (
                        <button
                          key={index}
                          type="button"
                          onClick={() => setDraft(prompt)}
                          className="rounded-xl border border-border-subtle bg-surface-2/50 px-3 py-2 text-xs text-left text-text-muted transition hover:border-brand-500/40 hover:bg-surface-2 hover:text-text-main"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pb-24">
                {currentMessages.map((message) => {
                  const isEditing = editingMessageId === message.id;
                  const isStreaming = message.role === "assistant" && message.id === streamingMessageId && message.status === "streaming";

                  return (
                    <ChatMessageRow
                      key={message.id}
                      message={message}
                      assistantName={activeModel?.name || "Assistant"}
                      isStreaming={isStreaming}
                      liveText={isStreaming ? streamingText : ""}
                      isEditing={isEditing}
                      editValue={editingDraft}
                      onEditChange={setEditingDraft}
                      onEditSave={saveEdit}
                      onEditCancel={cancelEdit}
                      onCopy={() => copyMessage(message)}
                      onRegenerate={() => regenerateMessage(message.id)}
                      onEdit={() => startEdit(message.id)}
                      onRetry={() => retryMessage(message.id)}
                      copied={copiedMessageId === message.id}
                    />
                  );
                })}
              </div>
            </div>

            <div className="sticky bottom-0 z-20 shrink-0 bg-bg border-t border-border/40 px-4 pb-4 backdrop-blur-[10px]">
              {attachments.length > 0 ? (
                <div className="mx-auto mb-2 max-w-3xl flex-wrap gap-1.5 px-2">
                  {attachments.map((attachment) => (
                    <div key={attachment.id} className="relative flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 shadow-sm">
                      {attachment.dataUrl ? (
                        <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded">
                          <Image src={attachment.dataUrl} alt={attachment.name} fill className="object-cover cursor-pointer" sizes="48px" />
                        </div>
                      ) : null}
                      <span className="text-[11px] font-medium text-text-main truncate max-w-[14rem]">{attachment.name}</span>
                      <button type="button" onClick={() => removeAttachment(attachment.id)} className="text-text-muted hover:text-text-main" aria-label="Remove attachment">
                        <span className="material-symbols-outlined text-[16px]">close</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="mx-auto w-full max-w-3xl px-2 pb-1">
                <div className="rounded-2xl border border-border bg-surface/90 px-3 py-2 shadow-sm backdrop-blur transition-all focus-within:border-brand-500/40 focus-within:ring-2 focus-within:ring-brand-500/15">
                  <div className="flex items-end gap-1.5">
                    <textarea
                      ref={textareaRef}
                      value={editingMessageId ? editingDraft : draft}
                      onChange={(event) => (editingMessageId ? setEditingDraft(event.target.value) : setDraft(event.target.value))}
                      onKeyDown={handleKeyDown}
                      placeholder={editingMessageId ? "Edit prompt..." : "Message AI"}
                      rows={1}
                      className="w-full resize-none bg-transparent px-2 text-sm leading-6 text-text-main outline-none placeholder:text-text-muted/50 custom-scrollbar max-h-[30vh] overflow-y-auto"
                    />

                    <div className="mt-1 flex items-end gap-1">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={!activeModel || loadingData || editingMessageId}
                        className="p-1 text-text-muted hover:text-text-main transition rounded hover:bg-surface-2"
                        aria-label="Attach files"
                      >
                        <span className="material-symbols-outlined text-[18px]">attach_file</span>
                      </button>
                      <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleAttachFiles} />
                      <button
                        type="button"
                        onClick={() => setModelModalOpen(true)}
                        disabled={!activeProviderGroup || editingMessageId}
                        title={activeModel?.requestModel || "Select model"}
                        className="flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-2/70 py-1 pl-1.5 pr-2 text-[11px] font-medium text-text-main transition hover:border-brand-500/40 hover:bg-surface-2 disabled:opacity-50"
                      >
                        <ProviderIcon
                          providerId={activeModel?.providerId}
                          size={16}
                          className="rounded-[4px]"
                          fallbackText={activeModel?.providerId?.slice(0, 2).toUpperCase()}
                        />
                        <span className="max-w-[9rem] truncate">{activeModel?.name || "Model"}</span>
                        <span className="material-symbols-outlined text-[14px] text-text-muted">expand_more</span>
                      </button>
                      <div className="flex items-end gap-0.5">
                        {isSending ? (
                          <button type="button" onClick={handleStop} className="p-1 text-text-main bg-border-subtle hover:bg-border transition rounded h-7 w-7 flex items-center justify-center">
                            <span className="material-symbols-outlined text-[14px]">stop</span>
                          </button>
                        ) : null}
                        <button
                          onClick={editingMessageId ? saveEdit : sendMessage}
                          disabled={editingMessageId ? !editingDraft.trim() : !canSend}
                          className="h-7 w-7 rounded-full flex items-center justify-center transition bg-brand-500 text-white shadow-sm shadow-brand-500/30 hover:bg-brand-600 disabled:bg-surface-2 disabled:text-text-muted disabled:shadow-none"
                        >
                          <span className="material-symbols-outlined text-[15px]">{editingMessageId ? "save" : "arrow_upward"}</span>
                        </button>
                      </div>
                      <div className="ml-auto text-[10px] text-text-subtle whitespace-nowrap">
                        {contextWindow ? `${contextPercent}% context` : ""} · {estimatedTokens} est. tokens
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <p className="mx-auto mt-1 max-w-3xl px-4 pb-2 text-center text-[10px] text-text-subtle">
                Model catalog comes from active providers — same list as live-request reroute.
              </p>
            </div>
          </div>
        </main>
      </div>


      {mobilePanel === "history" ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setMobilePanel(null)} aria-label="Close history" />
          <aside className="absolute inset-y-0 left-0 flex w-[min(88vw,360px)] flex-col border-r border-border bg-bg shadow-2xl">
          <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3">
            <h1 className="text-sm font-semibold tracking-tight text-text-main">History</h1>
            <Button variant="ghost" size="sm" icon="close" onClick={() => setMobilePanel(null)} aria-label="Close" />
          </header>
          <div className="flex-1 overflow-y-auto p-3">
            <Input value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder="Search conversations" icon="search" />
            <div className="space-y-1 mt-3">
              <p className="px-3 pt-1 pb-2 text-[10px] uppercase tracking-wider text-text-subtle">Recent conversations</p>
              {sessionItems.length === 0 ? (
                <div className="px-3 py-2 rounded-lg border border-dashed border-border-subtle text-sm text-text-muted">No conversations yet.</div>
              ) : (
                sessionItems.map((session) => {
                  const isActive = session.id === activeSessionId;
                  const latestMessage = [...(session.messages || [])].reverse().find((message) => message.role === "user") || session.messages?.[0];
                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => handleSelectSession(session.id)}
                      className={cn(
                        "w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition",
                        isActive
                          ? "border-brand-500/50 bg-brand-500/10"
                          : "border-border bg-surface hover:bg-surface-2"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text-main">{session.title}</p>
                        <p className="truncate text-xs text-text-muted">{textValue(latestMessage?.content) || "Empty chat"}</p>
                      </div>
                      <span className="text-[10px] text-text-subtle shrink-0">{formatRelativeTime(session.updatedAt)}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
          </aside>
        </div>
      ) : null}

      {mobilePanel === "settings" ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setMobilePanel(null)} aria-label="Close settings" />
          <aside className="absolute inset-y-0 right-0 flex w-[min(88vw,360px)] flex-col border-l border-border bg-bg shadow-2xl">
          <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3">
            <h1 className="text-sm font-semibold tracking-tight text-text-main">Settings</h1>
            <Button variant="ghost" size="sm" icon="close" onClick={() => setMobilePanel(null)} aria-label="Close" />
          </header>
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-text-main">Provider</p>
              <Select value={activeProviderId} onChange={(event) => handleSelectProvider(event.target.value)} options={providerOptions} className="w-full" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-text-main">Model</p>
              <button
                type="button"
                onClick={() => setModelModalOpen(true)}
                className="flex w-full items-center justify-between gap-2 rounded-[10px] bg-surface-2 px-3 py-2 text-sm text-text-main transition hover:ring-2 hover:ring-brand-500/30"
              >
                <span className="truncate">{activeModel?.name || "Select model"}</span>
                <span className="material-symbols-outlined text-[18px] text-text-muted">expand_more</span>
              </button>
            </div>
            <Card padding="sm" className="border border-border bg-surface-2">
              <div className="space-y-3">
                <p className="text-[10px] uppercase tracking-wider text-text-subtle">Parameters</p>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-main">Context window</span>
                  <Badge variant="default" size="sm">{contextWindow ? `${contextWindow.toLocaleString()} tokens` : "unknown"}</Badge>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-main">Max output</span>
                  <Badge variant="default" size="sm">{Number(activeCaps?.maxOutput) || 0}</Badge>
                </div>
              </div>
            </Card>
            <Button size="sm" fullWidth variant="outline" onClick={() => setMobilePanel(null)}>Done</Button>
          </div>
          </aside>
        </div>
      ) : null}

      <ModelPickerModal
        isOpen={modelModalOpen}
        onClose={() => setModelModalOpen(false)}
        groups={pickerGroups}
        availability={availability}
        currentModelId={activeModel?.id || ""}
        onSelect={(modelId) => {
          handleSelectModel(modelId);
          setModelModalOpen(false);
        }}
      />
    </div>
  );
}
