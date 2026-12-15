"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Badge, StatusBadge, Button, AddCustomEmbeddingModal, NoAuthProxyCard, ProviderInfoCard } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { MEDIA_PROVIDER_KINDS, AI_PROVIDERS, OAUTH_PROVIDERS, isCustomEmbeddingProvider, getProviderAlias, resolveProviderId } from "@/shared/constants/providers";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import ConnectionsCard from "@/app/(dashboard)/dashboard/providers/components/ConnectionsCard";
import { WEB_LOGIN_PROVIDERS } from "@/app/(dashboard)/dashboard/providers/components/WebLoginButton";
import ModelsCard from "@/app/(dashboard)/dashboard/providers/components/ModelsCard";
import { KIND_EXAMPLE_CONFIG } from "./components/exampleShared";
import { EmbeddingExampleCard } from "./components/EmbeddingExampleCard";
import { TtsExampleCard } from "./components/TtsExampleCard";
import { GenericExampleCard } from "./components/GenericExampleCard";
import { SttExampleCard } from "./components/SttExampleCard";

function getProviderHealth(connections, noAuth) {
  if (noAuth) return { status: "ready", label: "Ready" };
  if (!connections.length) return { status: "needs setup", label: "Needs setup" };
  const active = connections.filter((connection) => connection.isActive !== false);
  if (!active.length) return { status: "disabled", label: "Disabled" };
  const healthy = active.filter((connection) => ["active", "success"].includes(connection.testStatus));
  const failed = active.filter((connection) => ["error", "expired", "failed"].includes(connection.testStatus));
  if (healthy.length && failed.length) return { status: "degraded", label: "Degraded" };
  if (failed.length) return { status: "error", label: "Error" };
  if (healthy.length) return { status: "ready", label: "Ready" };
  return { status: "needs setup", label: "Needs setup" };
}

function FlowStep({ number, title, icon, description, actions, children }) {
  return (
    <li className="relative pl-10 sm:pl-12">
      <span className="absolute left-0 top-3 z-10 flex size-7 items-center justify-center rounded-full bg-brand-500 text-xs font-bold text-white shadow-sm">
        {number}
      </span>
      <Card padding="sm" className="scroll-mt-28">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-brand-500/10 text-brand-500">
              <span className="material-symbols-outlined text-[18px]">{icon}</span>
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold tracking-tight text-text-main">{title}</h2>
              {description ? <p className="mt-0.5 text-xs text-text-muted">{description}</p> : null}
            </div>
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children}
      </Card>
    </li>
  );
}

function Metric({ icon, value, label }) {
  return (
    <div className="flex items-center gap-2 rounded-[10px] border border-border-subtle bg-surface-2 px-3 py-2">
      <span className="material-symbols-outlined text-[16px] text-text-muted">{icon}</span>
      <div>
        <p className="text-sm font-bold leading-none text-text-main">{value}</p>
        <p className="mt-1 text-[10px] text-text-muted">{label}</p>
      </div>
    </div>
  );
}

export default function MediaProviderDetailPage() {
  const { kind, id } = useParams();
  const router = useRouter();
  const kindConfig = MEDIA_PROVIDER_KINDS.find((k) => k.id === kind);
  const isCustom = isCustomEmbeddingProvider(id) && kind === "embedding";
  const providerId = isCustom ? id : resolveProviderId(id);
  const [customNode, setCustomNode] = useState(null);
  const [customLoading, setCustomLoading] = useState(isCustom);
  const [showEditModal, setShowEditModal] = useState(false);
  const [connections, setConnections] = useState([]);
  const [customModels, setCustomModels] = useState([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [headerError, setHeaderError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const requests = [
        fetch("/api/providers", { cache: "no-store" }).then((response) => response.ok ? response.json() : {}).catch(() => ({})),
        fetch("/api/models/custom", { cache: "no-store" }).then((response) => response.ok ? response.json() : {}).catch(() => ({})),
      ];
      if (isCustom) {
        requests.push(fetch("/api/provider-nodes", { cache: "no-store" }).then((response) => response.ok ? response.json() : { nodes: [] }).catch(() => ({ nodes: [] })));
      }
      const [providerData, modelData, nodeData] = await Promise.all(requests);
      if (cancelled) return;
      setConnections((providerData.connections || []).filter((connection) => connection.provider === providerId));
      setCustomModels(modelData.models || []);
      if (isCustom) {
        setCustomNode((nodeData.nodes || []).find((node) => node.id === id) || null);
        setCustomLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [id, isCustom, providerId]);

  const provider = isCustom
    ? (customNode ? { id, name: customNode.name || "Custom Embedding", color: "#6366F1", textIcon: "CE" } : null)
    : AI_PROVIDERS[providerId];

  if (!kindConfig) return notFound();
  if (!isCustom && !provider) return notFound();
  if (isCustom && !customLoading && !customNode) return notFound();
  if (isCustom && customLoading) {
    return <div className="py-12 text-center text-sm text-text-muted">Loading provider…</div>;
  }

  const kinds = isCustom ? ["embedding"] : (provider.serviceKinds ?? ["llm"]);
  if (!isCustom && !kinds.includes(kind)) return notFound();

  const providerConnections = connections;
  const activeConnections = providerConnections.filter((connection) => connection.isActive !== false);
  const health = getProviderHealth(providerConnections, provider.noAuth);
  const providerAlias = isCustom ? customNode?.prefix : getProviderAlias(providerId);
  const builtInModels = isCustom ? [] : getModelsByProviderId(providerId).filter((model) => {
    if (model.kinds) return model.kinds.includes(kind);
    return getModelKind(model, "llm") === kind;
  });
  const providerCustomModels = customModels.filter((model) => model.providerAlias === providerAlias && getModelKind(model, "llm") === kind);
  const modelCount = builtInModels.length + providerCustomModels.length;
  const hasHealthyConnection = provider.noAuth || activeConnections.some((connection) => ["active", "success"].includes(connection.testStatus));
  const healthyModelCount = hasHealthyConnection ? modelCount : 0;
  const hasConfig = !isCustom && Boolean(
    provider.searchConfig || provider.fetchConfig || provider.ttsConfig || provider.sttConfig || provider.embeddingConfig || provider.systemoneConfig || provider.searchViaChat
  );
  const hasModels = kind !== "webFetch" && (kind !== "webSearch" || provider.searchViaChat?.models?.length > 0);

  const handleDeleteCustom = async () => {
    setHeaderError("");
    try {
      const response = await fetch(`/api/provider-nodes/${id}`, { method: "DELETE" });
      if (response.ok) router.push(`/dashboard/media-providers/${kind}`);
      else setHeaderError("Unable to delete provider. Try again.");
    } catch (error) {
      console.log("Error deleting custom embedding node:", error);
      setHeaderError("Unable to delete provider. Try again.");
    }
  };

  const handleTestConnection = async () => {
    if (!providerConnections.length) {
      setTestResult({ error: "Add a connection before testing this provider." });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const response = await fetch("/api/providers/test-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "provider", providerId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setTestResult({ error: data.error || "Test request failed" });
        return;
      }
      setTestResult(data);
      const providerData = await fetch("/api/providers", { cache: "no-store" }).then((result) => result.json()).catch(() => ({}));
      setConnections((providerData.connections || []).filter((connection) => connection.provider === providerId));
    } catch (error) {
      console.log("Error testing provider connection:", error);
      setTestResult({ error: "Test request failed" });
    } finally {
      setTesting(false);
    }
  };

  const examples = (
    <>
      {kind === "embedding" && <EmbeddingExampleCard providerId={providerId} customAlias={customNode?.prefix} />}
      {kind === "tts" && <TtsExampleCard providerId={providerId} />}
      {kind === "stt" && !isCustom && <SttExampleCard providerId={providerId} />}
      {!isCustom && KIND_EXAMPLE_CONFIG[kind] && <GenericExampleCard providerId={providerId} kind={kind} />}
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="sticky top-3 z-30 rounded-2xl border border-border bg-surface/95 p-4 shadow-elevated backdrop-blur">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Link href={`/dashboard/media-providers/${kind}`} className="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main" aria-label={`Back to ${kindConfig.label}`}>
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            </Link>
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: `${provider.color}15` }}>
              <ProviderIcon
                src={`/providers/${provider.id}.png`}
                alt={provider.name}
                size={40}
                className="max-h-10 max-w-10 rounded-lg object-contain"
                fallbackText={provider.textIcon || provider.id.slice(0, 2).toUpperCase()}
                fallbackColor={provider.color}
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-bold tracking-tight text-text-main">{provider.name}</h1>
                <StatusBadge status={health.status} label={health.label} />
                <Button size="xs" icon="network_check" onClick={handleTestConnection} loading={testing} disabled={!providerConnections.length}>
                  Test connection
                </Button>
                {isCustom ? <Badge variant="default" size="sm">Custom · {customNode?.prefix}</Badge> : null}
              </div>
              <p className="mt-0.5 text-xs text-text-muted">{kindConfig.label} provider</p>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between xl:justify-end">
            <div className="flex flex-wrap gap-2">
              <Metric icon="link" value={activeConnections.length} label="Active connections" />
              <Metric icon="deployed_code" value={healthyModelCount} label="Healthy models" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isCustom ? (
                <>
                  <Button size="sm" variant="secondary" icon="edit" onClick={() => setShowEditModal(true)}>Edit</Button>
                  <details className="relative">
                    <summary className="flex size-7 cursor-pointer list-none items-center justify-center rounded-[8px] border border-border text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main" aria-label="More provider actions">
                      <span className="material-symbols-outlined text-[18px]">more_vert</span>
                    </summary>
                    <div className="absolute right-0 top-9 z-40 min-w-40 rounded-[10px] border border-border bg-surface p-1 shadow-elevated">
                      <button onClick={handleDeleteCustom} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-500 transition-colors hover:bg-red-500/10">
                        <span className="material-symbols-outlined text-[16px]">delete</span>
                        Delete provider
                      </button>
                    </div>
                  </details>
                </>
              ) : null}
            </div>
          </div>
        </div>
        {headerError ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            <span className="material-symbols-outlined text-[16px]">error</span>
            {headerError}
          </div>
        ) : null}
      </div>

      {!isCustom && provider.kindNotice?.[kind] ? (
        <div className="flex items-start gap-3 rounded-[14px] border border-yellow-500/30 bg-yellow-500/10 px-4 py-3 text-yellow-700 dark:text-yellow-400">
          <span className="material-symbols-outlined mt-0.5 text-[20px]">warning</span>
          <p className="text-sm">{provider.kindNotice[kind]}</p>
        </div>
      ) : null}

      {!isCustom && provider.notice?.text && !provider.deprecated ? (
        <div className="flex flex-col gap-2 rounded-[14px] border border-blue-500/30 bg-blue-500/10 px-4 py-3 sm:flex-row sm:items-center">
          <span className="material-symbols-outlined shrink-0 text-[18px] text-blue-500">info</span>
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-blue-600 dark:text-blue-400">{provider.notice.text}</p>
          {provider.notice.apiKeyUrl ? (
            <a href={provider.notice.apiKeyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">
              <span className="material-symbols-outlined text-[14px]">open_in_new</span>
              Get API key
            </a>
          ) : null}
        </div>
      ) : null}

      <ol className="relative flex flex-col gap-5 before:absolute before:bottom-5 before:left-[13px] before:top-5 before:w-px before:bg-border-subtle sm:before:left-[15px]">
        <FlowStep number={1} title="Connection" icon="link" description="Add credentials and choose connection priority.">
          {!isCustom && provider.noAuth ? (
            <NoAuthProxyCard providerId={providerId} />
          ) : kind === "stt" && OAUTH_PROVIDERS[providerId] ? (
            <Card>
              <p className="mb-3 text-sm text-text-muted">This service shares your existing OAuth connections.</p>
              <Link href={`/dashboard/providers/${providerId}`} className="inline-flex items-center gap-1 text-sm text-brand-500 hover:underline">
                Manage OAuth connections
                <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
              </Link>
            </Card>
          ) : (
            <ConnectionsCard
              providerId={providerId}
              isOAuth={false}
              loginProviderId={!isCustom && WEB_LOGIN_PROVIDERS.has(providerId) ? providerId : null}
            />
          )}
        </FlowStep>

        <FlowStep number={2} title="Models" icon="deployed_code" description={hasModels ? "Review available models and model-level health." : "This provider exposes its model directly through configuration."}>
          {hasModels ? (
            <ModelsCard
              providerId={providerId}
              kindFilter={kind}
              providerAliasOverride={isCustom ? customNode?.prefix : undefined}
            />
          ) : (
            <div className="rounded-[10px] border border-dashed border-border bg-surface-2 px-4 py-5 text-sm text-text-muted">
              No separate model list is required for this provider kind.
            </div>
          )}
        </FlowStep>

        <FlowStep number={3} title="Configuration" icon="tune" description="Review provider defaults and routing options.">
          {hasConfig ? (
            <ProviderInfoCard
              config={
                kind === "webFetch" ? provider.fetchConfig
                  : kind === "tts" ? provider.ttsConfig
                  : kind === "stt" ? provider.sttConfig
                  : kind === "embedding" ? provider.embeddingConfig
                  : kind === "systemone" ? provider.systemoneConfig
                  : provider.searchConfig || { mode: "chat-completions", defaultModel: provider.searchViaChat?.defaultModel, pricingUrl: provider.searchViaChat?.pricingUrl, freeTier: provider.searchViaChat?.freeTier }
              }
              provider={provider}
              title={`${kindConfig.label} configuration`}
            />
          ) : (
            <div className="rounded-[10px] border border-dashed border-border bg-surface-2 px-4 py-5 text-sm text-text-muted">
              This provider uses connection and model settings only.
            </div>
          )}
        </FlowStep>

        <FlowStep
          number={4}
          title="Test"
          icon="science"
          description="Verify every active connection against the upstream provider."
          actions={<Button size="sm" icon="play_arrow" onClick={handleTestConnection} loading={testing} disabled={!providerConnections.length}>Run test</Button>}
        >
          {testResult ? (
            <div className="rounded-[10px] border border-border-subtle bg-surface-2 p-4">
              {testResult.error ? (
                <div className="flex items-center gap-2 text-sm text-red-500">
                  <span className="material-symbols-outlined text-[18px]">error</span>
                  {testResult.error}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={testResult.summary?.failed ? "degraded" : "ready"} label={testResult.summary?.failed ? `${testResult.summary.failed} failed` : "All connections passed"} />
                    <span className="text-xs text-text-muted">{testResult.summary?.passed || 0} passed · {testResult.summary?.total || 0} tested</span>
                  </div>
                  {testResult.results?.filter((result) => !result.valid).map((result) => (
                    <div key={result.connectionId} className="flex items-start gap-2 border-t border-border-subtle pt-3 text-xs text-red-500">
                      <span className="material-symbols-outlined mt-0.5 text-[16px]">cancel</span>
                      <div>
                        <p className="font-medium">{result.connectionName || result.connectionId}</p>
                        <p className="break-words text-red-500/80">{result.error || "Connection test failed"}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[10px] border border-dashed border-border bg-surface-2 px-4 py-5 text-sm text-text-muted">
              Run a connection test to see the latest health report.
            </div>
          )}
        </FlowStep>

        <FlowStep number={5} title="API examples" icon="code" description="Use a ready-to-run request to verify your integration.">
          <details className="group rounded-[10px] border border-border-subtle bg-surface-2">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-text-main">
              <span className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-brand-500">code</span>
                Show API examples
              </span>
              <span className="material-symbols-outlined text-[18px] text-text-muted transition-transform group-open:rotate-180">expand_more</span>
            </summary>
            <div className="border-t border-border-subtle p-4">{examples}</div>
          </details>
        </FlowStep>
      </ol>

      {isCustom ? (
        <AddCustomEmbeddingModal
          isOpen={showEditModal}
          node={customNode}
          onClose={() => setShowEditModal(false)}
          onSaved={(updated) => {
            setCustomNode(updated);
            setShowEditModal(false);
          }}
        />
      ) : null}
    </div>
  );
}
