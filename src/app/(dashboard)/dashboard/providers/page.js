"use client";

import { useState, useEffect, useMemo } from "react";
import PropTypes from "prop-types";
import {
  Card,
  CardSkeleton,
  Button,
  Toggle,
  Modal,
  StatTileCard,
  SegmentedControl,
  PageTabs,
} from "@/shared/components";
import Link from "next/link";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS } from "@/shared/constants/config";
import {
  FREE_PROVIDERS,
  FREE_TIER_PROVIDERS,
  WEB_COOKIE_PROVIDERS,
  OPENAI_COMPATIBLE_PREFIX,
  ANTHROPIC_COMPATIBLE_PREFIX,
} from "@/shared/constants/providers";
import { getModelsByProviderId } from "@/shared/constants/models";
import { getErrorCode, getRelativeTime } from "@/shared/utils";
import { useNotificationStore } from "@/store/notificationStore";
import { useHeaderSearchStore } from "@/store/headerSearchStore";
import ModelAvailabilityBadge from "./components/ModelAvailabilityBadge";
import AddCompatibleModal from "./components/AddCompatibleModal";
import { STATUS_FILTER_OPTIONS, matchesStatusFilter } from "./utils";
import StatusBadge from "@/shared/components/StatusBadge";
import PageHeader from "@/shared/components/PageHeader";
import ProviderFleetTable from "./components/ProviderFleetTable";

function getConnectionErrorTag(connection) {
  if (!connection) return null;

  const explicitType = connection.lastErrorType;
  if (explicitType === "runtime_error") return "RUNTIME";
  if (
    explicitType === "upstream_auth_error" ||
    explicitType === "auth_missing" ||
    explicitType === "token_refresh_failed" ||
    explicitType === "token_expired"
  )
    return "AUTH";
  if (explicitType === "upstream_rate_limited") return "429";
  if (explicitType === "upstream_unavailable") return "5XX";
  if (explicitType === "network_error") return "NET";

  const numericCode = Number(connection.errorCode);
  if (Number.isFinite(numericCode) && numericCode >= 400)
    return String(numericCode);

  const fromMessage = getErrorCode(connection.lastError);
  if (fromMessage === "401" || fromMessage === "403") return "AUTH";
  if (fromMessage && fromMessage !== "ERR") return fromMessage;

  const msg = (connection.lastError || "").toLowerCase();
  if (
    msg.includes("runtime") ||
    msg.includes("not runnable") ||
    msg.includes("not installed")
  )
    return "RUNTIME";
  if (
    msg.includes("invalid api key") ||
    msg.includes("token invalid") ||
    msg.includes("revoked") ||
    msg.includes("unauthorized")
  )
    return "AUTH";

  return "ERR";
}

const APIKEY_INITIAL_VISIBLE = 20;

export default function ProvidersPage() {
  const [connections, setConnections] = useState([]);
  const [providerNodes, setProviderNodes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAllApikey, setShowAllApikey] = useState(false);
  const [showAddCompatibleModal, setShowAddCompatibleModal] = useState(false);
  const [showAddAnthropicCompatibleModal, setShowAddAnthropicCompatibleModal] =
    useState(false);
  const [testingMode, setTestingMode] = useState(null);
  const [testResults, setTestResults] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [activeView, setActiveView] = useState("fleet");
  const notify = useNotificationStore();
  const searchQuery = useHeaderSearchStore((s) => s.query);
  const registerSearch = useHeaderSearchStore((s) => s.register);
  const unregisterSearch = useHeaderSearchStore((s) => s.unregister);

  useEffect(() => {
    registerSearch("Search providers...");
    return () => unregisterSearch();
  }, [registerSearch, unregisterSearch]);

  const matchSearch = (name) => {
    if (!searchQuery.trim()) return true;
    if (!name) return false;
    return name.toLowerCase().includes(searchQuery.trim().toLowerCase());
  };

  const sortByPriority = (entries, authType) =>
    [...entries].sort(([ka, a], [kb, b]) => {
      const pa = a.priority ?? 999;
      const pb = b.priority ?? 999;
      if (pa !== pb) return pa - pb;
      const sa = getProviderStats(ka, authType);
      const sb = getProviderStats(kb, authType);
      const ca = sa.connected > 0 ? 1 : 0;
      const cb = sb.connected > 0 ? 1 : 0;
      if (ca !== cb) return cb - ca;
      return (a.name || "").localeCompare(b.name || "");
    });

  const sortItemsByPriority = (items, authType) =>
    [...items].sort((a, b) => {
      const pa = a.priority ?? 999;
      const pb = b.priority ?? 999;
      if (pa !== pb) return pa - pb;
      const sa = getProviderStats(a.id, authType);
      const sb = getProviderStats(b.id, authType);
      const ca = sa.connected > 0 ? 1 : 0;
      const cb = sb.connected > 0 ? 1 : 0;
      if (ca !== cb) return cb - ca;
      return (a.name || "").localeCompare(b.name || "");
    });

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [connectionsRes, nodesRes] = await Promise.all([
          fetch("/api/providers"),
          fetch("/api/provider-nodes"),
        ]);
        const connectionsData = await connectionsRes.json();
        const nodesData = await nodesRes.json();
        if (connectionsRes.ok)
          setConnections(connectionsData.connections || []);
        if (nodesRes.ok) setProviderNodes(nodesData.nodes || []);
      } catch (error) {
        console.log("Error fetching data:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  const getProviderStats = (providerId, authType) => {
    const authTypes = Array.isArray(authType) ? authType : [authType];
    const providerConnections = connections.filter(
      (c) => c.provider === providerId && authTypes.includes(c.authType),
    );

    const getEffectiveStatus = (conn) => {
      const isCooldown = Object.entries(conn).some(
        ([k, v]) =>
          k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now(),
      );
      return conn.testStatus === "unavailable" && !isCooldown
        ? "active"
        : conn.testStatus;
    };

    const connected = providerConnections.filter((c) => {
      const status = getEffectiveStatus(c);
      return status === "active" || status === "success";
    }).length;

    const errorConns = providerConnections.filter((c) => {
      const status = getEffectiveStatus(c);
      return (
        status === "error" || status === "expired" || status === "unavailable"
      );
    });

    const error = errorConns.length;
    const total = providerConnections.length;
    const allDisabled =
      total > 0 && providerConnections.every((c) => c.isActive === false);

    const latestError = errorConns.sort(
      (a, b) => new Date(b.lastErrorAt || 0) - new Date(a.lastErrorAt || 0),
    )[0];
    const errorCode = latestError ? getConnectionErrorTag(latestError) : null;
    const errorTime = latestError?.lastErrorAt
      ? getRelativeTime(latestError.lastErrorAt)
      : null;

    return { connected, error, total, errorCode, errorTime, allDisabled };
  };

  const matchStatus = (stats, isNoAuth, section) =>
    matchesStatusFilter(statusFilter, stats, isNoAuth) &&
    matchCategory(stats, section);

  const matchCategory = (stats, section) => {
    if (categoryFilter === "all") return true;
    if (categoryFilter === "errors") return stats.error > 0;
    if (categoryFilter === "oauth") return section === "oauth";
    if (categoryFilter === "free")
      return section === "free" || section === "freetier";
    if (categoryFilter === "apikey")
      return section === "apikey" || section === "compatible" || section === "webcookie";
    return true;
  };

  const overviewStats = useMemo(() => {
    let connected = 0;
    let degraded = 0;
    let disabled = 0;
    for (const connection of connections) {
      if (connection.isActive === false) disabled += 1;
      else if (connection.testStatus === "active" || connection.testStatus === "success") connected += 1;
      else if (
        connection.testStatus === "error" ||
        connection.testStatus === "expired" ||
        connection.testStatus === "unavailable"
      ) degraded += 1;
    }
    const knownIds = new Set([
      ...Object.keys(OAUTH_PROVIDERS),
      ...Object.keys(APIKEY_PROVIDERS),
      ...Object.keys(FREE_PROVIDERS),
      ...Object.keys(FREE_TIER_PROVIDERS),
      ...Object.keys(WEB_COOKIE_PROVIDERS),
      ...providerNodes.map((node) => node.id),
    ]);
    const connectedIds = new Set(connections.map((connection) => connection.provider));
    const needsSetup = [...knownIds].filter((id) => !connectedIds.has(id)).length;
    const total = connections.length;
    const percent = (value) => (total > 0 ? (100 * value) / total : 0);
    return [
      { key: "connected", label: "Connected", value: connected, percent: percent(connected), color: "success", icon: "wifi", trend: "up" },
      { key: "degraded", label: "Degraded", value: degraded, percent: percent(degraded), color: "danger", icon: "error", trend: degraded > 0 ? "down" : "flat" },
      { key: "disabled", label: "Disabled", value: disabled, percent: percent(disabled), color: "warning", icon: "do_not_disturb_on", trend: "flat" },
      { key: "needs-setup", label: "Needs setup", value: needsSetup, percent: knownIds.size > 0 ? (100 * needsSetup) / knownIds.size : 0, color: "info", icon: "pending_actions", trend: needsSetup > 0 ? "down" : "up" },
    ];
  }, [connections, providerNodes]);

  const handleToggleProvider = async (providerId, authType, newActive) => {
    const authTypes = Array.isArray(authType) ? authType : [authType];
    const matches = (c) =>
      c.provider === providerId && authTypes.includes(c.authType);
    const providerConns = connections.filter(matches);
    setConnections((prev) =>
      prev.map((c) => (matches(c) ? { ...c, isActive: newActive } : c)),
    );
    await Promise.allSettled(
      providerConns.map((c) =>
        fetch(`/api/providers/${c.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: newActive }),
        }),
      ),
    );
  };

  const handleBatchTest = async (mode, providerId = null) => {
    if (testingMode) return;
    setTestingMode(mode === "provider" ? providerId : mode);
    setTestResults(null);
    try {
      const res = await fetch("/api/providers/test-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, providerId }),
      });
      const data = await res.json();
      setTestResults(data);
      if (data.summary) {
        const { passed, failed, total } = data.summary;
        if (failed === 0) notify.success(`All ${total} tests passed`);
        else notify.warning(`${passed}/${total} passed, ${failed} failed`);
      }
    } catch (error) {
      setTestResults({ error: "Test request failed" });
      notify.error("Provider test failed");
    } finally {
      setTestingMode(null);
    }
  };

  const providerCardModelCount = (providerId) => {
    try {
      const models = getModelsByProviderId(providerId);
      return Array.isArray(models) ? models.length : 0;
    } catch {
      return 0;
    }
  };

  const setupQueueProviders = (() => {
    const unconnected = [];
    const knownKeys = [];
    Object.entries(OAUTH_PROVIDERS).forEach(([key]) => knownKeys.push(key));
    Object.entries(APIKEY_PROVIDERS).forEach(([key]) => knownKeys.push(key));
    Object.entries(FREE_PROVIDERS).forEach(([key]) => knownKeys.push(key));
    Object.entries(FREE_TIER_PROVIDERS).forEach(([key]) => knownKeys.push(key));
    Object.entries(WEB_COOKIE_PROVIDERS).forEach(([key]) => knownKeys.push(key));
    const allKnown = new Set([
      ...knownKeys,
      ...providerNodes.map((n) => n.id),
    ]);
    const connectedKeys = new Set(connections.map((c) => c.provider));
    allKnown.forEach((key) => {
      if (!connectedKeys.has(key)) unconnected.push(key);
    });
    return unconnected
      .map((id) => {
        if (id.startsWith(OPENAI_COMPATIBLE_PREFIX)) {
          return {
            id,
            name: id,
            textIcon: "OC",
            color: "#10A37F",
            section: "compatible",
          };
        }
        if (id.startsWith(ANTHROPIC_COMPATIBLE_PREFIX)) {
          return {
            id,
            name: id,
            textIcon: "AC",
            color: "#D97757",
            section: "compatible",
          };
        }
        const info =
          OAUTH_PROVIDERS[id] ||
          APIKEY_PROVIDERS[id] ||
          FREE_PROVIDERS[id] ||
          FREE_TIER_PROVIDERS[id] ||
          WEB_COOKIE_PROVIDERS[id] ||
          {};
        return { id, name: info.name || id, color: info.color, textIcon: info.textIcon, section: info.section || "unknown" };
      })
      .filter((p) => matchSearch(p.name) && matchCategory({ error: 0, connected: 0 }, p.section))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  })();

  const compatibleProviders = providerNodes
    .filter((node) => node.type === "openai-compatible")
    .map((node) => ({
      id: node.id,
      name: node.name || "OpenAI Compatible",
      color: "#10A37F",
      textIcon: "OC",
      apiType: node.apiType,
      section: "compatible",
    }))
    .filter(
      (p) =>
        matchSearch(p.name) &&
        matchStatus(getProviderStats(p.id, "apikey"), false, p.section),
    );

  const anthropicCompatibleProviders = providerNodes
    .filter((node) => node.type === "anthropic-compatible")
    .map((node) => ({
      id: node.id,
      name: node.name || "Anthropic Compatible",
      color: "#D97757",
      textIcon: "AC",
      section: "compatible",
    }))
    .filter(
      (p) =>
        matchSearch(p.name) &&
        matchStatus(getProviderStats(p.id, "apikey"), false, p.section),
    );

  const dualAuthTypes = (info, key) => {
    if (key === "kiro") return ["oauth", "apikey", "api_key"];
    const modes = info?.authModes;
    if (!Array.isArray(modes)) {
      return key in FREE_TIER_PROVIDERS || key in APIKEY_PROVIDERS
        ? ["oauth", "apikey", "api_key"]
        : "oauth";
    }
    if (!modes.includes("apikey")) return "oauth";
    return ["oauth", "apikey", "api_key"];
  };

  const oauthEntries = sortByPriority(
    Object.entries(OAUTH_PROVIDERS).filter(
      ([key, info]) =>
        !info.hidden &&
        matchSearch(info.name) &&
        matchStatus(getProviderStats(key, dualAuthTypes(info, key)), info.noAuth, "oauth"),
    ),
    "oauth",
  );
  const freeEntries = Object.entries(FREE_PROVIDERS)
    .filter(
      ([key, info]) =>
        !info.hidden &&
        matchSearch(info.name) &&
        matchStatus(getProviderStats(key, dualAuthTypes(info, key)), info.noAuth, "free"),
    )
    .sort(([, a], [, b]) => (b.noAuth ? 1 : 0) - (a.noAuth ? 1 : 0));
  const freeTierEntries = Object.entries(FREE_TIER_PROVIDERS)
    .filter(
      ([key, info]) =>
        !info.hidden &&
        matchSearch(info.name) &&
        (info.serviceKinds ?? ["llm"]).includes("llm") &&
        matchStatus(getProviderStats(key, dualAuthTypes(info, key)), info.noAuth, "freetier"),
    )
    .sort(([ka, a], [kb, b]) => {
      const pa = a.priority ?? 999;
      const pb = b.priority ?? 999;
      if (pa !== pb) return pa - pb;
      const noAuthDiff = (b.noAuth ? 1 : 0) - (a.noAuth ? 1 : 0);
      if (noAuthDiff !== 0) return noAuthDiff;
      const ca = getProviderStats(ka, dualAuthTypes(a, ka)).connected > 0 ? 0 : 1;
      const cb = getProviderStats(kb, dualAuthTypes(b, kb)).connected > 0 ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return (a.name || "").localeCompare(b.name || "");
    });
  const apikeyEntries = Object.entries(APIKEY_PROVIDERS)
    .filter(
      ([key, info]) =>
        !info.hidden &&
        (info.serviceKinds ?? ["llm"]).includes("llm") &&
        matchSearch(info.name) &&
        matchStatus(getProviderStats(key, "apikey"), info.noAuth, "apikey"),
    )
    .sort(([ka, a], [kb, b]) => {
      const ca = getProviderStats(ka, "apikey").total > 0 ? 0 : 1;
      const cb = getProviderStats(kb, "apikey").total > 0 ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return (a.name || "").localeCompare(b.name || "");
    });
  const isApikeySearching = !!searchQuery.trim() || statusFilter !== "all";
  const visibleApikeyEntries =
    isApikeySearching || showAllApikey
      ? apikeyEntries
      : apikeyEntries.slice(0, APIKEY_INITIAL_VISIBLE);
  const hiddenApikeyCount = apikeyEntries.length - APIKEY_INITIAL_VISIBLE;

  const webCookieEntries = Object.entries(WEB_COOKIE_PROVIDERS)
    .filter(
      ([key, info]) =>
        !info.hidden &&
        (info.serviceKinds ?? ["llm"]).includes("llm") &&
        matchSearch(info.name) &&
        matchStatus(getProviderStats(key, "cookie"), info.noAuth, "webcookie"),
    )
    .sort(([ka, a], [kb, b]) => {
      const ca = getProviderStats(ka, "cookie").total > 0 ? 0 : 1;
      const cb = getProviderStats(kb, "cookie").total > 0 ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return (a.name || "").localeCompare(b.name || "");
    });

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-6 px-1 sm:px-0">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  const hasAnyResult =
    setupQueueProviders.length > 0 ||
    oauthEntries.length > 0 ||
    freeEntries.length > 0 ||
    freeTierEntries.length > 0 ||
    apikeyEntries.length > 0 ||
    webCookieEntries.length > 0 ||
    compatibleProviders.length > 0 ||
    anthropicCompatibleProviders.length > 0;

  const testingLabel =
    testingMode === "all"
      ? "All active connections"
      : ["oauth", "free", "apikey"].includes(testingMode)
        ? `${testingMode} connections`
        : "Selected provider";

  const testActions = (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <Link
        href="/dashboard/providers/new"
        className="inline-flex items-center justify-center gap-1 px-2 text-sm text-text-main hover:bg-surface-2 rounded-md transition-colors"
      >
        <span className="material-symbols-outlined text-[18px]">add</span>
        Add provider
      </Link>
      <Button
        size="sm"
        icon="play_arrow"
        onClick={() => handleBatchTest("all")}
        disabled={!!testingMode}
        className={!!testingMode ? "text-brand-500 border-brand-500/40" : ""}
      >
        {testingMode ? "Testing all..." : "Test all"}
      </Button>
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6 px-1 sm:px-0">
      <PageHeader
        title="Providers"
        description="Manage AI provider connections and routing capacity"
        icon="dns"
        actions={testActions}
      />

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:gap-4">
        {overviewStats.map((s) => (
          <StatTileCard
            key={s.key}
            label={s.label}
            value={String(s.value)}
            color={s.color}
            icon={s.icon}
            hint={s.trend === "up" ? "healthier" : s.trend === "down" ? "more issues" : s.trend}
          />
        ))}
      </div>

      {testingMode && (
        <Card padding="sm" className="border-brand-500/30 bg-surface-2">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="material-symbols-outlined animate-spin text-[20px] text-brand-500">progress_activity</span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text-main">Testing provider connections</p>
                <p className="text-xs text-text-muted">
                  {testingLabel}
                </p>
              </div>
            </div>
            <StatusBadge status="stale" label="In progress" dot size="sm" />
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-brand-500" />
          </div>
        </Card>
      )}

      <PageTabs
        ariaLabel="Provider views"
        value={activeView}
        onChange={(value) => {
          setActiveView(value);
          if (value !== "catalog") setCategoryFilter("all");
        }}
        tabs={[
          { id: "fleet", label: "Fleet", icon: "monitoring", count: new Set(connections.map((item) => item.provider)).size },
          { id: "catalog", label: "Catalog", icon: "grid_view" },
          { id: "custom", label: "Custom endpoints", icon: "lan", count: providerNodes.length },
        ]}
      />

      {activeView === "fleet" ? (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex justify-end">
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs text-text-main outline-none transition-colors hover:bg-surface-2"
              aria-label="Filter fleet by connection status"
            >
              {STATUS_FILTER_OPTIONS.filter((option) => option.value !== "none").map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <ProviderFleetTable
          connections={connections}
          providerNodes={providerNodes}
          getProviderStats={getProviderStats}
          onToggle={handleToggleProvider}
          onTest={(providerId) => handleBatchTest("provider", providerId)}
          modelCount={providerCardModelCount}
          searchQuery={searchQuery}
            statusFilter={statusFilter}
          />
        </div>
      ) : null}

      {activeView !== "fleet" && <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-text-main">{activeView === "custom" ? "Custom endpoints" : "Provider catalog"}</h2>
            <p className="text-xs text-text-muted">Filter by authentication type or connection state</p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            {activeView === "catalog" ? <SegmentedControl
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: "all", label: "All", icon: "dashboard" },
                { value: "oauth", label: "OAuth", icon: "lock_open" },
                { value: "apikey", label: "API key", icon: "key" },
                { value: "free", label: "Free", icon: "offline_bolt" },
                { value: "errors", label: "Errors", icon: "error" },
              ]}
              className="w-full sm:w-auto"
            /> : null}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs text-text-main outline-none transition-colors hover:bg-surface-2"
              aria-label="Filter providers by connection status"
            >
              {STATUS_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeView !== "fleet" && !hasAnyResult && (
          <div className="text-center py-8 border border-dashed border-border rounded-xl">
            <span className="material-symbols-outlined text-[32px] text-text-muted mb-2 block">
              search_off
            </span>
            <p className="text-text-muted text-sm">
              No providers match your search or filters
            </p>
          </div>
        )}

        {activeView === "catalog" && setupQueueProviders.length > 0 && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 min-w-0">
              <span className="material-symbols-outlined text-brand-500 text-[18px]">queue</span>
              <h2 className="text-lg font-semibold">Setup queue</h2>
              <p className="text-xs text-text-muted ml-auto">Providers without connections</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {setupQueueProviders.map((provider) => (
                <Card key={provider.id} padding="sm" className="border-dashed transition-colors hover:border-brand-500/40">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg"
                      style={{ backgroundColor: provider.color ? `${provider.color}15` : undefined }}
                    >
                      <ProviderIcon
                        src={`/providers/${provider.id}.png`}
                        alt={provider.name}
                        size={30}
                        className="max-h-[32px] max-w-[32px] rounded-lg object-contain"
                        fallbackText={provider.textIcon || provider.id.slice(0, 2).toUpperCase()}
                        fallbackColor={provider.color}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-text-main">{provider.name}</p>
                      <p className="text-xs text-text-muted">
                        {providerCardModelCount(provider.id)} models · No connection
                      </p>
                    </div>
                    <Link
                      href={`/dashboard/providers/${provider.id}`}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-brand-500/40 px-3 py-2 text-xs font-semibold text-brand-500 transition-colors hover:bg-brand-500/5"
                    >
                      Connect
                      <span className="material-symbols-outlined text-[15px]">arrow_forward</span>
                    </Link>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        )}

        {activeView === "custom" && <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg sm:text-xl font-semibold flex items-center gap-2 leading-tight">
              Custom Providers (OpenAI/Anthropic Compatible)
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:flex sm:w-auto">
              <Button
                size="sm"
                icon="add"
                onClick={() => setShowAddAnthropicCompatibleModal(true)}
                className="w-full sm:w-auto"
              >
                Add Anthropic Compatible
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="add"
                onClick={() => setShowAddCompatibleModal(true)}
                className="w-full sm:w-auto"
              >
                Add OpenAI Compatible
              </Button>
            </div>
          </div>
          {compatibleProviders.length === 0 &&
          anthropicCompatibleProviders.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-2 border border-dashed border-border rounded-xl text-text-muted text-sm">
              <span className="material-symbols-outlined text-[18px]">extension</span>
              <span>No custom providers — use buttons above to add OpenAI/Anthropic compatible endpoints</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {[...compatibleProviders, ...anthropicCompatibleProviders].map(
                (info) => (
                  <ProviderGridCard
                    key={info.id}
                    providerId={info.id}
                    provider={info}
                    stats={getProviderStats(info.id, "apikey")}
                    authType="compatible"
                    onToggle={(active) =>
                      handleToggleProvider(info.id, "apikey", active)
                    }
                    onTest={() => handleBatchTest("provider", info.id)}
                    modelCount={providerCardModelCount(info.id)}
                  />
                ),
              )}
            </div>
          )}
        </div>}

        {activeView === "catalog" && oauthEntries.length > 0 && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg sm:text-xl font-semibold flex items-center gap-2 leading-tight">
                OAuth Providers
              </h2>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <ModelAvailabilityBadge />
                <button
                  onClick={() => handleBatchTest("oauth")}
                  disabled={!!testingMode}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:w-auto sm:py-1.5 ${
                    testingMode === "oauth"
                      ? "bg-brand-500/20 border-brand-500/40 text-brand-500 animate-pulse"
                      : "bg-bg border-border text-text-muted hover:text-text-main hover:border-brand-500/40"
                  }`}
                  title="Test all OAuth connections"
                  aria-label="Test all OAuth connections"
                >
                  <span
                    className={`material-symbols-outlined text-[14px]${testingMode === "oauth" ? " animate-spin" : ""}`}
                  >
                    play_arrow
                  </span>
                  {testingMode === "oauth" ? "Testing..." : "Test All"}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {oauthEntries.map(([key, info]) => {
                const authTypes = dualAuthTypes(info, key);
                return (
                  <ProviderGridCard
                    key={key}
                    providerId={key}
                    provider={info}
                    stats={getProviderStats(key, authTypes)}
                    authType="oauth"
                    onToggle={(active) => handleToggleProvider(key, authTypes, active)}
                    onTest={() => handleBatchTest("provider", key)}
                    modelCount={providerCardModelCount(key)}
                  />
                );
              })}
            </div>
          </div>
        )}

        {activeView === "catalog" && (freeEntries.length > 0 || freeTierEntries.length > 0) && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg sm:text-xl font-semibold flex items-center gap-2 leading-tight">
                Free Tier Providers
              </h2>
              <button
                onClick={() => handleBatchTest("free")}
                disabled={!!testingMode}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:w-auto sm:py-1.5 ${
                  testingMode === "free"
                    ? "bg-brand-500/20 border-brand-500/40 text-brand-500 animate-pulse"
                    : "bg-bg border-border text-text-muted hover:text-text-main hover:border-brand-500/40"
                }`}
                title="Test all Free connections"
                aria-label="Test all Free provider connections"
              >
                <span
                  className={`material-symbols-outlined text-[14px]${testingMode === "free" ? " animate-spin" : ""}`}
                >
                  play_arrow
                </span>
                {testingMode === "free" ? "Testing..." : "Test All"}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {freeEntries.map(([key, info]) => {
                const freeAuthTypes = dualAuthTypes(info, key);
                return (
                  <ProviderGridCard
                    key={key}
                    providerId={key}
                    provider={info}
                    stats={getProviderStats(key, freeAuthTypes)}
                    authType="free"
                    onToggle={(active) =>
                      handleToggleProvider(key, freeAuthTypes, active)
                    }
                    onTest={() => handleBatchTest("provider", key)}
                    modelCount={providerCardModelCount(key)}
                  />
                );
              })}
              {freeTierEntries.map(([key, info]) => {
                const freeAuthTypes = dualAuthTypes(info, key);
                return (
                  <ProviderGridCard
                    key={key}
                    providerId={key}
                    provider={info}
                    stats={getProviderStats(key, freeAuthTypes)}
                    authType={Array.isArray(freeAuthTypes) ? (freeAuthTypes[0] ?? "apikey") : freeAuthTypes}
                    onToggle={(active) => handleToggleProvider(key, freeAuthTypes, active)}
                    modelCount={providerCardModelCount(key)}
                  />
                );
              })}
            </div>
          </div>
        )}

        {activeView === "catalog" && apikeyEntries.length > 0 && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg sm:text-xl font-semibold flex items-center gap-2 leading-tight">
                API Key Providers
              </h2>
              <button
                onClick={() => handleBatchTest("apikey")}
                disabled={!!testingMode}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:w-auto sm:py-1.5 ${
                  testingMode === "apikey"
                    ? "bg-brand-500/20 border-brand-500/40 text-brand-500 animate-pulse"
                    : "bg-bg border-border text-text-muted hover:text-text-main hover:border-brand-500/40"
                }`}
                title="Test all API Key connections"
                aria-label="Test all API Key connections"
              >
                <span
                  className={`material-symbols-outlined text-[14px]${testingMode === "apikey" ? " animate-spin" : ""}`}
                >
                  play_arrow
                </span>
                {testingMode === "apikey" ? "Testing..." : "Test All"}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
              {visibleApikeyEntries.map(([key, info]) => (
                <ProviderGridCard
                  key={key}
                  providerId={key}
                  provider={info}
                  stats={getProviderStats(key, "apikey")}
                  authType="apikey"
                  onToggle={(active) => handleToggleProvider(key, "apikey", active)}
                  onTest={() => handleBatchTest("provider", key)}
                  modelCount={providerCardModelCount(key)}
                />
              ))}
              {webCookieEntries.map(([key, info]) => (
                <ProviderGridCard
                  key={key}
                  providerId={key}
                  provider={info}
                  stats={getProviderStats(key, "cookie")}
                  authType="cookie"
                  onToggle={(active) => handleToggleProvider(key, "cookie", active)}
                  onTest={() => handleBatchTest("provider", key)}
                  modelCount={providerCardModelCount(key)}
                />
              ))}
            </div>
            {!isApikeySearching && !showAllApikey && hiddenApikeyCount > 0 && (
              <button
                onClick={() => setShowAllApikey(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-brand-500/40 px-3 py-2.5 text-sm font-medium text-brand-500 transition-colors hover:border-brand-500 hover:bg-brand-500/5"
              >
                <span className="material-symbols-outlined text-[16px]">expand_more</span>
                Show all {apikeyEntries.length} providers
              </button>
            )}
          </div>
        )}

        <AddCompatibleModal
          variant="openai"
          isOpen={showAddCompatibleModal}
          onClose={() => setShowAddCompatibleModal(false)}
          onCreated={(node) => {
            setProviderNodes((prev) => [...prev, node]);
            setShowAddCompatibleModal(false);
          }}
        />
        <AddCompatibleModal
          variant="anthropic"
          isOpen={showAddAnthropicCompatibleModal}
          onClose={() => setShowAddAnthropicCompatibleModal(false)}
          onCreated={(node) => {
            setProviderNodes((prev) => [...prev, node]);
            setShowAddAnthropicCompatibleModal(false);
          }}
        />

        {testResults && (
          <Modal
            isOpen={!!testResults}
            onClose={() => setTestResults(null)}
            title="Test Results"
            size="lg"
            footer={
              <Button onClick={() => setTestResults(null)} variant="ghost">
                Close
              </Button>
            }
          >
            <ProviderTestResultsView results={testResults} />
          </Modal>
        )}
      </div>}
    </div>
  );
}

function ProviderGridCard({ providerId, provider, stats, authType, onToggle, onTest, modelCount, showConfigure = true, showTest = true }) {
  const { connected, error, errorCode, errorTime, allDisabled } = stats;
  const isNoAuth = !!provider.noAuth;
  const hasConnections = stats.total > 0;
  const noConnections = stats.total === 0;

  const dotColors = {
    free: "bg-green-500",
    oauth: "bg-blue-500",
    apikey: "bg-amber-500",
    compatible: "bg-orange-500",
  };
  const dotLabels = {
    free: "Free",
    oauth: "OAuth",
    apikey: "API Key",
    compatible: "Compatible",
  };

  let badgeStatus;
  if (allDisabled) badgeStatus = "disabled";
  else if (noConnections && isNoAuth) badgeStatus = "ready";
  else if (noConnections) badgeStatus = "needs setup";
  else if (connected > 0 && error > 0) badgeStatus = "degraded";
  else if (error > 0) badgeStatus = "error";
  else if (connected > 0) badgeStatus = "ready";
  else badgeStatus = "needs setup";

  const statusLabels = {
    disabled: "Disabled",
    ready: "Ready",
    "needs setup": "Needs setup",
    degraded: "Degraded",
    error: "Error",
  };
  const dotLabel = dotLabels[authType] || "Connection";
  const iconBackground = provider.color
    ? `${provider.color.length > 7 ? provider.color : `${provider.color}15`}`
    : null;

  return (
    <Card className="group h-full transition-colors hover:border-brand-500/30 hover:bg-surface-2">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${provider.color ? "" : "bg-surface-3"}`} style={{ backgroundColor: iconBackground || undefined }}>
            <ProviderIcon
              src={`/providers/${provider.id}.png`}
              alt={provider.name}
              size={30}
              className="object-contain rounded-lg max-w-[32px] max-h-[32px]"
              fallbackText={
                provider.textIcon || provider.id.slice(0, 2).toUpperCase()
              }
              fallbackColor={provider.color}
            />
          </div>
          <div className="min-w-0">
            <Link
              href={`/dashboard/providers/${providerId}`}
              className="truncate font-semibold text-text-main hover:text-brand-500 transition-colors"
            >
              {provider.name}
            </Link>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
              <StatusBadge
                status={badgeStatus}
                label={`${statusLabels[badgeStatus]} · ${dotLabel}`}
                dot
                size="xs"
              />
              {errorTime && !allDisabled ? (
                <span className="text-text-muted">{errorTime}</span>
              ) : null}
            </div>
            {noConnections ? (
              <p className="text-[11px] text-text-muted">No connections yet</p>
            ) : (
              <div className="flex items-center gap-1 text-xs font-medium text-text-main">
                <span>{connected} connected</span>
                {error > 0 && (
                  <>
                    <span className="text-text-muted">·</span>
                    <span className="text-red-500">{error} error{error === 1 ? "" : "s"} ({errorCode || "ERR"})</span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {hasConnections && (
            <div className="opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
              <Toggle
                size="sm"
                checked={!allDisabled}
                onChange={(active) => onToggle?.(active)}
                title={allDisabled ? "Enable provider" : "Disable provider"}
              />
            </div>
          )}
          {showTest && (
            <Button
              size="sm"
              icon="science"
              variant="secondary"
              className="min-w-[30px] justify-center px-2"
              title="Test connection"
              aria-label={`Test ${provider.name} connection`}
              onClick={onTest}
              disabled={noConnections || !onTest}
            />
          )}
          {showConfigure && (
            <Link
              href={`/dashboard/providers/${providerId}`}
              className="flex items-center justify-center rounded-lg border border-brand-500/40 px-3 py-2 text-xs font-medium text-brand-500 transition-colors hover:bg-brand-500/5"
            >
              {noConnections ? "Connect" : "Configure"}
            </Link>
          )}
        </div>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2 mt-3 border-t border-border-subtle pt-3">
        <span className="text-[11px] font-medium text-text-muted truncate">{modelCount} model{modelCount === 1 ? "" : "s"}</span>
        <span className="text-[11px] text-text-muted truncate">{stats.total} connection{stats.total === 1 ? "" : "s"}</span>
      </div>
    </Card>
  );
}

ProviderGridCard.propTypes = {
  providerId: PropTypes.string.isRequired,
  provider: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    color: PropTypes.string,
    textIcon: PropTypes.string,
  }).isRequired,
  stats: PropTypes.shape({
    connected: PropTypes.number,
    error: PropTypes.number,
    total: PropTypes.number,
    errorCode: PropTypes.string,
    errorTime: PropTypes.string,
    allDisabled: PropTypes.bool,
  }).isRequired,
  authType: PropTypes.string,
  onToggle: PropTypes.func,
  onTest: PropTypes.func,
  modelCount: PropTypes.number,
  showConfigure: PropTypes.bool,
  showTest: PropTypes.bool,
};

function ProviderTestResultsView({ results }) {
  if (results.error && !results.results) {
    return (
      <div className="text-center py-6">
        <span className="material-symbols-outlined text-red-500 text-[32px] mb-2 block">error</span>
        <p className="text-sm text-red-400">{results.error}</p>
      </div>
    );
  }

  const { summary, mode } = results;
  const items = results.results || [];
  const modeLabel =
    {
      oauth: "OAuth",
      free: "Free",
      apikey: "API Key",
      provider: "Provider",
      compatible: "Compatible",
      all: "All",
    }[mode] || mode;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {summary && (
        <div className="mb-1 rounded-xl border border-border-subtle bg-surface-2 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs sm:gap-3">
            <span className="font-semibold text-text-main">{modeLabel} test</span>
            <StatusBadge status="ready" label={`${summary.passed} passed`} dot size="xs" />
            {summary.failed > 0 && (
              <StatusBadge status="error" label={`${summary.failed} failed`} dot size="xs" />
            )}
            <span className="text-text-muted sm:ml-auto">{summary.total} tested</span>
          </div>
          <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full bg-emerald-500"
              style={{ width: `${summary.total > 0 ? (100 * summary.passed) / summary.total : 0}%` }}
            />
            <div
              className="h-full bg-red-500"
              style={{ width: `${summary.total > 0 ? (100 * summary.failed) / summary.total : 0}%` }}
            />
          </div>
        </div>
      )}
      {items.map((r, i) => (
        <div key={r.connectionId || i} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-black/[0.03] px-3 py-2 text-xs dark:bg-white/[0.03] sm:flex-nowrap">
          <span className={`material-symbols-outlined text-[16px] ${r.valid ? "text-emerald-500" : "text-red-500"}`}>
            {r.valid ? "check_circle" : "error"}
          </span>
          <div className="min-w-0 flex-[1_1_160px]">
            <span className="block truncate font-medium sm:inline">{r.connectionName}</span>
            <span className="block truncate text-text-muted sm:ml-1.5 sm:inline">({r.provider})</span>
          </div>
          {r.latencyMs !== undefined && (
            <span className="shrink-0 text-text-muted font-mono tabular-nums">{r.latencyMs}ms</span>
          )}
          <span className={`shrink-0 text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${r.valid ? "bg-emerald-500/15 text-emerald-400" : "bg-red-500/15 text-red-400"}`}>
            {r.valid ? "OK" : r.diagnosis?.type || "ERROR"}
          </span>
        </div>
      ))}
      {items.length === 0 && (
        <div className="text-center py-4 text-text-muted text-sm">No active connections found for this group.</div>
      )}
    </div>
  );
}

ProviderTestResultsView.propTypes = {
  results: PropTypes.shape({
    mode: PropTypes.string,
    results: PropTypes.array,
    summary: PropTypes.shape({
      total: PropTypes.number,
      passed: PropTypes.number,
      failed: PropTypes.number,
    }),
    error: PropTypes.string,
  }).isRequired,
};
