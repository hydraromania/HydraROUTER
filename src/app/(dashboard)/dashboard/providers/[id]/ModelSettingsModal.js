"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Card, Input, Modal, Toggle, Badge } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

// Per-model user settings stored under settings.modelSettings[key], key = "provider/model".
// Supported fields: thinkingEnabled (bool), timeout (ms, number), vision (bool), embedding (bool).
export default function ModelSettingsModal({ modelKey, isOpen, onClose, initial = {} }) {
  const notify = useNotificationStore();
  const [values, setValues] = useState({
    thinkingEnabled: initial.thinkingEnabled ?? true,
    timeout: initial.timeout ?? "",
    vision: initial.vision ?? false,
    embedding: initial.embedding ?? false,
  });
  const [saving, setSaving] = useState(false);

  const [provider, model] = modelKey ? modelKey.split("/") : ["", ""];
  const kindLabel = values.embedding ? "Embedding" : "LLM";

  const handleChange = (field, value) => {
    setValues((prev) => ({ ...prev, [field]: value }));
  };

  const save = async () => {
    const timeoutMs = values.timeout === "" ? null : Number(values.timeout);
    if (timeoutMs != null && (Number.isNaN(timeoutMs) || timeoutMs < 0)) {
      notify.error("Timeout must be a non-negative number (ms)");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/models/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: modelKey,
          value: {
            thinkingEnabled: !!values.thinkingEnabled,
            ...(timeoutMs != null ? { timeout: timeoutMs } : {}),
            vision: !!values.vision,
            embedding: !!values.embedding,
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save model settings");
        return;
      }
      notify.success("Model settings saved");
      onClose();
    } catch {
      notify.error("Network error saving model settings");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setValues({
      thinkingEnabled: true,
      timeout: "",
      vision: false,
      embedding: false,
    });
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Model settings — ${model}`} size="md">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span>{provider}</span>
          <Badge variant="neutral" size="sm">{kindLabel}</Badge>
        </div>

        <Card padding="xs">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-text-main">Thinking allowed</span>
                <span className="text-xs text-text-muted">Enable/disable reasoning output for this model</span>
              </div>
              <Toggle
                checked={values.thinkingEnabled}
                onChange={(v) => handleChange("thinkingEnabled", v)}
                disabled={values.embedding}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-text-main">Timeout (ms)</span>
                <span className="text-xs text-text-muted">Upstream request timeout; empty = provider default</span>
              </div>
              <Input
                type="number"
                value={values.timeout}
                onChange={(e) => handleChange("timeout", e.target.value)}
                placeholder="e.g. 60000"
                disabled={values.embedding}
                inputClassName="w-48"
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-text-main">Vision / image input</span>
                <span className="text-xs text-text-muted">Model can read images</span>
              </div>
              <Toggle
                checked={values.vision}
                onChange={(v) => handleChange("vision", v)}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-text-main">Embedding model</span>
                <span className="text-xs text-text-muted">Treat as embedding (text→vector) rather than chat</span>
              </div>
              <Toggle
                checked={values.embedding}
                onChange={(v) => {
                  handleChange("embedding", v);
                  if (v) handleChange("thinkingEnabled", false);
                }}
              />
            </div>
          </div>
        </Card>

        <div className="mt-2 flex items-center justify-between text-xs text-text-muted">
          <span>Stored under settings → modelSettings for {provider}/{model}</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={reset}
              disabled={saving}
              className="text-primary hover:underline disabled:opacity-50"
            >
              Reset
            </button>
            <Button
              type="button"
              variant="primary"
              onClick={save}
              disabled={saving}
              loading={saving}
            >
              Save
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

ModelSettingsModal.propTypes = {
  modelKey: PropTypes.string.isRequired,
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  initial: PropTypes.object,
};
