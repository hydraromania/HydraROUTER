"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, useMemo } from "react";
import { Card, Badge, Button, Toggle, AddCustomEmbeddingModal, PageHeader, PageTabs } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { MEDIA_PROVIDER_KINDS, AI_PROVIDERS, getProvidersByKind } from "@/shared/constants/providers";

const COMBO_KINDS = new Set([]);
const COMBO_BASE_NAMES = { image: "image-combo", tts: "tts-combo" };

function getEffectiveStatus(conn) {
  const isCooldown = Object.entries(conn).some(
    ([k, v]) => k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now()
  );
  return conn.testStatus === "unavailable" && !isCooldown ? "active" : conn.testStatus;
}

function MediaProviderCard({ provider, kind, connections, isCustom, onToggle }) {
  const providerInfo = AI_PROVIDERS[provider.id];
  const isNoAuth = !!providerInfo?.noAuth;

  const providerConns = connections.filter((c) => c.provider === provider.id);
  const connected = providerConns.filter((c) => { const s = getEffectiveStatus(c); return s === "active" || s === "success"; }).length;
  const error = providerConns.filter((c) => { const s = getEffectiveStatus(c); return s === "error" || s === "expired" || s === "unavailable"; }).length;
  const total = providerConns.length;
  const allDisabled = total > 0 && providerConns.every((c) => c.isActive === false);

  const handleToggleClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (onToggle) onToggle(provider.id, allDisabled);
  };

  const renderStatus = () => {
    if (isNoAuth) return <Badge variant="success" size="sm">Ready</Badge>;
    if (allDisabled) return <Badge variant="default" size="sm">Disabled</Badge>;
    if (total === 0) return <span className="text-xs text-text-muted">No connections</span>;
    return (
      <>
        {connected > 0 && <Badge variant="success" size="sm" dot>{connected} Connected</Badge>}
        {error > 0 && <Badge variant="error" size="sm" dot>{error} Error</Badge>}
        {connected === 0 && error === 0 && <Badge variant="default" size="sm">{total} Added</Badge>}
      </>
    );
  };

  return (
    <Link href={`/dashboard/media-providers/${kind}/${provider.id}`} className="group">
      <Card
        padding="xs"
        className={`h-full hover:bg-black/[0.01] dark:hover:bg-white/[0.01] transition-colors cursor-pointer ${allDisabled ? "opacity-50" : ""}`}
      >
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="size-8 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: `${provider.color?.length > 7 ? provider.color : (provider.color ?? "#888") + "15"}` }}
            >
              <ProviderIcon
                src={`/providers/${provider.id}.png`}
                alt={provider.name}
                size={30}
                className="object-contain rounded-lg max-w-[30px] max-h-[30px]"
                fallbackText={provider.textIcon || provider.id.slice(0, 2).toUpperCase()}
                fallbackColor={provider.color}
              />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm">{provider.name}</h3>
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                {isCustom && <Badge variant="default" size="sm">Custom</Badge>}
                {renderStatus()}
              </div>
            </div>
          </div>
          {total > 0 && (
            <div
              className="shrink-0 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
              onClick={handleToggleClick}
            >
              <Toggle
                size="sm"
                checked={!allDisabled}
                onChange={() => {}}
                title={allDisabled ? "Enable provider" : "Disable provider"}
              />
            </div>
          )}
        </div>
      </Card>
    </Link>
  );
}

function ComboList({ combos }) {
  if (combos.length === 0) return null;
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wider">Combos</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {combos.map((c) => (
          <Link key={c.id} href={`/dashboard/media-providers/combo/${c.id}`}>
            <Card padding="xs" hover className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-indigo-400">layers</span>
                <div>
                  <p className="text-sm font-semibold text-text-main">{c.name}</p>

                  <p className="text-xs text-text-muted">{c.models?.length || 0} models</p>
                </div>
              </div>
              <Badge variant="primary" size="sm">Combo</Badge>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function MediaProvidersKindPage() {
  const { kind } = useParams();
  const router = useRouter();
  const kindConfig = MEDIA_PROVIDER_KINDS.find((k) => k.id === kind);

  if (!kindConfig) notFound();

  const [connections, setConnections] = useState([]);
  const [customNodes, setCustomNodes] = useState([]);
  const [combos, setCombos] = useState([]);
  const [showAddCustomEmbedding, setShowAddCustomEmbedding] = useState(false);
  const [filter, setFilter] = useState("all");

  const providers = getProvidersByKind(kind);
  const isEmbedding = kind === "embedding";
  const supportsCombo = COMBO_KINDS.has(kind);

  useEffect(() => {
    fetch("/api/providers")
      .then((res) => res.json())
      .then((data) => setConnections(data.connections || []))
      .catch(() => {});

    if (isEmbedding) {
      fetch("/api/providers/custom-nodes")
        .then((res) => res.json())
        .then((data) => setCustomNodes(data.customNodes || []))
        .catch(() => {});
    }

    if (supportsCombo) {
      fetch(`/api/combos?kind=${kind}`)
        .then((res) => res.json())
        .then((data) => setCombos(data || []))
        .catch(() => {});
    }
  }, [kind, isEmbedding, supportsCombo]);

  const customProviders = useMemo(() => {
    if (!isEmbedding) return [];
    return customNodes.map((node) => ({
      id: node.id,
      name: node.name || node.id,
      color: "#6366f1",
      textIcon: "EM",
    }));
  }, [isEmbedding, customNodes]);

  const allProviders = useMemo(() => [...providers, ...customProviders], [providers, customProviders]);

  const filteredProviders = useMemo(() => {
    if (filter === "all") return allProviders;
    return allProviders.filter((p) => {
      const pConns = connections.filter((c) => c.provider === p.id);
      const isConnected = pConns.some((c) => { const s = getEffectiveStatus(c); return s === "active" || s === "success"; });
      const hasError = pConns.some((c) => { const s = getEffectiveStatus(c); return s === "error" || s === "expired"; });
      if (filter === "connected") return isConnected;
      if (filter === "no_connection") return pConns.length === 0;
      if (filter === "error") return hasError;
      return true;
    });
  }, [allProviders, connections, filter]);

  const handleToggleProvider = async (providerId, newActive) => {
    const providerConns = connections.filter((c) => c.provider === providerId);
    setConnections((prev) =>
      prev.map((c) => (c.provider === providerId ? { ...c, isActive: newActive } : c))
    );
    await Promise.all(
      providerConns.map((c) =>
        fetch(`/api/providers/${c.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: newActive }),
        })
      )
    );
  };

  const handleCreateCombo = async () => {
    const base = COMBO_BASE_NAMES[kind] || `${kind}-combo`;
    let name = base;
    let i = 1;
    const existing = new Set(combos.map((c) => c.name));
    while (existing.has(name)) { name = `${base}-${i++}`; }
    const res = await fetch("/api/combos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, models: [], kind }),
    });
    if (res.ok) {
      const created = await res.json();
      router.push(`/dashboard/media-providers/combo/${created.id}`);
    } else {
      const err = await res.json();
      alert(err.error || "Failed to create combo");
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={`${kindConfig.label} Providers`}
        description={`Manage integrations and failover endpoints for ${kindConfig.label.toLowerCase()} models`}
        icon={kindConfig.icon}
        actions={
          <>
            {supportsCombo ? <Button size="sm" icon="add" onClick={handleCreateCombo}>Create Combo</Button> : null}
            {isEmbedding ? <Button size="sm" icon="add" onClick={() => setShowAddCustomEmbedding(true)}>Add Custom Embedding</Button> : null}
          </>
        }
      />

      <PageTabs
        value={filter}
        onChange={setFilter}
        ariaLabel={`Filter ${kindConfig.label} providers`}
        tabs={[
          { id: "all", label: "All Providers", icon: "grid_view" },
          { id: "connected", label: "Connected", icon: "link" },
          { id: "no_connection", label: "Needs Setup", icon: "pending_actions" },
          { id: "error", label: "Errors", icon: "error" },
        ]}
      />

      {supportsCombo && combos.length > 0 && <ComboList combos={combos} />}

      {filteredProviders.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-border rounded-xl text-text-muted text-sm">
          No providers match the selected filter for <strong>{kindConfig.label}</strong>.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredProviders.map((provider) => (
            <MediaProviderCard
              key={provider.id}
              provider={provider}
              kind={kind}
              connections={connections}
              isCustom={customProviders.some((c) => c.id === provider.id)}
              onToggle={handleToggleProvider}
            />
          ))}
        </div>
      )}

      {isEmbedding && (
        <AddCustomEmbeddingModal
          isOpen={showAddCustomEmbedding}
          onClose={() => setShowAddCustomEmbedding(false)}
          onCreated={(node) => {
            setCustomNodes((prev) => [...prev, node]);
            setShowAddCustomEmbedding(false);
          }}
        />
      )}
    </div>
  );
}
