"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Card, Input, Modal } from "@/shared/components";
import { useNotificationStore } from "@/store/notificationStore";

const FIELDS = [
  { key: "rpm", label: "RPM", hint: "Requests per minute; empty = unlimited" },
  { key: "tpm", label: "TPM", hint: "Tokens per minute; empty = unlimited" },
  { key: "rpd", label: "RPD", hint: "Requests per day; empty = unlimited" },
  { key: "rpdResetHour", label: "RPD reset hour", hint: "Hour (0-23) when the daily quota rolls over" },
  { key: "timeout", label: "Timeout (s)", hint: "Per-request connect timeout in seconds; empty = provider default" },
];

const TZ_PLACEHOLDER = "e.g. Europe/Bucharest";

function toNumberOrEmpty(value) {
  if (value === "" || value == null) return "";
  if (!Number.isFinite(Number(value)) || !(Number(value) >= 0)) return "";
  return String(value);
}

// Per-model limit overrides saved under settings.rateLimitOverrides["provider/model"].
// Blank fields delete the stored value (falls back to provider / registry defaults).
export default function EditRateLimitsModal({ provider, model, isOpen, onClose, initial = {}, onSaved }) {
  const notify = useNotificationStore();
  const [modelId, setModelId] = useState(model || "");
  const [values, setValues] = useState({
    rpm: toNumberOrEmpty(initial.rpm),
    tpm: toNumberOrEmpty(initial.tpm),
    rpd: toNumberOrEmpty(initial.rpd),
    rpdResetHour: toNumberOrEmpty(initial.rpdResetHour),
    timeout: toNumberOrEmpty(initial.timeoutSeconds),
    resetTz: initial.resetTz || "",
  });
  const [saving, setSaving] = useState(false);
  const handleChange = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));

  const save = async () => {
    if (!provider || !modelId.trim()) {
      notify.error("Model id is required");
      return;
    }
    const rpdResetHour = values.rpdResetHour === "" ? null : Number(values.rpdResetHour);
    if (rpdResetHour != null && (!Number.isInteger(rpdResetHour) || rpdResetHour < 0 || rpdResetHour > 23)) {
      notify.error("RPD reset hour must be an integer between 0 and 23");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/rate-limits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: modelId.trim(),
          action: "setLimits",
          limits: {
            rpm: values.rpm,
            tpm: values.tpm,
            rpd: values.rpd,
            ...(rpdResetHour != null ? { rpdResetHour } : {}),
            ...(values.resetTz.trim() ? { resetTz: values.resetTz.trim() } : {}),
            timeout: values.timeout,
          },
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save rate limits");
        return;
      }
      notify.success(`Rate limits saved for ${modelId.trim()}`);
      onSaved?.();
      onClose();
    } catch {
      notify.error("Network error saving rate limits");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Rate limits — ${model || modelId || "model"}`} size="md">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span>{provider}</span>
        </div>

        {!model && (
          <div className="flex items-center justify-between">
            <div className="flex flex-col">
              <span className="text-sm font-medium text-text-main">Model id</span>
              <span className="text-xs text-text-muted">Exact model id used in provider/model requests</span>
            </div>
            <Input type="text" value={modelId} onChange={(e) => setModelId(e.target.value)} placeholder="e.g. gpt-4o" inputClassName="w-48" />
          </div>
        )}

        <Card padding="xs">
          <div className="space-y-3">
            {FIELDS.map((field) => (
              <div key={field.key} className="flex items-center justify-between">
                <div className="flex flex-col">
                  <span className="text-sm font-medium text-text-main">{field.label}</span>
                  <span className="text-xs text-text-muted">{field.hint}</span>
                </div>
                <Input
                  type="number"
                  min="0"
                  value={values[field.key]}
                  onChange={(e) => handleChange(field.key, e.target.value)}
                  placeholder="—"
                  inputClassName="w-32"
                />
              </div>
            ))}
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-text-main">Reset timezone</span>
                <span className="text-xs text-text-muted">IANA timezone used for the RPD reset hour; empty = provider default</span>
              </div>
              <Input type="text" value={values.resetTz} onChange={(e) => handleChange("resetTz", e.target.value)} placeholder={TZ_PLACEHOLDER} inputClassName="w-48" />
            </div>
          </div>
        </Card>

        <div className="mt-2 flex items-center justify-between text-xs text-text-muted">
          <span>Stored under settings → rateLimitOverrides for {provider}/{model || modelId || "model"}</span>
          <Button type="button" variant="primary" onClick={save} disabled={saving} loading={saving}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

EditRateLimitsModal.propTypes = {
  provider: PropTypes.string.isRequired,
  model: PropTypes.string,
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  initial: PropTypes.object,
  onSaved: PropTypes.func,
};
