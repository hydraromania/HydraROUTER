"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Badge, Button, Card, PageHeader } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { MONACO_VS_PATH } from "@/shared/constants/monaco";
import { cn } from "@/shared/utils/cn";

const Editor = dynamic(
  () => import("@monaco-editor/react").then((module) => {
    module.loader.config({ paths: { vs: MONACO_VS_PATH } });
    return module.default;
  }),
  { ssr: false }
);

const STEPS = [
  { id: 1, stage: "Client", label: "Client Request", file: "1_req_client.json", lang: "json", desc: "Raw request from client" },
  { id: 2, stage: "Source", label: "Source Body", file: "2_req_source.json", lang: "json", desc: "After initial conversion" },
  { id: 3, stage: "OpenAI", label: "OpenAI Intermediate", file: "3_req_openai.json", lang: "json", desc: "Source to OpenAI" },
  { id: 4, stage: "Target", label: "Target Request", file: "4_req_target.json", lang: "json", desc: "OpenAI to target with URL and headers" },
  { id: 5, stage: "Provider", label: "Provider Response", file: "5_res_provider.txt", lang: "text", desc: "Raw SSE from provider" },
  { id: 6, stage: "OpenAI", label: "OpenAI Response", file: "6_res_openai.txt", lang: "text", desc: "Target to OpenAI response" },
  { id: 7, stage: "Client", label: "Client Response", file: "7_res_client.txt", lang: "text", desc: "Final response to client" },
];

const EDITOR_OPTIONS = {
  minimap: { enabled: false },
  fontSize: 12,
  lineNumbers: "on",
  scrollBeyondLastLine: false,
  wordWrap: "on",
  automaticLayout: true,
};

const SENSITIVE_KEY = /authorization|api[-_]?key|apikey|access[-_]?token|refresh[-_]?token|secret|cookie|credential/i;

function maskObject(value) {
  if (Array.isArray(value)) return value.map(maskObject);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) && typeof item === "string" && item ? "[REDACTED]" : maskObject(item),
      ])
    );
  }
  return value;
}

function maskContent(content) {
  if (!content) return "";
  try {
    const parsed = JSON.parse(content);
    const masked = maskObject(parsed);
    if (JSON.stringify(masked) === JSON.stringify(parsed)) return content;
    return JSON.stringify(masked, null, 2);
  } catch {
    return content
      .replace(/(authorization\s*[:=]\s*)(["']?)([^\r\n,}"]+)/gi, "$1$2[REDACTED]")
      .replace(/((?:api[-_]?key|access[-_]?token|refresh[-_]?token)\s*[:=]\s*)(["']?)([^\s,"'}]+)(["']?)/gi, "$1$2[REDACTED]$4");
  }
}

function formatJson(content) {
  if (!content) return "Not available";
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return content;
  }
}

function statusLabel(content, transformed, failed) {
  if (failed) return "Failed";
  if (transformed) return "Transformed";
  if (content) return "Loaded";
  return "Not loaded";
}

function statusStyle(content, transformed, failed) {
  if (failed) return "border-red-500/30 bg-red-500/10 text-red-400";
  if (transformed) return "border-green-500/30 bg-green-500/10 text-green-400";
  if (content) return "border-blue-500/30 bg-blue-500/10 text-blue-400";
  return "border-border bg-surface-2 text-text-muted";
}

export default function TranslatorPage() {
  const [contents, setContents] = useState({});
  const [selectedStep, setSelectedStep] = useState(1);
  const [loading, setLoading] = useState({});
  const [meta, setMeta] = useState(null);
  const [transformed, setTransformed] = useState({});
  const [errors, setErrors] = useState({});
  const { copy, copied } = useCopyToClipboard();

  const setLoad = (key, value) => setLoading((previous) => ({ ...previous, [key]: value }));
  const setContent = (id, value) => setContents((previous) => ({ ...previous, [id]: value }));
  const setError = (key, message) => setErrors((previous) => ({ ...previous, [key]: message }));
  const clearError = (key) => setErrors((previous) => {
    const next = { ...previous };
    delete next[key];
    return next;
  });
  const setTransformedStep = (id) => setTransformed((previous) => ({ ...previous, [id]: true }));

  const detectMeta = async (rawContent) => {
    try {
      const body = typeof rawContent === "string" ? JSON.parse(rawContent) : rawContent;
      const response = await fetch("/api/translator/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 1, body }),
      });
      const data = await response.json();
      if (data.success) {
        setMeta(data.result);
        clearError("meta");
      }
    } catch {
      setError("meta", "Could not detect request metadata. Check the client request format.");
    }
  };

  const handleLoad = async (stepId) => {
    const step = STEPS.find((item) => item.id === stepId);
    setLoad(`load-${stepId}`, true);
    clearError(`load-${stepId}`);
    try {
      const response = await fetch(`/api/translator/load?file=${step.file}`);
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "File not found");
      setContent(stepId, data.content);
      if (stepId === 1) await detectMeta(data.content);
    } catch (loadError) {
      setError(`load-${stepId}`, loadError.message || "Could not load trace file.");
    } finally {
      setLoad(`load-${stepId}`, false);
    }
  };

  const handleLoadAll = async () => {
    setLoad("load-all", true);
    clearError("load-all");
    const results = await Promise.allSettled(
      STEPS.map(async (step) => {
        const response = await fetch(`/api/translator/load?file=${step.file}`);
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(`${step.file}: ${data.error || "not found"}`);
        return { id: step.id, content: data.content };
      })
    );

    const loaded = results.filter((result) => result.status === "fulfilled");
    loaded.forEach((result) => setContent(result.value.id, result.value.content));
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) {
      const first = failed[0];
      setError("load-all", `${loaded.length} of ${STEPS.length} files loaded. ${first.reason?.message || "Some files were not found."}`);
    }
    const clientRequest = loaded.find((result) => result.value.id === 1);
    if (clientRequest) await detectMeta(clientRequest.value.content);
    setLoad("load-all", false);
  };

  const save = (file, content) => fetch("/api/translator/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file, content }),
  }).catch(() => {});

  const handleToOpenAI = async () => {
    setLoad("toOpenAI", true);
    clearError("transform-3");
    try {
      const raw = contents[1];
      if (!raw) throw new Error("Load the client request before translating it.");
      const body = JSON.parse(raw);
      save("1_req_client.json", raw);
      const sourceContent = JSON.stringify({ timestamp: new Date().toISOString(), headers: {}, body: body.body || body }, null, 2);
      setContent(2, sourceContent);
      setTransformedStep(2);
      save("2_req_source.json", sourceContent);

      const response = await fetch("/api/translator/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 2, body }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Source to OpenAI translation failed.");
      setContent(3, JSON.stringify(data.result.body, null, 2));
      setTransformedStep(3);
      setSelectedStep(3);
    } catch (transformError) {
      setError("transform-3", transformError.message || "Source to OpenAI translation failed.");
    } finally {
      setLoad("toOpenAI", false);
    }
  };

  const handleToTarget = async () => {
    setLoad("toTarget", true);
    clearError("transform-4");
    try {
      const raw = contents[3];
      if (!raw) throw new Error("Load the OpenAI intermediate before translating it.");
      const openaiBody = JSON.parse(raw);
      save("3_req_openai.json", raw);

      const response = await fetch("/api/translator/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 3, body: { ...openaiBody, provider: meta?.provider, model: meta?.model } }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "OpenAI to target translation failed.");
      const step4Content = { ...data.result, provider: meta?.provider, model: meta?.model };
      setContent(4, JSON.stringify(step4Content, null, 2));
      setTransformedStep(4);
      setSelectedStep(4);
    } catch (transformError) {
      setError("transform-4", transformError.message || "OpenAI to target translation failed.");
    } finally {
      setLoad("toTarget", false);
    }
  };

  const handleSend = async () => {
    setLoad("send", true);
    clearError("transform-5");
    try {
      const raw = contents[4];
      if (!raw) throw new Error("Load or create the target request before sending it.");
      const step4 = JSON.parse(raw);
      save("4_req_target.json", raw);

      const provider = step4.provider || meta?.provider;
      const model = step4.model || meta?.model;
      if (!provider || !model) throw new Error("Missing provider or model. Run the client request step first.");

      const response = await fetch("/api/translator/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, model, body: step4.body || step4 }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({ error: response.statusText }));
        throw new Error(data.error || "Provider request failed.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let full = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        full += decoder.decode(value, { stream: true });
      }
      full += decoder.decode();
      setContent(5, full);
      setTransformedStep(5);
      setSelectedStep(5);
      await fetch("/api/translator/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: "5_res_provider.txt", content: full }),
      });
    } catch (sendError) {
      setError("transform-5", sendError.message || "Provider request failed.");
    } finally {
      setLoad("send", false);
    }
  };

  const handleFormat = (id) => {
    try {
      const object = JSON.parse(contents[id]);
      setContent(id, JSON.stringify(object, null, 2));
    } catch {
      setError(`format-${id}`, "This stage is not valid JSON.");
    }
  };

  const getAction = (stepId) => {
    if (stepId === 1) return <Button size="sm" icon="arrow_forward" loading={loading.toOpenAI} onClick={handleToOpenAI}>To OpenAI</Button>;
    if (stepId === 3) return <Button size="sm" icon="arrow_forward" loading={loading.toTarget} onClick={handleToTarget}>To Target</Button>;
    if (stepId === 4) return <Button size="sm" icon="send" loading={loading.send} onClick={handleSend}>Send</Button>;
    return null;
  };

  const traceText = useMemo(
    () => STEPS.map((step) => `# ${step.stage} — ${step.label}\n${maskContent(contents[step.id] || "")}`).join("\n\n"),
    [contents]
  );

  const handleCopyAll = () => copy(traceText, "trace-all");

  const handleExport = () => {
    const payload = JSON.stringify({
      exportedAt: new Date().toISOString(),
      metadata: meta || null,
      steps: STEPS.map((step) => ({
        id: step.id,
        stage: step.stage,
        label: step.label,
        file: step.file,
        status: statusLabel(contents[step.id], transformed[step.id], errors[`transform-${step.id}`] || errors[`load-${step.id}`] || errors[`format-${step.id}`]),
        content: maskContent(contents[step.id] || ""),
      })),
    }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `translator-trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleReset = () => {
    setContents({});
    setSelectedStep(1);
    setMeta(null);
    setTransformed({});
    setErrors({});
  };

  const selected = STEPS.find((step) => step.id === selectedStep) || STEPS[0];
  const selectedContent = contents[selected.id] || "";
  const previous = STEPS.find((step) => step.id === selected.id - 1);
  const previousContent = previous ? contents[previous.id] || "" : "";
  const selectedError = errors[`transform-${selected.id}`] || errors[`load-${selected.id}`] || errors[`format-${selected.id}`];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Translator"
        description="Trace request format translation between client, source, OpenAI, target and provider"
        icon="translate"
        actions={
          <>
            <Button size="sm" variant="outline" icon="folder_open" loading={loading["load-all"]} onClick={handleLoadAll}>
              Load logs
            </Button>
            <Button size="sm" variant="outline" icon="restart_alt" onClick={handleReset}>Reset session</Button>
            <Button size="sm" variant="outline" icon="download" onClick={handleExport}>Export trace</Button>
            <Button size="sm" icon="content_copy" onClick={handleCopyAll}>
              {copied === "trace-all" ? "Copied" : "Copy all"}
            </Button>
          </>
        }
      />

      <Card padding="sm">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MetadataItem label="Provider" value={meta?.provider} icon="hub" />
          <MetadataItem label="Model" value={meta?.model} icon="model_training" />
          <MetadataItem label="Source format" value={meta?.sourceFormat} icon="input" />
          <MetadataItem label="Target format" value={meta?.targetFormat} icon="output" />
        </div>
        {errors.meta ? (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">{errors.meta}</div>
        ) : null}
      </Card>

      <Card padding="sm" className="overflow-hidden">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-text-main">Request pipeline</h2>
            <p className="text-xs text-text-muted">Select a stage to inspect its payload.</p>
          </div>
          <Badge variant="info" size="sm">{Object.keys(contents).length} / {STEPS.length} loaded</Badge>
        </div>
        <div className="custom-scrollbar overflow-x-auto pb-2">
          <div className="flex min-w-[900px] items-stretch gap-2">
            {STEPS.map((step, index) => {
              const content = contents[step.id];
              const failed = Boolean(errors[`transform-${step.id}`] || errors[`load-${step.id}`] || errors[`format-${step.id}`]);
              const isTransformed = Boolean(transformed[step.id]);
              const status = statusLabel(content, isTransformed, failed);
              const active = selectedStep === step.id;
              return (
                <div key={step.id} className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    onClick={() => setSelectedStep(step.id)}
                    className={cn(
                      "min-w-0 flex-1 rounded-xl border p-3 text-left transition-colors",
                      active
                        ? "border-brand-500/60 bg-brand-500/10"
                        : "border-border-subtle bg-surface-2/50 hover:border-border hover:bg-surface-2"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("text-xs font-semibold", active ? "text-brand-500" : "text-text-main")}>{step.stage}</span>
                      <span className="text-[10px] text-text-subtle">0{index + 1}</span>
                    </div>
                    <div className="mt-1 truncate text-[10px] text-text-muted">{step.label}</div>
                    <span className={cn("mt-2 inline-flex rounded-full border px-2 py-0.5 text-[9px] font-semibold", statusStyle(content, isTransformed, failed))}>
                      {status}
                    </span>
                  </button>
                  {index < STEPS.length - 1 ? (
                    <span className="material-symbols-outlined shrink-0 text-[18px] text-text-subtle">arrow_forward</span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {errors["load-all"] ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-400">
          <span className="material-symbols-outlined text-[18px]">warning</span>
          <span>{errors["load-all"]}</span>
        </div>
      ) : null}

      <Card padding="none" className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-brand-500">data_object</span>
              <h2 className="truncate text-sm font-semibold text-text-main">{selected.label}</h2>
              <span className="font-mono text-[10px] text-text-subtle">{selected.file}</span>
            </div>
            <p className="mt-0.5 text-xs text-text-muted">{selected.desc}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" icon="folder_open" loading={loading[`load-${selected.id}`]} onClick={() => handleLoad(selected.id)}>Load</Button>
            <Button size="sm" variant="outline" icon="data_object" onClick={() => handleFormat(selected.id)}>Format</Button>
            <Button
              size="sm"
              variant="outline"
              icon="content_copy"
              onClick={() => copy(maskContent(selectedContent), `step-${selected.id}`)}
            >
              {copied === `step-${selected.id}` ? "Copied" : "Copy"}
            </Button>
            {getAction(selected.id)}
          </div>
        </div>

        {selectedError ? (
          <div className="flex items-start justify-between gap-3 border-b border-red-500/20 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            <div className="flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px]">error</span>
              <span>{selectedError}</span>
            </div>
            <button
              onClick={() => {
                clearError(`transform-${selected.id}`);
                clearError(`load-${selected.id}`);
                clearError(`format-${selected.id}`);
              }}
              aria-label="Dismiss error"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        ) : null}

        <div className="bg-bg p-3">
          <div className="overflow-hidden rounded-xl border border-border-subtle">
            <Editor
              height="calc(100vh - 440px)"
              minHeight="320px"
              defaultLanguage={selected.lang === "text" ? "plaintext" : "json"}
              value={maskContent(selectedContent)}
              onChange={(value) => {
                setContent(selected.id, value || "");
                if (selected.id === 1) detectMeta(value || "");
              }}
              theme="vs-dark"
              options={EDITOR_OPTIONS}
            />
          </div>
        </div>
      </Card>

      {selected.id > 1 ? (
        <Card padding="sm">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-text-main">Transformation comparison</h2>
              <p className="text-xs text-text-muted">Input from {previous.stage} compared with {selected.stage} output.</p>
            </div>
            <Badge variant="default" size="sm">Secrets masked</Badge>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <JsonPanel title={`Input · ${previous.stage}`} content={formatJson(maskContent(previousContent))} />
            <JsonPanel title={`Output · ${selected.stage}`} content={formatJson(maskContent(selectedContent))} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function MetadataItem({ label, value, icon }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border-subtle bg-surface-2/50 px-3 py-2.5">
      <span className="material-symbols-outlined shrink-0 text-[18px] text-text-muted">{icon}</span>
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wide text-text-subtle">{label}</div>
        <div className="truncate text-xs font-medium text-text-main">{value || "Not detected"}</div>
      </div>
    </div>
  );
}

function JsonPanel({ title, content }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border-subtle">
      <div className="border-b border-border-subtle bg-surface-2/70 px-3 py-2 text-xs font-semibold text-text-main">{title}</div>
      <pre className="custom-scrollbar max-h-72 overflow-auto bg-bg p-3 font-mono text-[11px] leading-5 text-text-main/90">
        {content}
      </pre>
    </div>
  );
}
