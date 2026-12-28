"use client";

/**
 * ModelPickerModal — model picker for basic-chat, styled after the live-request
 * redirect modal (RerouteModelModal): search, provider groups, clickable model
 * cards. Availability badges (cooldown/unavailable) are shown only for models
 * of active providers — groups passed in are already active-only.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Modal } from "@/shared/components";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { cn } from "@/shared/utils/cn";
import { parseSearchQuery, matchesSearch } from "@/shared/utils/modelSearchFilter";
import { buildAvailabilityMap, statusForModel } from "./modelAvailability";

const STATUS_STYLE = {
  cooldown: { icon: "schedule", className: "bg-amber-500/10 text-amber-500" },
  unavailable: { icon: "error", className: "bg-red-500/10 text-red-500" },
};

export default function ModelPickerModal({ isOpen, onClose, groups, availability, currentModelId, onSelect }) {
  const [query, setQuery] = useState("");
  const searchRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  const close = () => {
    setQuery("");
    onClose();
  };

  // Availability keys only for active providers; inactive ones never render a badge.
  const statusMap = useMemo(() => buildAvailabilityMap(groups, availability), [groups, availability]);

  const statusFor = (model) => statusForModel(model, statusMap);

  const parsedQuery = useMemo(() => parseSearchQuery(query), [query]);
  const hasQuery = query.trim().length > 0;

  const filteredGroups = useMemo(() => {
    if (!hasQuery) return groups;
    return groups
      .map((group) => {
        const providerMatches = matchesSearch(group.providerName, parsedQuery)
          || matchesSearch(group.providerId, parsedQuery);
        const models = providerMatches
          ? group.models
          : group.models.filter((model) => matchesSearch(model.name, parsedQuery) || matchesSearch(model.id, parsedQuery));
        return { ...group, models };
      })
      .filter((group) => group.models.length > 0);
  }, [groups, hasQuery, parsedQuery]);

  const totalModels = useMemo(() => groups.reduce((sum, group) => sum + group.models.length, 0), [groups]);
  const visibleModels = filteredGroups.reduce((sum, group) => sum + group.models.length, 0);

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Select model"
      size="full"
      className="max-w-3xl!"
      footer={
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-muted">search</span>
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search provider or model (e.g. claude, gpt, -haiku)..."
            className="w-full rounded-xl border border-border bg-surface py-2.5 pl-10 pr-10 text-sm text-text-main placeholder:text-text-muted/70 focus:border-brand-500/50 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted transition-colors hover:bg-surface-2 hover:text-text-main"
              title="Clear search"
            >
              <span className="material-symbols-outlined text-[16px] leading-none">close</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-1 text-[11px] text-text-muted">
          <span>
            {hasQuery
              ? `${visibleModels} of ${totalModels} models`
              : `${totalModels} models in ${groups.length} active providers`}
          </span>
          <span className="hidden sm:inline">Click a model to select it</span>
        </div>

        {groups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-10 text-center">
            <span className="material-symbols-outlined text-[36px] text-text-muted/40">dns</span>
            <p className="mt-2 text-sm text-text-muted">No active providers with models available.</p>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-text-muted">
            No models match “{query}”.
          </div>
        ) : (
          <div className="max-h-[52vh] space-y-4 overflow-y-auto pr-1 custom-scrollbar">
            {filteredGroups.map((group) => (
              <section key={group.providerId}>
                <div className="sticky top-0 z-10 mb-2 flex items-center gap-2 rounded-lg bg-surface/95 py-1.5 backdrop-blur">
                  <ProviderIcon
                    providerId={group.providerId}
                    size={20}
                    className="shrink-0 rounded-[5px]"
                    fallbackText={group.providerId.slice(0, 2).toUpperCase()}
                  />
                  <span className="text-xs font-semibold text-text-main">{group.providerName}</span>
                  <Badge variant="secondary" size="sm" className="ml-auto">{group.models.length}</Badge>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {group.models.map((model) => {
                    const isSelected = model.id === currentModelId;
                    const status = statusFor(model);
                    const statusStyle = status ? STATUS_STYLE[status.status] : null;
                    return (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => onSelect(model.id)}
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
                          {isSelected && <Badge variant="secondary" size="sm">current</Badge>}
                          {statusStyle && (
                            <span
                              className={cn(
                                "inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
                                statusStyle.className
                              )}
                              title={status.until ? `Unavailable until ${new Date(status.until).toLocaleString()}` : status.status}
                            >
                              <span className="material-symbols-outlined text-[10px]">{statusStyle.icon}</span>
                              {status.status}
                            </span>
                          )}
                          <span className={cn("material-symbols-outlined ml-auto shrink-0 text-[16px]", isSelected ? "text-primary" : "text-text-muted/0 group-hover:text-text-muted")}>
                            {isSelected ? "check_circle" : "circle"}
                          </span>
                        </span>
                        <span className="truncate font-mono text-[10px] text-text-muted" title={model.id}>{model.id}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

ModelPickerModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  groups: PropTypes.array.isRequired,
  availability: PropTypes.array,
  currentModelId: PropTypes.string,
  onSelect: PropTypes.func.isRequired,
};