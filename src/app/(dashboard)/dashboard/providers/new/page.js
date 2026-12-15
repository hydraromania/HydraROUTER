"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Card,
  Button,
  Input,
  PageHeader,
  StatusBadge,
} from "@/shared/components";
import { cn } from "@/shared/utils/cn";
import ProviderIcon from "@/shared/components/ProviderIcon";
import {
  AI_PROVIDERS,
  APIKEY_PROVIDERS,
  FREE_TIER_PROVIDERS,
  WEB_COOKIE_PROVIDERS,
} from "@/shared/constants/providers";

const eligibleProviderIds = new Set([
  ...Object.keys(APIKEY_PROVIDERS),
  ...Object.keys(FREE_TIER_PROVIDERS),
  ...Object.keys(WEB_COOKIE_PROVIDERS),
  ...Object.values(AI_PROVIDERS)
    .filter((provider) => provider.authModes?.includes("apikey"))
    .map((provider) => provider.id),
]);

const providerOptions = Object.values(AI_PROVIDERS)
  .filter((provider) => eligibleProviderIds.has(provider.id))
  .map((provider) => ({ value: provider.id, label: provider.name || provider.id }))
  .sort((a, b) => a.label.localeCompare(b.label));

const STEPS = [
  { number: 1, title: "Choose provider", description: "Select an eligible upstream" },
  { number: 2, title: "Credentials", description: "Name the connection securely" },
  { number: 3, title: "Review", description: "Confirm the connection details" },
  { number: 4, title: "Create & verify", description: "Save and test the connection" },
];

function maskCredential(value) {
  const credential = value.trim();
  if (!credential) return "Not provided";
  if (credential.length <= 4) return "••••";
  return `••••••••${credential.slice(-4)}`;
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

export default function NewProviderPage() {
  const reduceMotion = useReducedMotion();
  const [currentStep, setCurrentStep] = useState(1);
  const [formData, setFormData] = useState({
    provider: "",
    name: "",
    displayName: "",
    apiKey: "",
  });
  const [errors, setErrors] = useState({});
  const [providerSearch, setProviderSearch] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdConnection, setCreatedConnection] = useState(null);
  const [testResult, setTestResult] = useState(null);

  const selectedProvider = AI_PROVIDERS[formData.provider];
  const usesCookie = !!WEB_COOKIE_PROVIDERS[formData.provider];
  const credentialOptional = formData.provider === "ollama-local";
  const credentialLabel = `${usesCookie ? "Cookie value" : "API key"}${credentialOptional ? " (optional)" : ""}`;
  const visibleProviderOptions = providerOptions
    .filter((provider) => provider.label.toLowerCase().includes(providerSearch.trim().toLowerCase()))
    .slice(0, 12);
  const providerDetailsUrl = formData.provider
    ? `/dashboard/providers/${encodeURIComponent(formData.provider)}`
    : "/dashboard/providers";

  const handleChange = (field, value) => {
    setFormData((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined, submit: undefined }));
  };

  const validateCredentials = () => {
    const nextErrors = {};
    if (!formData.provider) nextErrors.provider = "Select a provider.";
    if (!formData.name.trim()) nextErrors.name = "Enter a connection name.";
    if (!credentialOptional && !formData.apiKey.trim()) {
      nextErrors.apiKey = `${credentialLabel} is required.`;
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const goToStep = (step) => {
    if (createdConnection || step > currentStep) return;
    setErrors({});
    setCurrentStep(step);
  };

  const goNext = () => {
    if (currentStep === 1 && !formData.provider) {
      setErrors({ provider: "Select a provider." });
      return;
    }
    if (currentStep === 2 && !validateCredentials()) return;
    setErrors({});
    setCurrentStep((step) => Math.min(STEPS.length, step + 1));
  };

  const goBack = () => {
    if (createdConnection) return;
    setErrors({});
    setCurrentStep((step) => Math.max(1, step - 1));
  };

  const verifyConnection = async (connectionId) => {
    const startedAt = performance.now();
    try {
      const response = await fetch(`/api/providers/${encodeURIComponent(connectionId)}/test`, {
        method: "POST",
      });
      const data = await readJson(response);
      const latency = Math.round(performance.now() - startedAt);

      if (!response.ok) {
        setTestResult({
          status: "failure",
          latency,
          error: data.error || `Verification failed with status ${response.status}.`,
        });
        return;
      }

      setTestResult({
        status: data.valid ? "success" : "failure",
        latency,
        error: data.valid ? "" : data.error || "The provider rejected the connection test.",
      });
    } catch {
      setTestResult({
        status: "failure",
        latency: Math.round(performance.now() - startedAt),
        error: "The verification request could not be completed.",
      });
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (createdConnection || !validateCredentials()) return;

    setSubmitting(true);
    setErrors({});
    setTestResult(null);

    try {
      const response = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: formData.provider,
          name: formData.name.trim(),
          displayName: formData.displayName.trim() || formData.name.trim(),
          apiKey: formData.apiKey.trim(),
        }),
      });
      const data = await readJson(response);

      if (response.status !== 201 || !data.connection) {
        setErrors({
          submit: data.error || `Failed to create the connection (status ${response.status}).`,
        });
        return;
      }

      setCreatedConnection(data.connection);
      if (data.connection.id) {
        await verifyConnection(data.connection.id);
      } else {
        setTestResult({
          status: "failure",
          latency: null,
          error: "The connection was created, but the API did not return an ID for verification.",
        });
      }
    } catch {
      setErrors({ submit: "The connection could not be created. Please try again." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-w-0 max-w-5xl flex-col gap-6 px-1 sm:px-0">
      <PageHeader
        title="Add provider"
        description="Create an API-key or cookie connection for an eligible provider"
        icon="add_link"
        actions={
          <Link
            href="/dashboard/providers"
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            Back to providers
          </Link>
        }
      />

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="rounded-2xl border border-border bg-surface p-4 shadow-soft lg:sticky lg:top-4 lg:self-start">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Setup steps</p>
            <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-[10px] font-bold text-brand-500">
              {currentStep}/{STEPS.length}
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-brand-500 transition-[width] duration-300"
              style={{ width: `${(currentStep / STEPS.length) * 100}%` }}
            />
          </div>
          <ol className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-1">
            {STEPS.map((step) => {
              const complete = step.number < currentStep;
              const current = step.number === currentStep;
              const reachable = step.number <= currentStep && !createdConnection;
              return (
                <li key={step.number} className="flex min-w-0 items-start gap-3">
                  <button
                    type="button"
                    onClick={() => goToStep(step.number)}
                    disabled={!reachable}
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors",
                      complete
                        ? "bg-brand-500 text-white"
                        : current
                          ? "border-2 border-brand-500 bg-brand-500/10 text-brand-500"
                          : "bg-surface-3 text-text-muted",
                      reachable && "cursor-pointer",
                    )}
                    aria-current={current ? "step" : undefined}
                    aria-label={`Step ${step.number}: ${step.title}`}
                  >
                    {complete ? (
                      <span className="material-symbols-outlined text-[15px]">check</span>
                    ) : (
                      step.number
                    )}
                  </button>
                  <div className="min-w-0">
                    <p className={cn("text-sm font-semibold", current ? "text-brand-500" : "text-text-main")}>
                      {step.title}
                    </p>
                    <p className="text-xs text-text-muted">{step.description}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </aside>

        <form onSubmit={handleSubmit} className="min-w-0" noValidate>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={currentStep}
              initial={reduceMotion ? false : { opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduceMotion ? { opacity: 1 } : { opacity: 0, x: -12 }}
              transition={{ duration: reduceMotion ? 0 : 0.18 }}
            >
              {currentStep === 1 && (
                <Card className="rounded-2xl">
                  <StepTitle number="1" title="Choose provider" description="Only providers accepted by the connections API are shown." />
                  <div className="mt-5 flex flex-col gap-4">
                    <div>
                      <Input
                        value={providerSearch}
                        onChange={(event) => setProviderSearch(event.target.value)}
                        placeholder="Search providers…"
                        aria-label="Search providers"
                        icon="search"
                      />
                      {errors.provider ? <p role="alert" className="mt-1 text-xs text-red-500">{errors.provider}</p> : null}
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Eligible providers">
                        {visibleProviderOptions.map((provider) => {
                          const selected = formData.provider === provider.value;
                          return (
                            <button
                              key={provider.value}
                              type="button"
                              onClick={() => handleChange("provider", provider.value)}
                              aria-pressed={selected}
                              className={cn("provider-choice", selected && "is-selected")}
                            >
                              <ProviderIcon providerId={provider.value} alt="" size={28} className="rounded-lg" fallbackText={provider.label.slice(0, 2).toUpperCase()} />
                              <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold">{provider.label}</span>
                              <span className="material-symbols-outlined text-[16px] text-brand-400">{selected ? "check_circle" : "add"}</span>
                            </button>
                          );
                        })}
                      </div>
                      {!visibleProviderOptions.length ? <p className="provider-choice-empty">No eligible provider matches this search.</p> : null}
                      {!providerSearch && providerOptions.length > visibleProviderOptions.length ? (
                        <p className="mt-2 text-[10px] text-text-subtle">Showing {visibleProviderOptions.length} of {providerOptions.length}. Search to narrow the list.</p>
                      ) : null}
                    </div>

                    {selectedProvider && (
                      <Card.Section className="flex items-center gap-3 rounded-xl bg-surface-2">
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
                          <ProviderIcon providerId={selectedProvider.id} alt="" size={30} fallbackText={selectedProvider.name?.slice(0, 2).toUpperCase()} />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-text-main">{selectedProvider.name || selectedProvider.id}</p>
                          <p className="text-sm text-text-muted">
                            {usesCookie ? "Web session cookie authentication" : "API key authentication"}
                          </p>
                        </div>
                      </Card.Section>
                    )}
                  </div>
                  <StepActions
                    onBack={goBack}
                    onNext={goNext}
                    backDisabled
                    nextLabel="Continue"
                  />
                </Card>
              )}

              {currentStep === 2 && (
                <Card className="rounded-2xl">
                  <StepTitle number="2" title="Credentials" description="Enter a unique name and the credential used by this provider." />
                  <div className="mt-5 flex flex-col gap-4">
                    <Input
                      label="Connection name"
                      placeholder="e.g. Production OpenAI"
                      value={formData.name}
                      onChange={(event) => handleChange("name", event.target.value)}
                      error={errors.name}
                      aria-label="Connection name"
                      aria-invalid={!!errors.name}
                      maxLength={120}
                      required
                    />
                    <Input
                      label="Display name"
                      placeholder="Optional friendly label"
                      value={formData.displayName}
                      onChange={(event) => handleChange("displayName", event.target.value)}
                      aria-label="Display name"
                      maxLength={120}
                      hint="Optional. Falls back to the connection name."
                    />
                    <Input
                      label={credentialLabel}
                      type="password"
                      placeholder={usesCookie ? "Enter the session cookie" : "Enter your API key"}
                      value={formData.apiKey}
                      onChange={(event) => handleChange("apiKey", event.target.value)}
                      error={errors.apiKey}
                      aria-label={credentialLabel}
                      aria-invalid={!!errors.apiKey}
                      autoComplete="off"
                      spellCheck={false}
                      hint={credentialOptional ? "Optional for a local Ollama endpoint. Sent only to the provider connection API." : "The credential is sent only to the provider connection API."}
                      required={!credentialOptional}
                    />
                  </div>
                  <StepActions onBack={goBack} onNext={goNext} nextLabel="Review" />
                </Card>
              )}

              {currentStep === 3 && (
                <Card className="rounded-2xl">
                  <StepTitle number="3" title="Review" description="Check the details before creating the connection." />
                  <div className="provider-setup-flow" aria-label="Connection route preview">
                    <div className="provider-setup-flow-node">
                      <ProviderIcon providerId={formData.provider} alt="" size={25} fallbackText={selectedProvider?.name?.slice(0, 2).toUpperCase()} />
                      <span>{selectedProvider?.name || formData.provider}</span>
                    </div>
                    <span className="provider-setup-flow-line" aria-hidden="true" />
                    <div className="provider-setup-flow-node is-router"><span className="material-symbols-outlined">hub</span><span>HydraROUTER</span></div>
                    <span className="provider-setup-flow-line" aria-hidden="true" />
                    <div className="provider-setup-flow-node"><span className="material-symbols-outlined">key</span><span>{formData.name}</span></div>
                  </div>
                  <p className="mb-4 text-center text-[9px] text-text-subtle">Configuration preview · verification runs only after you confirm.</p>
                  <dl className="mt-5 divide-y divide-border rounded-xl border border-border bg-surface-2 px-4">
                    <ReviewRow label="Provider" value={selectedProvider?.name || formData.provider} />
                    <ReviewRow label="Connection name" value={formData.name} />
                    <ReviewRow label="Display name" value={formData.displayName || formData.name} />
                    <ReviewRow label={credentialLabel} value={maskCredential(formData.apiKey)} />
                  </dl>
                  <div className="mt-4 flex items-start gap-3 rounded-xl border border-border-subtle bg-surface-2 p-4">
                    <span className="material-symbols-outlined text-[18px] text-brand-500">bolt</span>
                    <div>
                      <p className="text-sm font-medium text-text-main">Active when created</p>
                      <p className="mt-0.5 text-xs text-text-muted">
                        The provider connection is active as soon as it is created. Models are managed later from the provider&apos;s Models tab.
                      </p>
                    </div>
                  </div>
                  <StepActions onBack={goBack} onNext={goNext} nextLabel="Create & verify" />
                </Card>
              )}

              {currentStep === 4 && (
                <Card className="rounded-2xl">
                  <StepTitle number="4" title="Create & verify" description="Save the connection, then run a real connection test." />
                  <div className="mt-5 flex flex-col gap-4">
                    {errors.submit && (
                      <div role="alert" aria-live="assertive" className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">
                        <span className="material-symbols-outlined mt-0.5 text-[18px]">error</span>
                        <div>
                          <p className="font-semibold">Connection not created</p>
                          <p className="mt-0.5">{errors.submit}</p>
                        </div>
                      </div>
                    )}

                    {!createdConnection ? (
                      <>
                        <div className="flex items-start gap-3 rounded-xl border border-border-subtle bg-surface-2 p-4">
                          <span className="material-symbols-outlined text-[18px] text-brand-500">science</span>
                          <p className="text-sm text-text-muted">
                            HydraROUTER creates the connection first, then tests it with <code className="text-text-main">POST /api/providers/&lt;id&gt;/test</code>.
                          </p>
                        </div>
                        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row">
                          <Button type="button" variant="ghost" icon="arrow_back" onClick={goBack} className="sm:flex-1">
                            Back
                          </Button>
                          <Button type="submit" loading={submitting} fullWidth className="sm:flex-1">
                            {submitting ? "Creating and verifying…" : "Create & verify"}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col gap-4" aria-live="polite">
                        <div className="flex items-start gap-3 rounded-xl border border-green-500/30 bg-green-500/10 p-4">
                          <span className="material-symbols-outlined mt-0.5 text-[20px] text-green-600">check_circle</span>
                          <div>
                            <p className="font-semibold text-text-main">Connection created</p>
                            <p className="mt-0.5 text-sm text-text-muted">
                              The {selectedProvider?.name || formData.provider} connection was created successfully and remains active.
                            </p>
                          </div>
                        </div>

                        {submitting ? (
                          <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-2 p-4 text-sm text-text-muted">
                            <span className="material-symbols-outlined animate-spin text-[18px] text-brand-500">progress_activity</span>
                            Verifying the new connection…
                          </div>
                        ) : testResult ? (
                          <div
                            role={testResult.status === "failure" ? "alert" : "status"}
                            className={cn(
                              "flex items-start gap-3 rounded-xl border p-4",
                              testResult.status === "success"
                                ? "border-green-500/30 bg-green-500/10"
                                : "border-red-500/30 bg-red-500/10",
                            )}
                          >
                            <span className={cn("material-symbols-outlined mt-0.5 text-[20px]", testResult.status === "success" ? "text-green-600" : "text-red-500")}>
                              {testResult.status === "success" ? "task_alt" : "error"}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-semibold text-text-main">Verification {testResult.status === "success" ? "passed" : "failed"}</p>
                                <StatusBadge
                                  status={testResult.status === "success" ? "ready" : "error"}
                                  label={testResult.status === "success" ? "Success" : "Failure"}
                                />
                              </div>
                              <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                                <div>
                                  <dt className="text-text-muted">Round-trip latency</dt>
                                  <dd className="mt-0.5 font-medium text-text-main">
                                    {testResult.latency == null ? "Not available" : `${testResult.latency} ms`}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-text-muted">Error</dt>
                                  <dd className="mt-0.5 break-words font-medium text-text-main">
                                    {testResult.error || "None"}
                                  </dd>
                                </div>
                              </dl>
                              {testResult.status === "failure" && (
                                <p className="mt-3 text-sm text-text-muted">
                                  The connection was created, but the verification failed. It was not removed.
                                </p>
                              )}
                            </div>
                          </div>
                        ) : null}

                        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row">
                          {testResult?.status === "failure" && (
                            <Link href={`${providerDetailsUrl}?tab=connections`} className="sm:flex-1">
                              <Button type="button" variant="secondary" fullWidth icon="link">
                                Open connections
                              </Button>
                            </Link>
                          )}
                          <Link href={`${providerDetailsUrl}?tab=models`} className="sm:flex-1">
                            <Button type="button" variant="secondary" fullWidth icon="model_training">
                              Manage models
                            </Button>
                          </Link>
                          <Link href="/dashboard/providers" className="sm:flex-1">
                            <Button type="button" variant="ghost" fullWidth icon="hub">
                              Providers
                            </Button>
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>
                </Card>
              )}
            </motion.div>
          </AnimatePresence>
        </form>
      </div>
    </div>
  );
}

function StepTitle({ number, title, description }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-sm font-bold text-brand-500">
        {number}
      </span>
      <div>
        <h2 className="text-base font-semibold text-text-main">{title}</h2>
        <p className="text-xs text-text-muted">{description}</p>
      </div>
    </div>
  );
}

function StepActions({ onBack, onNext, nextLabel, backDisabled = false }) {
  return (
    <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
      <Button type="button" variant="ghost" icon="arrow_back" onClick={onBack} disabled={backDisabled}>
        Back
      </Button>
      <Button type="button" iconRight="arrow_forward" onClick={onNext}>
        {nextLabel}
      </Button>
    </div>
  );
}

function ReviewRow({ label, value }) {
  return (
    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="break-all text-sm font-medium text-text-main sm:text-right">{value}</dd>
    </div>
  );
}
