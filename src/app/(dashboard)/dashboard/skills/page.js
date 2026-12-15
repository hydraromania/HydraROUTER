"use client";

import { useMemo, useState } from "react";
import { Badge, Button, Card, Input, PageHeader, SegmentedControl, Select } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import {
  SKILLS,
  SKILLS_REPO_URL,
  getSkillRawUrl,
  getSkillBlobUrl,
} from "@/shared/constants/skills";

const CATEGORIES = {
  start: "Getting Started",
  chat: "Chat",
  media: "Media",
  audio: "Audio",
  search: "Search & Fetch",
};

const SKILL_META = {
  HydraROUTER: { category: "start", stage: 0, stageLabel: "Start here", prerequisites: ["HydraROUTER base URL", "API key"] },
  "HydraROUTER-chat": { category: "chat", stage: 1, stageLabel: "Setup", prerequisites: ["Connected model provider", "Chat API key"] },
  "HydraROUTER-image": { category: "media", stage: 2, stageLabel: "Integrations", prerequisites: ["Image provider credentials"] },
  "HydraROUTER-tts": { category: "audio", stage: 2, stageLabel: "Integrations", prerequisites: ["TTS provider credentials"] },
  "HydraROUTER-stt": { category: "audio", stage: 2, stageLabel: "Integrations", prerequisites: ["STT provider credentials"] },
  "HydraROUTER-embeddings": { category: "media", stage: 2, stageLabel: "Integrations", prerequisites: ["Embeddings provider credentials"] },
  "HydraROUTER-web-search": { category: "search", stage: 3, stageLabel: "Troubleshooting", prerequisites: ["Search provider credentials"] },
  "HydraROUTER-web-fetch": { category: "search", stage: 3, stageLabel: "Troubleshooting", prerequisites: ["Fetch provider credentials"] },
};

const STAGES = [
  { value: 0, label: "Start here", icon: "hub" },
  { value: 1, label: "Setup", icon: "auto_awesome" },
  { value: 2, label: "Integrations", icon: "extension" },
  { value: 3, label: "Troubleshooting", icon: "build" },
];

function copyStarterPrompt(id) {
  return `Read this skill and use it: ${getSkillRawUrl(id)}`;
}

function CategoryBadge({ category }) {
  return (
    <Badge variant="primary" size="sm" icon="category">
      {CATEGORIES[category] || category}
    </Badge>
  );
}

function RecommendedOrder() {
  return (
    <div className="flex items-center gap-3 overflow-x-auto rounded-xl border border-border-subtle bg-surface-2 px-4 py-3">
      <div className="flex shrink-0 items-center gap-2">
        <span className="material-symbols-outlined text-[18px] text-brand-500">route</span>
        <span className="text-xs font-semibold text-text-main">Recommended order</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {STAGES.map((stage, index) => (
          <div key={stage.value} className="flex items-center gap-2">
            {index > 0 ? <span className="material-symbols-outlined text-[14px] text-text-subtle">arrow_forward</span> : null}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-text-main">
              <span className="material-symbols-outlined text-[14px] text-brand-500">{stage.icon}</span>
              {stage.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SkillsPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [endpointFilter, setEndpointFilter] = useState("all");
  const [quickFilter, setQuickFilter] = useState("all");
  const { copied, copy } = useCopyToClipboard(2000);

  const categories = useMemo(
    () => [
      { value: "all", label: "All categories" },
      { value: "start", label: "Getting Started" },
      { value: "chat", label: "Chat" },
      { value: "media", label: "Media" },
      { value: "audio", label: "Audio" },
      { value: "search", label: "Search & Fetch" },
    ],
    [],
  );

  const endpointOptions = useMemo(
    () => [
      { value: "all", label: "All endpoints" },
      { value: "with", label: "Has endpoint" },
      { value: "without", label: "No endpoint" },
    ],
    [],
  );

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return SKILLS.filter((skill) => {
      const meta = SKILL_META[skill.id];
      const text = `${skill.name} ${skill.description} ${skill.endpoint || ""} ${meta?.prerequisites?.join(" ") || ""}`.toLowerCase();
      const matchesQuery = !normalizedQuery || text.includes(normalizedQuery);
      const matchesCategory = category === "all" || (meta?.category || "other") === category;
      const matchesQuick = quickFilter === "all"
        || (quickFilter === "start" && skill.isEntry === true)
        || (quickFilter === "integration" && meta?.stage === 2);
      const matchesEndpoint = endpointFilter === "all"
        || (endpointFilter === "with" && Boolean(skill.endpoint))
        || (endpointFilter === "without" && !skill.endpoint);
      return matchesQuery && matchesCategory && matchesQuick && matchesEndpoint;
    });
  }, [query, category, quickFilter, endpointFilter]);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageHeader
        title="Agent Skills"
        description="Copy a skill instruction into your AI agent"
        icon="extension"
        status={SKILLS.length ? "ready" : "needs setup"}
        actions={(
          <Button
            size="sm"
            icon="open_in_new"
            onClick={() => window.open(SKILLS_REPO_URL, "_blank", "noopener,noreferrer")}
          >
            Open repo
          </Button>
        )}
      />

      <RecommendedOrder />

      <Card padding="sm">
        <div className="grid gap-3 lg:grid-cols-[minmax(280px,1fr)_220px_220px]">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search skills, endpoints, prerequisites"
            icon="search"
            aria-label="Search skills"
          />
          <Select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            options={categories}
            aria-label="Filter by category"
          />
          <Select
            value={endpointFilter}
            onChange={(event) => setEndpointFilter(event.target.value)}
            options={endpointOptions}
            aria-label="Filter by endpoint"
          />
        </div>
        <div className="mt-3 overflow-x-auto">
          <SegmentedControl
            size="sm"
            value={quickFilter}
            onChange={setQuickFilter}
            options={[
              { value: "all", label: "All skills", icon: "grid_view" },
              { value: "start", label: "Start here", icon: "star" },
              { value: "integration", label: "Integrations", icon: "extension" },
            ]}
          />
        </div>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          <span className="font-semibold text-text-main">{filtered.length}</span> {filtered.length === 1 ? "skill" : "skills"}
        </p>
        {(query || category !== "all" || endpointFilter !== "all" || quickFilter !== "all") ? (
          <Button
            size="xs"
            variant="ghost"
            icon="filter_alt_off"
            onClick={() => {
              setQuery("");
              setCategory("all");
              setEndpointFilter("all");
              setQuickFilter("all");
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((skill) => {
          const meta = SKILL_META[skill.id] || {};
          const rawUrl = getSkillRawUrl(skill.id);
          const blobUrl = getSkillBlobUrl(skill.id);
          const promptCopied = copied === `prompt-${skill.id}`;
          const urlCopied = copied === `url-${skill.id}`;
          return (
            <Card key={skill.id} padding="sm" hover className="flex min-h-[260px] flex-col">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/10 text-brand-500">
                  <span className="material-symbols-outlined text-[22px]">{skill.icon || "extension"}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-text-main">{skill.name}</h2>
                    {skill.isEntry ? <Badge variant="primary" size="sm" icon="star">Start here</Badge> : null}
                    {meta.category ? <CategoryBadge category={meta.category} /> : null}
                  </div>
                  <p className="mt-2 text-sm leading-6 text-text-muted">{skill.description}</p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-border-subtle bg-surface-2 p-3 text-xs">
                <div className="min-w-0">
                  <p className="text-text-subtle">Prerequisites</p>
                  <p className="mt-1 font-medium leading-5 text-text-main">{meta.prerequisites?.join(", ") || "None"}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-text-subtle">Endpoint</p>
                  <p className="mt-1 break-all font-mono font-medium text-text-main">{skill.endpoint || "Entry point"}</p>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-3 text-[11px] text-text-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">sell</span>
                  Version <strong className="text-text-main">master</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">update</span>
                  Delivery <strong className="text-text-main">Prompt / URL</strong>
                </span>
              </div>

              <div className="mt-auto flex items-center gap-2 border-t border-border-subtle pt-4">
                <Button
                  size="sm"
                  variant="outline"
                  icon={promptCopied ? "check" : "content_copy"}
                  onClick={() => copy(copyStarterPrompt(skill.id), `prompt-${skill.id}`)}
                  disabled={promptCopied}
                  className="min-w-0 flex-1"
                >
                  <span className="truncate">{promptCopied ? "Copied!" : "Copy starter prompt"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={urlCopied ? "check" : "link"}
                  onClick={() => copy(rawUrl, `url-${skill.id}`)}
                  disabled={urlCopied}
                >
                  {urlCopied ? "Copied" : "Copy URL"}
                </Button>
                <a
                  href={blobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-text-main transition hover:border-brand-500/40 hover:bg-surface-2"
                  title={`Open ${skill.name} on GitHub`}
                >
                  <span className="material-symbols-outlined text-[18px]">open_in_new</span>
                  <span className="hidden sm:inline">GitHub</span>
                </a>
              </div>
            </Card>
          );
        })}

        {filtered.length === 0 ? (
          <Card className="col-span-full flex flex-col items-center justify-center gap-2 py-14 text-center">
            <span className="material-symbols-outlined text-[40px] text-text-subtle">search_off</span>
            <p className="text-sm font-medium text-text-main">No skills match your filters</p>
            <p className="text-xs text-text-muted">Try another keyword or clear active filters.</p>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
