"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Card, Badge, StatusBadge, PageHeader, Button, Input, Toggle, ModelSelectModal } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { AI_PROVIDERS, MEDIA_PROVIDER_KINDS } from "@/shared/constants/providers";

function parseModelEntry(entry) {
  if (typeof entry !== "string") return { providerId: "", model: "" };
  const idx = entry.indexOf("/");
  if (idx < 0) return { providerId: entry, model: "" };
  return { providerId: entry.slice(0, idx), model: entry.slice(idx + 1) };
}

const VALID_NAME_REGEX = /^[a-zA-Z0-9_.\-]+$/;

const KIND_LABELS = {
  webSearch: "Web Search",
  webFetch: "Web Fetch",
  image: "Text to Image",
  tts: "Text To Speech",
};

const EXAMPLE_PATHS = {
  webSearch: "/v1/search",
  webFetch: "/v1/web/fetch",
  image: "/v1/images/generations",
  tts: "/v1/audio/speech",
};

const EXAMPLE_BODIES = {
  webSearch: (name) => ({ model: name, query: "What is the latest news about AI?", search_type: "web", max_results: 5 }),
  webFetch: (name) => ({ model: name, url: "https://example.com", format: "markdown" }),
  image: (name) => ({ model: name, prompt: "A cute cat playing piano", n: 1, size: "1024x1024" }),
  tts: (name) => ({ model: name, input: "Hello, this is a test.", voice: "alloy" }),
};

function getListingHref(kind) {
  if (kind === "webSearch" || kind === "webFetch") return "/dashboard/media-providers/web";
  return `/dashboard/media-providers/${kind}`;
}

function getModelHealth(entry, connections) {
  const { providerId, model } = parseModelEntry(entry);
  const providerConnections = connections.filter((connection) => connection.provider === providerId);
  if (!providerConnections.length) return { status: "needs setup", label: "Needs setup" };
  const active = providerConnections.filter((connection) => connection.isActive !== false);
  if (!active.length) return { status: "disabled", label: "Disabled" };
  const lockKey = model ? `modelLock_${model}` : null;
  const coolingDown = lockKey && active.some((connection) => {
    const until = connection[lockKey];
    return until && new Date(until).getTime() > Date.now();
  });
  if (coolingDown) return { status: "degraded", label: "Cooling down" };
  const healthy = active.some((connection) => ["active", "success"].includes(connection.testStatus));
  if (healthy) return { status: "ready", label: "Healthy" };
  const failed = active.some((connection) => ["error", "expired", "failed"].includes(connection.testStatus));
  if (failed) return { status: "error", label: "Error" };
  return { status: "needs setup", label: "Needs setup" };
}

function maskB64(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(maskB64);
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    out[key] = key === "b64_json" && typeof value === "string" && value.length > 100
      ? `<${value.length} chars base64>`
      : maskB64(value);
  }
  return out;
}

export default function ComboDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const [combo, setCombo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [providers, setProviders] = useState([]);
  const [roundRobin, setRoundRobin] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [logs, setLogs] = useState([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [allConnections, setAllConnections] = useState([]);
  const [modelAliases, setModelAliases] = useState({});
  const [comboError, setComboError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [comboRes, settingsRes, logsRes, keysRes, connsRes, aliasesRes] = await Promise.all([
          fetch(`/api/combos/${id}`, { cache: "no-store" }),
          fetch("/api/settings", { cache: "no-store" }),
          fetch("/api/usage/logs", { cache: "no-store" }),
          fetch("/api/keys", { cache: "no-store" }),
          fetch("/api/providers", { cache: "no-store" }),
          fetch("/api/models/alias", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (aliasesRes.ok) setModelAliases((await aliasesRes.json()).aliases || {});
        if (keysRes.ok) {
          const keyData = await keysRes.json();
          setApiKey((keyData.keys || []).find((key) => key.isActive !== false)?.key || "");
        }
        if (connsRes.ok) setAllConnections((await connsRes.json()).connections || []);
        if (!comboRes.ok) {
          setCombo(null);
          setLoading(false);
          return;
        }
        const comboData = await comboRes.json();
        setCombo(comboData);
        setName(comboData.name);
        setProviders(comboData.models || []);
        const settings = settingsRes.ok ? await settingsRes.json() : {};
        setRoundRobin(settings.comboStrategies?.[comboData.name]?.fallbackStrategy === "round-robin");
        const allLogs = logsRes.ok ? await logsRes.json() : [];
        setLogs(allLogs.filter((log) => typeof log === "string" && log.includes(comboData.name)).slice(0, 50));
        setDirty(false);
        setSaved(false);
      } catch {
        if (!cancelled) setCombo(null);
      }
      if (!cancelled) setLoading(false);
    };
    load();
    return () => { cancelled = true; };
  }, [id]);

  const validateName = (value) => {
    if (!value.trim()) {
      setNameError("Name is required");
      return false;
    }
    if (!VALID_NAME_REGEX.test(value)) {
      setNameError("Only letters, numbers, -, _ and . are allowed");
      return false;
    }
    setNameError("");
    return true;
  };

  const markChanged = () => {
    setDirty(true);
    setSaved(false);
    setComboError("");
    setSaveError("");
  };

  const handleAddModel = (model) => {
    const value = model?.value || model;
    if (!value || providers.includes(value)) return;
    setProviders((current) => [...current, value]);
    markChanged();
  };

  const handleDeselectModel = (model) => {
    const value = model?.value || model;
    if (!value || !providers.includes(value)) return;
    setProviders((current) => current.filter((provider) => provider !== value));
    markChanged();
  };

  const handleRemoveProvider = (index) => {
    setProviders((current) => current.filter((_, itemIndex) => itemIndex !== index));
    markChanged();
  };

  const handleMove = (index, direction) => {
    setProviders((current) => {
      const next = [...current];
      const swap = index + direction;
      if (swap < 0 || swap >= next.length) return current;
      [next[index], next[swap]] = [next[swap], next[index]];
      return next;
    });
    markChanged();
  };

  const handleToggleRoundRobin = (enabled) => {
    setRoundRobin(enabled);
    markChanged();
  };

  const handleSave = async () => {
    setSaveError("");
    setComboError("");
    setSaved(false);
    if (!validateName(name)) return;
    if (!providers.length) {
      setComboError("Add at least one model before saving this combo.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), models: providers }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSaveError(data.error || "Failed to save combo");
        return;
      }
      const settingsResponse = await fetch("/api/settings", { cache: "no-store" });
      const settings = settingsResponse.ok ? await settingsResponse.json() : {};
      const strategies = { ...(settings.comboStrategies || {}) };
      delete strategies[combo.name];
      if (roundRobin) strategies[name.trim()] = { fallbackStrategy: "round-robin" };
      const strategyResponse = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comboStrategies: strategies }),
      });
      if (!strategyResponse.ok) {
        setSaveError("Combo saved, but routing strategy could not be updated.");
        return;
      }
      setCombo((current) => ({ ...current, name: name.trim(), models: providers }));
      setDirty(false);
      setSaved(true);
    } catch (error) {
      console.log("Error saving combo:", error);
      setSaveError("Failed to save combo. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(`Delete combo "${combo.name}"?`)) return;
    const response = await fetch(`/api/combos/${id}`, { method: "DELETE" });
    if (response.ok) router.push(getListingHref(combo.kind));
  };

  const handleTest = async () => {
    setTestResult(null);
    setTestError("");
    setComboError("");
    if (!providers.length) {
      setComboError("Add at least one model before testing this combo.");
      return;
    }
    if (dirty) {
      setComboError("Save your changes before running the test.");
      return;
    }
    setTesting(true);
    if (testResult?.audioUrl) {
      try { URL.revokeObjectURL(testResult.audioUrl); } catch {}
    }
    if (testResult?.imageUrl?.startsWith("blob:")) {
      try { URL.revokeObjectURL(testResult.imageUrl); } catch {}
    }
    const start = Date.now();
    try {
      const path = EXAMPLE_PATHS[combo.kind];
      const body = EXAMPLE_BODIES[combo.kind](combo.name);
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const response = await fetch(`/api${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      const latencyMs = Date.now() - start;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setTestError(data?.error?.message || data?.error || `HTTP ${response.status}`);
        setTestResult({ json: JSON.stringify(data, null, 2), latencyMs, testedAt: new Date().toISOString(), ok: false });
        return;
      }
      const contentType = response.headers.get("content-type") || "";
      if (contentType.startsWith("image/")) {
        const blob = await response.blob();
        setTestResult({ imageUrl: URL.createObjectURL(blob), latencyMs, testedAt: new Date().toISOString(), ok: true });
        return;
      }
      if (contentType.startsWith("audio/") || contentType === "application/octet-stream") {
        const blob = await response.blob();
        setTestResult({ audioUrl: URL.createObjectURL(blob), latencyMs, testedAt: new Date().toISOString(), ok: true });
        return;
      }
      const data = await response.json();
      const first = data?.data?.[0];
      const imageUrl = first?.b64_json ? `data:image/png;base64,${first.b64_json}` : (first?.url || "");
      setTestResult({ json: JSON.stringify(maskB64(data), null, 2), imageUrl, latencyMs, testedAt: new Date().toISOString(), ok: true });
    } catch (error) {
      console.log("Error testing combo:", error);
      setTestError(error.message || "Network error");
    } finally {
      setTesting(false);
    }
  };

  const kindLabel = KIND_LABELS[combo?.kind] || MEDIA_PROVIDER_KINDS.find((kind) => kind.id === combo?.kind)?.label || "Combo";
  const examplePath = combo ? EXAMPLE_PATHS[combo.kind] : "";
  const exampleBody = combo?.kind && EXAMPLE_BODIES[combo.kind] ? EXAMPLE_BODIES[combo.kind](combo.name) : null;
  const curlExample = examplePath
    ? `curl -X POST http://localhost:20128${examplePath} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${apiKey || "YOUR_KEY"}" \\\n  -d '${JSON.stringify(exampleBody)}'`
    : "";
  const backHref = combo ? getListingHref(combo.kind) : "/dashboard/media-providers";
  const activeConnections = useMemo(() => allConnections.filter((connection) => connection.isActive !== false), [allConnections]);
  const strategyLabel = roundRobin ? "Round robin" : "Priority fallback";

  if (loading) return <div className="py-12 text-center text-sm text-text-muted">Loading combo…</div>;
  if (!combo) return notFound();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Link href={backHref} className="inline-flex w-fit items-center gap-1 text-xs text-text-muted transition-colors hover:text-text-main">
          <span className="material-symbols-outlined text-[16px]">arrow_back</span>
          Back to {kindLabel.toLowerCase()} providers
        </Link>
        <PageHeader
          title={combo.name}
          description={`${kindLabel} combo`}
          icon="layers"
          actions={(
            <>
              <Badge variant={roundRobin ? "primary" : "secondary"} size="sm">{strategyLabel}</Badge>
              {dirty ? <Badge variant="warning" size="sm">Unsaved changes</Badge> : saved ? <Badge variant="success" size="sm">Saved</Badge> : null}
              <Button size="sm" variant="secondary" onClick={() => setShowPicker(true)} icon="add">Add model</Button>
              <Button size="sm" onClick={handleSave} loading={saving} icon="save">Save changes</Button>
            </>
          )}
        />
        {saveError ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            <span className="material-symbols-outlined text-[16px]">error</span>
            {saveError}
          </div>
        ) : null}
      </div>

      {comboError ? (
        <div className="flex items-start gap-2 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">
          <span className="material-symbols-outlined mt-0.5 text-[18px]">error</span>
          <div>
            <p className="font-medium">Combo needs attention</p>
            <p className="mt-0.5 text-xs text-red-500/80">{comboError}</p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <Card padding="sm">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold tracking-tight text-text-main">Combo editor</h2>
              <p className="mt-0.5 text-xs text-text-muted">Changes stay local until you save.</p>
            </div>
            <Button size="sm" variant="ghost" icon="delete" onClick={handleDelete} className="text-red-500 hover:bg-red-500/10">Delete combo</Button>
          </div>

          <div className="flex flex-col gap-5">
            <Input
              label="Combo name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) validateName(event.target.value);
                markChanged();
              }}
              onBlur={() => validateName(name)}
              error={nameError}
              hint="Only letters, numbers, -, _ and ."
              required
            />

            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-text-main">Model order</p>
                  <p className="text-xs text-text-muted">Top entry is tried first in priority fallback mode.</p>
                </div>
                <Badge variant="secondary" size="sm">{providers.length} {providers.length === 1 ? "model" : "models"}</Badge>
              </div>
              {providers.length === 0 ? (
                <div className="rounded-[10px] border border-dashed border-border bg-surface-2 px-4 py-8 text-center">
                  <span className="material-symbols-outlined text-[24px] text-text-muted">layers_clear</span>
                  <p className="mt-2 text-sm font-medium text-text-main">No models added</p>
                  <p className="mt-1 text-xs text-text-muted">Add a model to define this combo route.</p>
                  <Button size="sm" variant="secondary" icon="add" onClick={() => setShowPicker(true)} className="mt-3">Add model</Button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {providers.map((entry, index) => {
                    const { providerId, model } = parseModelEntry(entry);
                    const provider = AI_PROVIDERS[providerId];
                    const health = getModelHealth(entry, allConnections);
                    return (
                      <div key={`${entry}-${index}`} className="flex items-center gap-3 rounded-[10px] border border-border-subtle bg-surface-2 p-3">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[10px] font-bold text-text-muted">{index + 1}</span>
                        <ProviderIcon
                          src={`/providers/${providerId}.png`}
                          alt={provider?.name || providerId}
                          size={28}
                          className="max-h-7 max-w-7 shrink-0 rounded object-contain"
                          fallbackText={provider?.textIcon || providerId.slice(0, 2).toUpperCase()}
                          fallbackColor={provider?.color}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-text-main">{provider?.name || providerId}</p>
                          {model ? <code className="block truncate font-mono text-[10px] text-text-muted">{model}</code> : null}
                        </div>
                        <StatusBadge status={health.status} label={health.label} size="sm" />
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button onClick={() => handleMove(index, -1)} disabled={index === 0} className="rounded p-1 text-text-muted transition-colors hover:bg-surface-3 hover:text-text-main disabled:cursor-not-allowed disabled:opacity-25" title="Move up" aria-label={`Move ${provider?.name || providerId} up`}>
                            <span className="material-symbols-outlined text-[16px]">arrow_upward</span>
                          </button>
                          <button onClick={() => handleMove(index, 1)} disabled={index === providers.length - 1} className="rounded p-1 text-text-muted transition-colors hover:bg-surface-3 hover:text-text-main disabled:cursor-not-allowed disabled:opacity-25" title="Move down" aria-label={`Move ${provider?.name || providerId} down`}>
                            <span className="material-symbols-outlined text-[16px]">arrow_downward</span>
                          </button>
                          <button onClick={() => handleRemoveProvider(index)} className="rounded p-1 text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-500" title="Remove" aria-label={`Remove ${provider?.name || providerId}`}>
                            <span className="material-symbols-outlined text-[16px]">close</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-[10px] border border-border-subtle bg-surface-2 p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-text-main">Round robin</p>
                    <Badge variant={roundRobin ? "primary" : "secondary"} size="sm">{strategyLabel}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-text-muted">Rotate models across requests, or keep strict priority fallback.</p>
                </div>
                <Toggle checked={roundRobin} onChange={handleToggleRoundRobin} />
              </div>
            </div>

            <div className="flex justify-end border-t border-border-subtle pt-4">
              <Button onClick={handleSave} loading={saving} icon="save">Save changes</Button>
            </div>
          </div>
        </Card>

        <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          <Card padding="sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold tracking-tight text-text-main">Preview & test</h2>
                <p className="mt-0.5 text-xs text-text-muted">Verify the saved combo route.</p>
              </div>
              <Button size="sm" icon="play_arrow" onClick={handleTest} loading={testing}>Test request</Button>
            </div>

            <div className="flex flex-col gap-4">
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Endpoint</p>
                <code className="block break-all rounded-[10px] bg-surface-2 px-3 py-2.5 font-mono text-xs text-text-main">POST /api{examplePath}</code>
              </div>
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Payload example</p>
                <pre className="overflow-auto rounded-[10px] bg-surface-2 p-3 font-mono text-xs text-text-main">{JSON.stringify(exampleBody, null, 2)}</pre>
              </div>
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">Request</p>
                <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-[10px] bg-surface-2 p-3 font-mono text-[11px] text-text-main">{curlExample}</pre>
              </div>
            </div>
          </Card>

          <Card padding="sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="font-semibold tracking-tight text-text-main">Last result</h2>
              {testResult ? <StatusBadge status={testResult.ok ? "ready" : "error"} label={testResult.ok ? "Passed" : "Failed"} /> : <Badge variant="default" size="sm">Not tested</Badge>}
            </div>
            {testError ? (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                <span className="material-symbols-outlined mt-0.5 text-[16px]">error</span>
                <span className="break-words">{testError}</span>
              </div>
            ) : null}
            {testResult ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                  <span className="material-symbols-outlined text-[14px]">schedule</span>
                  {testResult.latencyMs}ms
                  {testResult.testedAt ? <span>· {new Date(testResult.testedAt).toLocaleString()}</span> : null}
                </div>
                {testResult.imageUrl ? (
                  <div>
                    <div className="mb-1.5 flex justify-end">
                      <a href={testResult.imageUrl} download="image.png" className="inline-flex items-center gap-1 text-xs text-text-muted transition-colors hover:text-brand-500">
                        <span className="material-symbols-outlined text-[14px]">download</span>
                        Download
                      </a>
                    </div>
                    <Image src={testResult.imageUrl} alt="Generated result" width={1024} height={1024} unoptimized className="h-auto max-w-full rounded-[10px] border border-border" />
                  </div>
                ) : null}
                {testResult.audioUrl ? (
                  <div>
                    <div className="mb-1.5 flex justify-end">
                      <a href={testResult.audioUrl} download="speech.mp3" className="inline-flex items-center gap-1 text-xs text-text-muted transition-colors hover:text-brand-500">
                        <span className="material-symbols-outlined text-[14px]">download</span>
                        Download
                      </a>
                    </div>
                    <audio controls src={testResult.audioUrl} className="w-full" />
                  </div>
                ) : null}
                {testResult.json ? <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap break-all rounded-[10px] bg-surface-2 p-3 font-mono text-xs text-text-main">{testResult.json}</pre> : null}
              </div>
            ) : (
              <p className="rounded-[10px] border border-dashed border-border bg-surface-2 px-4 py-5 text-sm text-text-muted">Run a test request to capture the latest response.</p>
            )}
          </Card>
        </div>
      </div>

      <Card padding="sm">
        <h2 className="mb-3 font-semibold tracking-tight text-text-main">Usage logs</h2>
        {logs.length === 0 ? (
          <p className="text-xs italic text-text-muted">No usage yet.</p>
        ) : (
          <pre className="max-h-[400px] overflow-auto whitespace-pre-wrap rounded-[10px] bg-surface-2 p-3 font-mono text-[11px] text-text-main">{logs.join("\n")}</pre>
        )}
      </Card>

      {showPicker ? (
        <ModelSelectModal
          isOpen={showPicker}
          onClose={() => setShowPicker(false)}
          onSelect={handleAddModel}
          onDeselect={handleDeselectModel}
          activeProviders={activeConnections}
          modelAliases={modelAliases}
          title={`Add ${kindLabel} model`}
          kindFilter={combo.kind}
          addedModelValues={providers}
          closeOnSelect={false}
        />
      ) : null}
    </div>
  );
}
