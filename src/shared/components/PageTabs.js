"use client";

import { useId, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/shared/utils/cn";

export default function PageTabs({ tabs = [], value, onChange, ariaLabel = "Page sections", className, id }) {
  const generatedId = useId();
  const tablistId = id || generatedId;
  const reduceMotion = useReducedMotion();
  const refs = useRef([]);
  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.id === value));

  const focusTab = (index) => {
    const next = (index + tabs.length) % tabs.length;
    const tab = tabs[next];
    if (!tab || tab.disabled) return;
    onChange(tab.id);
    refs.current[next]?.focus();
  };

  return (
    <div className={cn("page-tabs", className)} role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab, index) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(element) => { refs.current[index] = element; }}
            type="button"
            role="tab"
            id={`${tablistId}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={tab.panelId || undefined}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") { event.preventDefault(); focusTab(activeIndex + 1); }
              if (event.key === "ArrowLeft") { event.preventDefault(); focusTab(activeIndex - 1); }
              if (event.key === "Home") { event.preventDefault(); focusTab(0); }
              if (event.key === "End") { event.preventDefault(); focusTab(tabs.length - 1); }
            }}
            className={cn("page-tab", selected && "is-active")}
          >
            {selected ? (
              <motion.span
                layoutId={`${tablistId}-active-tab`}
                className="page-tab-active-bg"
                transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }}
                aria-hidden="true"
              />
            ) : null}
            <span className="page-tab-content">
              {tab.icon ? <span className="material-symbols-outlined" aria-hidden="true">{tab.icon}</span> : null}
              <span>{tab.label}</span>
              {tab.count !== undefined ? <span className="page-tab-count">{tab.count}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
