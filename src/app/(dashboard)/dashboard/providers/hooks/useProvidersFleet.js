import { useState, useEffect, useMemo, useCallback } from "react";
import { useNotificationStore } from "@/store/notificationStore";
import { useHeaderSearchStore } from "@/store/headerSearchStore";
import { getEffectiveConnectionStatus } from "@/shared/utils/connectionStatus";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS } from "@/shared/constants/config";
import {
  FREE_PROVIDERS,
  FREE_TIER_PROVIDERS,
  WEB_COOKIE_PROVIDERS,
} from "@/shared/constants/providers";
import { getErrorCode, getRelativeTime } from "@/shared/utils";

function getConnectionErrorTag(connection) {
  if (!connection) return null;
  const explicitType = connection.lastErrorType;
  if (explicitType === "runtime_error") return "RUNTIME";
  if (
    explicitType === "upstream_auth_error" ||
    explicitType === "auth_missing" ||
    explicitType === "token_refresh_failed" ||
    explicitType === "token_expired"
  ) return "AUTH";
  if (explicitType === "upstream_rate_limited") return "429";
  if (explicitType === "upstream_unavailable") return "5XX";
  if (explicitType === "network_error") return "NET";

  const numericCode = Number(connection.errorCode);
  if (Number.isFinite(numericCode) && numericCode >= 400) return String(numericCode);

  const fromMessage = getErrorCode(connection.lastError);
  if (fromMessage === "401" || fromMessage === "403") return "AUTH";
  if (fromMessage && fromMessage !== "ERR") return fromMessage;

  const msg = (connection.lastError || "").toLowerCase();
  if (msg.includes("runtime") || msg.includes("not runnable") || msg.includes("not installed")) return "RUNTIME";
  if (msg.includes("invalid api key") || msg.includes("token invalid") || msg.includes("revoked") || msg.includes("unauthorized")) return "AUTH";
  return "ERR";
}

export function useProvidersFleet() {
  const [connections, setConnections] = useState([]);
  const [providerNodes, setProviderNodes] = useState([]);
  const [loading, setLoading] = useState(true);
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

  const fetchData = useCallback(async () => {
    try {
      const [connectionsRes, nodesRes] = await Promise.all([
        fetch("/api/providers"),
        fetch("/api/provider-nodes"),
      ]);
      const connectionsData = await connectionsRes.json();
      const nodesData = await nodesRes.json();
      if (connectionsRes.ok) setConnections(connectionsData.connections || []);
      if (nodesRes.ok) setProviderNodes(nodesData.nodes || []);
    } catch (error) {
      console.log("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const getProviderStats = useCallback((providerId, authType) => {
    const authTypes = Array.isArray(authType) ? authType : [authType];
    const providerConnections = connections.filter(
      (c) => c.provider === providerId && authTypes.includes(c.authType)
    );

    const now = Date.now();
    const connected = providerConnections.filter((c) => {
      const status = getEffectiveConnectionStatus(c, now);
      return status === "active" || status === "success";
    }).length;

    const errorConns = providerConnections.filter((c) => {
      const status = getEffectiveConnectionStatus(c, now);
      return status === "error" || status === "expired" || status === "unavailable";
    });

    const total = providerConnections.length;
    const latestError = errorConns.sort(
      (a, b) => new Date(b.lastErrorAt || 0) - new Date(a.lastErrorAt || 0)
    )[0];

    return {
      connected,
      error: errorConns.length,
      total,
      errorCode: latestError ? getConnectionErrorTag(latestError) : null,
      errorTime: latestError?.lastErrorAt ? getRelativeTime(latestError.lastErrorAt) : null,
      allDisabled: total > 0 && providerConnections.every((c) => c.isActive === false),
    };
  }, [connections]);

  const overviewStats = useMemo(() => {
    let connected = 0, degraded = 0, disabled = 0;
    const now = Date.now();
    for (const connection of connections) {
      if (connection.isActive === false) disabled += 1;
      else {
        const status = getEffectiveConnectionStatus(connection, now);
        if (status === "active" || status === "success") connected += 1;
        else if (status === "error" || status === "expired" || status === "unavailable") degraded += 1;
      }
    }
    const knownIds = new Set([
      ...Object.keys(OAUTH_PROVIDERS), ...Object.keys(APIKEY_PROVIDERS),
      ...Object.keys(FREE_PROVIDERS), ...Object.keys(FREE_TIER_PROVIDERS),
      ...Object.keys(WEB_COOKIE_PROVIDERS), ...providerNodes.map((node) => node.id),
    ]);
    const connectedIds = new Set(connections.map((c) => c.provider));
    const needsSetup = [...knownIds].filter((id) => !connectedIds.has(id)).length;
    const total = connections.length;
    const pct = (v) => (total > 0 ? (100 * v) / total : 0);
    return [
      { key: "connected", label: "Connected", value: connected, percent: pct(connected), color: "success", icon: "wifi", trend: "flat" },
      { key: "degraded", label: "Degraded", value: degraded, percent: pct(degraded), color: "danger", icon: "error", trend: degraded > 0 ? "down" : "flat" },
      { key: "disabled", label: "Disabled", value: disabled, percent: pct(disabled), color: "warning", icon: "do_not_disturb_on", trend: "flat" },
      { key: "needs-setup", label: "Needs setup", value: needsSetup, percent: knownIds.size > 0 ? (100 * needsSetup) / knownIds.size : 0, color: "info", icon: "pending_actions", trend: "flat" },
    ];
  }, [connections, providerNodes]);

  const handleToggleProvider = async (providerId, authType, newActive) => {
    const authTypes = Array.isArray(authType) ? authType : [authType];
    const matches = (c) => c.provider === providerId && authTypes.includes(c.authType);
    const providerConns = connections.filter(matches);
    setConnections((prev) => prev.map((c) => (matches(c) ? { ...c, isActive: newActive } : c)));
    await Promise.allSettled(
      providerConns.map((c) =>
        fetch(`/api/providers/${c.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: newActive }),
        })
      )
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

  return {
    connections, providerNodes, loading, testingMode, testResults, setTestResults,
    statusFilter, setStatusFilter, categoryFilter, setCategoryFilter,
    activeView, setActiveView, searchQuery, overviewStats, getProviderStats,
    handleToggleProvider, handleBatchTest, fetchData
  };
}
