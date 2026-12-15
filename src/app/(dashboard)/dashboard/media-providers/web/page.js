"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Badge, Button, PageHeader, PageTabs } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { AI_PROVIDERS, getProvidersByKind } from "@/shared/constants/providers";

function getEffectiveStatus(conn) {
  const isCooldown = Object.entries(conn).some(
    ([k, v]) => k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now()
  );
  return conn.testStatus === "unavailable" && !isCooldown ? "active" : conn.testStatus;
}

function ProviderCard({ provider, kind, connections }) {
  const providerInfo = AI_PROVIDERS[provider.id];
  const isNoAuth = !!providerInfo?.noAuth;
  const providerConns = connections.filter((c) => c.provider === provider.id);
  const connected = providerConns.filter((c) => { const s = getEffectiveStatus(c); return s === "active" || s === "success"; }).length;
  const error = providerConns.filter((c) => { const s = getEffectiveStatus(c); return s === "error" || s === "expired" || s === "unavailable"; }).length;
  const total = providerConns.length;
  const allDisabled = total > 0 && providerConns.every((c) => c.isActive === false);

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
      <Card padding="xs" className={`h-full hover:bg-black/[0.01] dark:hover:bg-white/[0.01] transition-colors cursor-pointer ${allDisabled ? "opacity-50" : ""}`}>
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
          <div>
            <h3 className="font-semibold text-sm">{provider.name}</h3>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">{renderStatus()}</div>
          </div>
        </div>
      </Card>
    </Link>
  );
}

function ComboList({ combos }) {
  if (combos.length === 0) {
    return <p className="text-xs text-text-muted italic">No combos configured for this module.</p>;
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {combos.map((combo) => (
        <Link key={combo.id} href={`/dashboard/media-providers/combo/${combo.id}`}>
          <Card padding="xs" className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors cursor-pointer">
            <div className="flex min-w-0 items-center gap-3">
              <span className="material-symbols-outlined text-primary text-[18px]">layers</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold truncate">{combo.name}</p>

                <p className="text-xs text-text-muted">{combo.models?.length || 0} models</p>
              </div>
              <Badge variant="primary" size="sm">Combo</Badge>
            </div>
          </Card>
        </Link>
      ))}
    </div>
  );
}

export default function WebFetchSearchPage() {
  const router = useRouter();
  const [connections, setConnections] = useState([]);
  const [searchCombos, setSearchCombos] = useState([]);
  const [fetchCombos, setFetchCombos] = useState([]);
  const [activeTab, setActiveTab] = useState("webSearch");

  const searchProviders = getProvidersByKind("webSearch");
  const fetchProviders = getProvidersByKind("webFetch");

  useEffect(() => {
    fetch("/api/providers")
      .then((res) => res.json())
      .then((data) => setConnections(data.connections || []))
      .catch(() => {});

    fetch("/api/combos?kind=webSearch")
      .then((res) => res.json())
      .then((data) => setSearchCombos(Array.isArray(data) ? data : data?.combos || []))
      .catch(() => {});

    fetch("/api/combos?kind=webFetch")
      .then((res) => res.json())
      .then((data) => setFetchCombos(Array.isArray(data) ? data : data?.combos || []))
      .catch(() => {});
  }, []);

  const handleCreateCombo = async (kind) => {
    const base = `${kind}-combo`;
    let name = base;
    let i = 1;
    const existingList = kind === "webSearch" ? searchCombos : fetchCombos;
    const existing = new Set(existingList.map((c) => c.name));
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
        title="Web Search & Fetch"
        description="Configure external web browsing and web extraction providers"
        icon="travel_explore"
        actions={<Button size="sm" icon="add" onClick={() => handleCreateCombo(activeTab)}>Create {activeTab === "webSearch" ? "Search" : "Fetch"} Combo</Button>}
      />

      <PageTabs
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="Web provider modules"
        tabs={[
          { id: "webSearch", label: "Web Search", icon: "search", count: searchProviders.length },
          { id: "webFetch", label: "Web Fetch", icon: "download_for_offline", count: fetchProviders.length },
        ]}
      />

      {/* Tab Content */}
      {activeTab === "webSearch" ? (
        <div className="space-y-6">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted mb-3">Combos</h3>
            <ComboList combos={searchCombos} />
          </div>
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted mb-3">Providers</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {searchProviders.map((provider) => (
                <ProviderCard key={provider.id} provider={provider} kind="webSearch" connections={connections} />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted mb-3">Combos</h3>
            <ComboList combos={fetchCombos} />
          </div>
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted mb-3">Providers</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {fetchProviders.map((provider) => (
                <ProviderCard key={provider.id} provider={provider} kind="webFetch" connections={connections} />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
