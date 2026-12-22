"use client";

import PropTypes from "prop-types";
import { Modal, Badge } from "@/shared/components";

export function BatchTestModal({ results, onClose }) {
  if (!results) return null;

  const { mode, providerId, summary, testedAt, error, results: items } = results;

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={error ? "Batch Test Error" : `Batch Test Results (${mode === "provider" ? providerId : mode})`}
      size="lg"
    >
      <div className="space-y-4">
        {error ? (
          <div className="rounded-lg bg-danger/10 p-4 text-sm text-danger">{error}</div>
        ) : (
          <>
            {summary && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 p-3 text-xs">
                <div>
                  <span className="font-semibold text-text-main">Tested: </span>
                  <span className="text-text-muted">{new Date(testedAt).toLocaleTimeString()}</span>
                </div>
                <div className="flex gap-2">
                  <Badge variant="success" size="sm">Passed: {summary.passed}</Badge>
                  <Badge variant={summary.failed > 0 ? "error" : "default"} size="sm">Failed: {summary.failed}</Badge>
                  <Badge variant="default" size="sm">Total: {summary.total}</Badge>
                </div>
              </div>
            )}

            <div className="max-h-96 space-y-2 overflow-y-auto custom-scrollbar">
              {Array.isArray(items) && items.map((res, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between rounded-lg border border-border bg-surface p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-text-main">{res.connectionName}</span>
                      <span className="text-[10px] text-text-muted">({res.provider})</span>
                    </div>
                    {res.error && (
                      <p className="mt-0.5 truncate text-[11px] text-danger">{res.error}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {res.latencyMs > 0 && (
                      <span className="font-mono text-text-muted">{res.latencyMs}ms</span>
                    )}
                    <Badge variant={res.valid ? "success" : "error"} size="sm">
                      {res.valid ? "OK" : "FAIL"}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

BatchTestModal.propTypes = {
  results: PropTypes.object,
  onClose: PropTypes.func.isRequired,
};
