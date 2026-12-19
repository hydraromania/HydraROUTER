"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const EMPTY_SNAPSHOT = {
  keys: [],
  totals: { keys: 0, total: 0, active: 0, error: 0, completed: 0 },
};

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json();
}

export default function useDashboardData() {
  const [snapshot, setSnapshot] = useState(EMPTY_SNAPSHOT);
  const [stats, setStats] = useState(null);
  const [providers, setProviders] = useState([]);
  const [history, setHistory] = useState([]);
  const [connection, setConnection] = useState("connecting");
  const [lastMessageAt, setLastMessageAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  // Difference between server snapshot time and browser clock, so elapsed
  // timers use the server epoch even when the client clock is skewed.
  // ponytail: refreshed from every monitoring snapshot; good enough for the
  // dashboard. Add server-reported elapsedMs or NTP sync if sub-second drift
  // matters across long-lived sessions.
  const serverOffsetRef = useRef(0);
  const serverNow = useCallback(() => Date.now() + serverOffsetRef.current, []);

  useEffect(() => {
    mountedRef.current = true;
    let stopped = false;
    let monitoringSource;
    let usageSource;
    let monitoringReconnect;
    let usageReconnect;
    let staleTimer;
    let historyTimer;
    let statsTimer;

    const applySnapshot = (data) => {
      if (stopped || !mountedRef.current) return;
      setSnapshot({
        keys: Array.isArray(data?.keys) ? data.keys : [],
        totals: data?.totals || EMPTY_SNAPSHOT.totals,
        generatedAt: data?.generatedAt || Date.now(),
      });
      if (data?.generatedAt) {
        serverOffsetRef.current = data.generatedAt - Date.now();
      }
      setLastMessageAt(Date.now());
      setConnection("live");
      setLoading(false);
    };

    const loadMonitoring = async () => {
      try {
        applySnapshot(await fetchJson("/api/monitoring/active"));
      } catch {
        if (!stopped) setConnection("reconnecting");
      }
    };

    const connectMonitoring = () => {
      if (stopped) return;
      setConnection((current) => current === "live" ? current : "connecting");
      monitoringSource?.close();
      const source = new EventSource("/api/monitoring/stream");
      monitoringSource = source;
      source.onopen = () => {
        if (!stopped) setConnection("live");
      };
      source.onmessage = (event) => {
        try {
          applySnapshot(JSON.parse(event.data));
        } catch {
          // Ignore a malformed frame and keep the last valid snapshot.
        }
      };
      source.onerror = () => {
        source.close();
        if (stopped) return;
        setConnection("reconnecting");
        clearTimeout(monitoringReconnect);
        monitoringReconnect = setTimeout(() => {
          loadMonitoring();
          connectMonitoring();
        }, 2500);
      };
    };

    const loadStats = async () => {
      try {
        const data = await fetchJson("/api/usage/stats?period=today");
        if (!stopped) setStats((current) => ({ ...current, ...data }));
      } catch {
        // The live monitor remains useful when historical stats are unavailable.
      }
    };

    const connectUsage = () => {
      if (stopped) return;
      usageSource?.close();
      const source = new EventSource("/api/usage/stream");
      usageSource = source;
      source.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (!stopped) {
            setStats((current) => ({
              ...current,
              activeRequests: data.activeRequests,
              recentRequests: data.recentRequests,
              errorProvider: data.errorProvider,
              pending: data.pending,
            }));
          }
        } catch {
          // Keep the last valid usage snapshot.
        }
      };
      source.onerror = () => {
        source.close();
        if (stopped) return;
        clearTimeout(usageReconnect);
        usageReconnect = setTimeout(() => {
          loadStats();
          connectUsage();
        }, 5000);
      };
    };

    const loadProviders = async () => {
      try {
        const [providerData, nodeData] = await Promise.all([
          fetchJson("/api/providers"),
          fetchJson("/api/provider-nodes").catch(() => null),
        ]);
        const nodeNames = {};
        for (const node of nodeData?.nodes || []) nodeNames[node.id] = node.name;
        const seen = new Set();
        const active = (providerData?.connections || []).filter((provider) => {
          if (!provider?.provider || provider.isActive === false || seen.has(provider.provider)) return false;
          seen.add(provider.provider);
          return true;
        }).map((provider) => ({ ...provider, nodeName: nodeNames[provider.provider] || null }));
        if (!stopped) setProviders(active);
      } catch {
        // Requests can still contribute providers to the scene.
      }
    };

    const loadHistory = async () => {
      try {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        // Fetch all records for today (no page limit) to compute accurate success rate / p95
        const data = await fetchJson(`/api/usage/request-details?page=1&pageSize=10000&startDate=${encodeURIComponent(start.toISOString())}`);
        if (!stopped) setHistory(data?.details || []);
      } catch {
        // Latency columns intentionally remain empty when details are disabled.
      }
    };

    loadMonitoring();
    loadStats();
    loadProviders();
    loadHistory();
    connectMonitoring();
    connectUsage();

    staleTimer = setInterval(() => {
      if (stopped) return;
      setLastMessageAt((current) => {
        if (current && Date.now() - current > 4500) setConnection("stale");
        return current;
      });
    }, 2000);
    historyTimer = setInterval(loadHistory, 60000);
    statsTimer = setInterval(loadStats, 30000);

    return () => {
      stopped = true;
      mountedRef.current = false;
      monitoringSource?.close();
      usageSource?.close();
      clearTimeout(monitoringReconnect);
      clearTimeout(usageReconnect);
      clearInterval(staleTimer);
      clearInterval(historyTimer);
      clearInterval(statsTimer);
    };
  }, []);

  return { snapshot, stats, providers, history, connection, lastMessageAt, loading, serverNow };
}
