"use client";

import { Fragment } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/shared/utils/cn";

function resolveRowKey(row, index, rowKey) {
  if (typeof rowKey === "function") return rowKey(row, index);
  return row?.[rowKey] ?? index;
}

export default function DataTable({
  columns = [],
  rows = [],
  rowKey = "id",
  caption,
  loading = false,
  emptyIcon = "inbox",
  emptyTitle = "No data yet",
  emptyDescription = "There is nothing to display for the current selection.",
  emptyAction,
  selectedRowKey,
  onRowClick,
  renderExpanded,
  expandedRowKey,
  className,
  rowClassName,
}) {
  const reduceMotion = useReducedMotion();
  const clickable = typeof onRowClick === "function";

  if (loading) {
    return (
      <div className={cn("data-table-shell", className)} aria-busy="true" aria-label="Loading table data">
        <div className="data-table-loading">
          {[0, 1, 2, 3].map((item) => <span key={item} />)}
        </div>
      </div>
    );
  }

  if (!rows.length) {
    return (
      <div className={cn("data-table-shell", className)}>
        <div className="data-table-empty">
          <span className="material-symbols-outlined" aria-hidden="true">{emptyIcon}</span>
          <p className="data-table-empty-title">{emptyTitle}</p>
          <p className="data-table-empty-description">{emptyDescription}</p>
          {emptyAction ? <div className="mt-4">{emptyAction}</div> : null}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("data-table-shell", className)}>
      <div className="hidden overflow-x-auto md:block">
        <table className="data-table">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cn(column.headerClassName, column.className)}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <AnimatePresence initial={false}>
              {rows.map((row, index) => {
                const key = resolveRowKey(row, index, rowKey);
                const selected = selectedRowKey !== undefined && selectedRowKey === key;
                const expanded = expandedRowKey !== undefined && expandedRowKey === key;
                return (
                  <Fragment key={key}>
                  <motion.tr
                    key={`${key}-main`}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.14 }}
                    className={cn(
                      clickable && "is-clickable",
                      selected && "is-selected",
                      expanded && "is-expanded",
                      typeof rowClassName === "function" ? rowClassName(row, index) : rowClassName,
                    )}
                    onClick={onRowClick ? () => onRowClick(row, index) : undefined}
                    onKeyDown={onRowClick ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onRowClick(row, index);
                      }
                    } : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                  >
                    {columns.map((column) => (
                      <td key={column.key} className={cn(column.className)} data-label={column.mobileLabel || column.label}>
                        {column.render ? column.render(row, index) : row?.[column.key] ?? "—"}
                      </td>
                    ))}
                  </motion.tr>
                  {renderExpanded && expanded ? (
                    <motion.tr
                      key={`${key}-expanded`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="data-table-expanded-row"
                    >
                      <td colSpan={columns.length}>{renderExpanded(row, index)}</td>
                    </motion.tr>
                  ) : null}
                  </Fragment>
                );
              })}
            </AnimatePresence>
          </tbody>
        </table>
      </div>

      <div className="data-table-mobile md:hidden">
        {rows.map((row, index) => {
          const key = resolveRowKey(row, index, rowKey);
          const selected = selectedRowKey !== undefined && selectedRowKey === key;
          const expanded = expandedRowKey !== undefined && expandedRowKey === key;
          const visibleColumns = columns.filter((column) => column.mobile !== false);
          return (
            <article
              key={key}
              className={cn("data-table-mobile-row", selected && "is-selected", expanded && "is-expanded", clickable && "is-clickable")}
              onClick={onRowClick ? () => onRowClick(row, index) : undefined}
              onKeyDown={onRowClick ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onRowClick(row, index);
                }
              } : undefined}
              tabIndex={onRowClick ? 0 : undefined}
            >
              {visibleColumns.map((column, columnIndex) => (
                <div key={column.key} className={cn("data-table-mobile-cell", columnIndex === 0 && "is-primary", column.mobileClassName)}>
                  <span className="data-table-mobile-label">{column.mobileLabel || column.label}</span>
                  <div className="data-table-mobile-value">{column.render ? column.render(row, index) : row?.[column.key] ?? "—"}</div>
                </div>
              ))}
              {renderExpanded && expanded ? <div className="data-table-mobile-expanded">{renderExpanded(row, index)}</div> : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
