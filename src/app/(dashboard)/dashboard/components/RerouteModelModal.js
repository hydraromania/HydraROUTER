"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Modal, Button, Badge } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { parseSearchQuery, matchesSearch } from "@/shared/utils/modelSearchFilter";

function formatElapsed(request, now) {
  if (!request?.startTime) return "0s";
  const end = request.endTime || now || Date.now();
  return `${Math.max(0, Math.floor((end - request.startTime) / 1000))}s`;
}

function normalizeProviders(providers) {
  return Object.entries(providers || {})
    .map(([id, value]) => {
      if (Array.isArray(value)) {
        return {
          id,
          alias: id,
          name: id,
          color: null,
          textIcon: id.slice(0, 2).toUpperCase(),
          models: value.map((modelId) => ({
            id: modelId,
            name: modelId,
            value: `${id}/${modelId}`,
          })),
        };
      }
      return {
        id,
        alias: value?.alias || id,
        name: value?.name || id,
        color: value?.color || null,
        textIcon: value?.textIcon || id.slice(0, 2).toUpperCase(),
        models: Array.isArray(value?.models) ? value.models : [],
      };
    })
    .filter((provider) => provider.models.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "ro"));
}

export default function RerouteModelModal({
  isOpen,
  onClose,
  onReload,
  request,
  requestModelLabel,
  now,
  providers,
  loading,
  rerouting,
  selectedTarget,
  onSelectTarget,
  onConfirm,
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const groups = useMemo(() => normalizeProviders(providers), [providers]);
  const parsedQuery = useMemo(() => parseSearchQuery(query), [query]);
  const hasQuery = query.trim().length > 0;

  const filteredGroups = useMemo(() => {
    if (!hasQuery) return groups;
    return groups
      .map((group) => {
        const providerMatches = matchesSearch(group.name, parsedQuery)
          || matchesSearch(group.alias, parsedQuery)
          || matchesSearch(group.id, parsedQuery);
        const models = providerMatches
          ? group.models
          : group.models.filter((model) => matchesSearch(model.name, parsedQuery) || matchesSearch(model.id, parsedQuery));
        return { ...group, models };
      })
      .filter((group) => group.models.length > 0);
  }, [groups, hasQuery, parsedQuery]);

  const totalModels = useMemo(() => groups.reduce((sum, group) => sum + group.models.length, 0), [groups]);
  const selectedModel = useMemo(
    () => groups.flatMap((group) => group.models).find((model) => model.value === selectedTarget) || null,
    [groups, selectedTarget]
  );
  const currentValue = request ? `${request.provider}/${request.providerModel}` : "";
  const selectedProvider = selectedModel
    ? groups.find((group) => group.models.some((model) => model.value === selectedTarget))
    : null;
  const hasCommittedStream = !!request?.hasStreamStarted;
  const isThinking = request?.status === "active" && request?.isThinking;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Redirecționare model"
      size="full"
      className="max-w-5xl!"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={rerouting}>
            Anulează
          </Button>
          <Button
            variant="primary"
            icon="swap_horiz"
            loading={rerouting}
            disabled={!selectedTarget || loading || rerouting}
            onClick={onConfirm}
          >
            {rerouting ? "Se redirecționează..." : "Redirecționează acum"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-xl border border-border-subtle bg-surface-2/60 p-4">
          <div className="pointer-events-none absolute -right-8 -top-10 size-32 rounded-full bg-brand-500/10 blur-2xl" />
          <div className="relative flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-primary">
              <span className="material-symbols-outlined text-[22px]">swap_horiz</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] uppercase tracking-wider text-text-muted">Cerere selectată</div>
              <div className="mt-0.5 truncate font-mono text-sm font-semibold text-text-main">
                {requestModelLabel || "—"}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-muted">
                {request?.provider && (
                  <span className="inline-flex items-center gap-1.5">
                    <ProviderIcon providerId={request.provider} size={14} className="rounded-[4px]" fallbackText={request.provider.slice(0, 2).toUpperCase()} />
                    <span>{request.provider}</span>
                  </span>
                )}
                <span className="font-mono">{formatElapsed(request, now)}</span>
                <span className={cn("inline-flex items-center gap-1", isThinking ? "text-amber-500" : hasCommittedStream ? "text-emerald-500" : "text-text-muted")}>
                  <span className={cn("size-1.5 rounded-full", isThinking ? "bg-amber-500 animate-pulse" : hasCommittedStream ? "bg-emerald-500" : "bg-text-muted/50")} />
                  {isThinking ? "În gândire" : hasCommittedStream ? "Stream activ" : "În așteptare"}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-blue-500/25 bg-blue-500/[0.07] px-3 py-2.5 text-xs text-text-muted">
          <span className="material-symbols-outlined mt-0.5 shrink-0 text-[16px] text-blue-500">info</span>
          <p className="leading-relaxed">
            {hasCommittedStream || isThinking
              ? "Răspunsul a fost deja preluat de client, deci modelul nu poate fi schimbat în mijlocul stream-ului. Cererea curentă va fi oprită imediat, iar următoarea încercare a clientului pentru același model va folosi modelul selectat (valabil 2 minute)."
              : "Cererea nu a trimis încă date către client. Redirecționarea poate comuta transparent pe modelul selectat."}
          </p>
        </div>

        <div className="grid items-stretch gap-2 rounded-xl border border-border-subtle bg-surface-2/40 p-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
          <div className="min-w-0 rounded-lg bg-surface px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-text-muted">Curent</div>
            <div className="mt-0.5 truncate font-mono text-xs text-text-main" title={requestModelLabel}>
              {requestModelLabel || "—"}
            </div>
          </div>
          <span className="material-symbols-outlined justify-self-center text-[20px] text-text-muted">arrow_forward</span>
          <div className={cn("min-w-0 rounded-lg border px-3 py-2 transition-colors", selectedModel ? "border-brand-500/40 bg-brand-500/10" : "border-dashed border-border bg-surface")}>
            <div className="text-[10px] uppercase tracking-wider text-text-muted">Țintă</div>
            {selectedModel ? (
              <div className="mt-0.5 flex items-center gap-2">
                {selectedProvider && (
                  <ProviderIcon
                    providerId={selectedProvider.id}
                    size={16}
                    className="shrink-0"
                    fallbackText={selectedProvider.textIcon}
                    fallbackColor={selectedProvider.color}
                  />
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-text-main">{selectedModel.name}</div>
                  <div className="truncate font-mono text-[10px] text-text-muted">{selectedModel.value}</div>
                </div>
              </div>
            ) : (
              <div className="mt-0.5 text-xs text-text-muted">Selectează un model</div>
            )}
          </div>
        </div>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((index) => (
              <div key={index} className="animate-pulse space-y-2 rounded-xl border border-border-subtle p-3">
                <div className="h-4 w-40 rounded bg-surface-2" />
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {[0, 1, 2].map((chip) => (
                    <div key={chip} className="h-11 rounded-lg bg-surface-2" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-10 text-center">
            <span className="material-symbols-outlined text-[36px] text-text-muted/40">dns</span>
            <p className="mt-2 text-sm text-text-muted">Niciun furnizor activ cu modele de chat disponibile.</p>
            {onReload && (
              <Button variant="secondary" size="sm" icon="refresh" className="mt-3" onClick={onReload}>
                Reîncarcă lista
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="relative">
              <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-muted">search</span>
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Caută furnizor sau model (ex: claude, gpt, -haiku)..."
                className="w-full rounded-xl border border-border bg-surface py-2.5 pl-10 pr-10 text-sm text-text-main placeholder:text-text-muted/70 focus:border-brand-500/50 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main"
                  title="Șterge căutarea"
                >
                  <span className="material-symbols-outlined text-[16px] leading-none">close</span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-between px-1 text-[11px] text-text-muted">
              <span>
                {hasQuery
                  ? `${filteredGroups.reduce((sum, group) => sum + group.models.length, 0)} din ${totalModels} modele`
                  : `${totalModels} modele în ${groups.length} furnizori activi`}
              </span>
              <span className="hidden sm:inline">Click pe un model pentru selecție</span>
            </div>

            <div className="max-h-[42vh] space-y-4 overflow-y-auto pr-1 custom-scrollbar">
              {filteredGroups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-text-muted">
                  Niciun model nu corespunde căutării „{query}”.
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <section key={group.id}>
                    <div className="sticky top-0 z-10 mb-2 flex items-center gap-2 rounded-lg bg-surface/95 py-1.5 backdrop-blur">
                      <ProviderIcon
                        providerId={group.id}
                        size={20}
                        className="shrink-0 rounded-[5px]"
                        fallbackText={group.textIcon}
                        fallbackColor={group.color}
                      />
                      <span className="text-xs font-semibold text-text-main">{group.name}</span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-text-muted">{group.alias}</span>
                      <Badge variant="secondary" size="sm" className="ml-auto">{group.models.length}</Badge>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {group.models.map((model) => {
                        const isSelected = model.value === selectedTarget;
                        const isCurrent = model.value === currentValue;
                        return (
                          <button
                            key={model.value}
                            type="button"
                            onClick={() => onSelectTarget(model.value)}
                            className={cn(
                              "group flex min-h-[52px] flex-col justify-center gap-0.5 rounded-lg border px-3 py-2 text-left transition-all duration-150",
                              isSelected
                                ? "border-brand-500 bg-brand-500/10 shadow-[0_0_0_1px_var(--color-brand-500)]"
                                : "border-border-subtle bg-surface-2/50 hover:border-brand-500/40 hover:bg-surface-2"
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={cn("truncate text-xs font-semibold", isSelected ? "text-primary" : "text-text-main")}>
                                {model.name}
                              </span>
                              {isCurrent && <Badge variant="secondary" size="sm">curent</Badge>}
                              <span className={cn("material-symbols-outlined ml-auto shrink-0 text-[16px]", isSelected ? "text-primary" : "text-text-muted/0 group-hover:text-text-muted")}>
                                {isSelected ? "check_circle" : "circle"}
                              </span>
                            </span>
                            <span className="truncate font-mono text-[10px] text-text-muted" title={model.value}>{model.id}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

RerouteModelModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onReload: PropTypes.func,
  request: PropTypes.object,
  requestModelLabel: PropTypes.string,
  now: PropTypes.number,
  providers: PropTypes.object,
  loading: PropTypes.bool,
  rerouting: PropTypes.bool,
  selectedTarget: PropTypes.string,
  onSelectTarget: PropTypes.func.isRequired,
  onConfirm: PropTypes.func.isRequired,
};
