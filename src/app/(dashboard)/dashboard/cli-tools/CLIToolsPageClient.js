"use client";

import { useState, useEffect } from "react";
import { CardSkeleton, PageHeader, PageTabs, StatTileCard } from "@/shared/components";
import { CLI_TOOLS } from "@/shared/constants/cliTools";
import ToolSummaryCard from "./components/ToolSummaryCard";

const ALL_STATUSES_URL = "/api/cli-tools/all-statuses";

export default function CLIToolsPageClient({ machineId }) {
  const [loading, setLoading] = useState(true);
  const [toolStatuses, setToolStatuses] = useState({});
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetch(ALL_STATUSES_URL);
        if (res.ok && mounted) setToolStatuses(await res.json());
      } catch (error) {
        console.log("Error fetching tool statuses:", error);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  const regularTools = Object.entries(CLI_TOOLS);
  const statuses = regularTools.map(([id]) => toolStatuses[id]).filter(Boolean);
  const installed = statuses.filter((s) => s.installed).length;
  const connected = statuses.filter((s) => s.hasHydraROUTER).length;
  const notInstalled = regularTools.length - installed;

  const filteredRegularTools = regularTools.filter(([id]) => {
    const status = toolStatuses[id];
    if (filter === "connected") return status?.hasHydraROUTER;
    if (filter === "installed") return status?.installed;
    if (filter === "uninstalled") return !status?.installed;
    return true;
  });

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-1 sm:px-0">
      <PageHeader
        title="CLI Tools"
        description="Connect developer tools to your local HydraROUTER endpoint"
        icon="terminal"
      />
      {/* Ground status — Adminty widget-card-1 strip */}
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
        <StatTileCard
          label="CLI Tools"
          value={regularTools.length}
          icon="build_circle"
          chipIcon="construction"
          color="info"
        />
        <StatTileCard
          label="Connected"
          value={connected}
          icon="link"
          chipIcon="integration_instructions"
          color="success"
        />
        <StatTileCard
          label="Installed"
          value={`${installed} / ${regularTools.length}`}
          icon="check_circle"
          chipIcon="task_alt"
          color="primary"
        />
        <StatTileCard
          label="Not installed"
          value={notInstalled}
          icon="download"
          chipIcon="downloading"
          color="warning"
        />
      </div>

      <PageTabs
        value={filter}
        onChange={setFilter}
        ariaLabel="Filter CLI tools"
        tabs={[
          { id: "all", label: "All Tools", icon: "apps" },
          { id: "connected", label: "Connected", icon: "link" },
          { id: "installed", label: "Installed", icon: "check_circle" },
          { id: "uninstalled", label: "Needs Setup", icon: "download" },
        ]}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {filteredRegularTools.map(([toolId, tool]) => (
          <ToolSummaryCard key={toolId} toolId={toolId} tool={tool} status={toolStatuses[toolId]} />
        ))}
      </div>

    </div>
  );
}
