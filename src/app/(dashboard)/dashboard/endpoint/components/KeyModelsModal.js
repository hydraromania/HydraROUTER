"use client";

import { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Button, Input, Modal, Toggle } from "@/shared/components";
import { KEY_ACCESS_MAX_ENTRIES } from "@/shared/constants/keyAccess.js";

/**
 * Per-key model access editor.
 *
 * Unrestricted keys can call everything. Restricted keys may call ONLY the
 * combos and models checked here (enforced server-side in
 * src/sse/services/keyAccess.js). Allow entries are stored exactly as the
 * engine expects: combo names and `provider/model` strings.
 */
export default function KeyModelsModal({ isOpen, apiKey, onClose, onSaved }) {
  const [combos, setCombos] = useState([]);
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [selected, setSelected] = useState([]); // stored allow entries (original spelling)
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen || !apiKey) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRestricted(apiKey.access?.restricted === true);
    setSelected(Array.isArray(apiKey.access?.allow) ? [...apiKey.access.allow] : []);
    setSearch("");
    setError("");
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [combosRes, modelsRes] = await Promise.all([
          fetch("/api/combos", { cache: "no-store" }),
          fetch("/api/models", { cache: "no-store" }),
        ]);
        const combosData = combosRes.ok ? await combosRes.json() : { combos: [] };
        const modelsData = modelsRes.ok ? await modelsRes.json() : { models: [] };
        if (cancelled) return;
        setCombos(Array.isArray(combosData.combos) ? combosData.combos : []);
        // De-dup by fullModel; skip non-LLM entries without an id.
        const seen = new Set();
        const unique = [];
        for (const m of modelsData.models || []) {
          if (!m?.fullModel || seen.has(m.fullModel.toLowerCase())) continue;
          seen.add(m.fullModel.toLowerCase());
          unique.push(m);
        }
        setModels(unique);
      } catch {
        if (!cancelled) setError("Failed to load models and combos.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, apiKey]);

  const selectedSet = useMemo(
    () => new Set(selected.map((e) => e.toLowerCase())),
    [selected]
  );

  const toggleEntry = (value) => {
    setSelected((prev) => {
      const k = value.toLowerCase();
      const idx = prev.findIndex((e) => e.toLowerCase() === k);
      if (idx >= 0) {
        const next = [...prev];
        next.splice(idx, 1);
        return next;
      }
      if (prev.length >= KEY_ACCESS_MAX_ENTRIES) return prev;
      return [...prev, value];
    });
  };

  const q = search.trim().toLowerCase();

  const filteredCombos = useMemo(
    () => combos.filter((c) => c?.name && (!q || c.name.toLowerCase().includes(q))),
    [combos, q]
  );
  const filteredModels = useMemo(
    () => models.filter((m) => {
      if (!q) return true;
      return (m.name || "").toLowerCase().includes(q) || m.fullModel.toLowerCase().includes(q);
    }),
    [models, q]
  );

  // Selected entries that no longer exist in the catalogs (renamed/removed
  // model or combo). Kept visible so the user can remove them explicitly.
  const knownValues = useMemo(() => {
    const set = new Set();
    for (const c of combos) if (c?.name) set.add(c.name.toLowerCase());
    for (const m of models) if (m?.fullModel) set.add(m.fullModel.toLowerCase());
    return set;
  }, [combos, models]);
  const staleSelected = selected.filter((e) => !knownValues.has(e.toLowerCase()));

  const handleSave = async () => {
    if (!apiKey) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/keys/${apiKey.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access: { restricted, allow: restricted ? selected : [] } }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update model access");
        return;
      }
      onSaved(data.key);
      onClose();
    } catch {
      setError("Failed to update model access");
    } finally {
      setSaving(false);
    }
  };

  if (!apiKey) return null;

  const overLimit = selected.length >= KEY_ACCESS_MAX_ENTRIES;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Model Access — ${apiKey.name}`} size="lg">
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-border">
          <div>
            <p className="font-medium text-sm">Restrict this key to selected models</p>
            <p className="text-xs text-text-muted mt-0.5">
              When off, the key can use all combos and models. When on, requests to
              anything not listed are rejected (403), and <code className="rounded bg-surface-2 px-1 font-mono">/v1/models</code> only shows what is allowed.
            </p>
          </div>
          <Toggle checked={restricted} onChange={setRestricted} />
        </div>

        {restricted && (
          <>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search combos and models..."
              icon="search"
            />

            {loading ? (
              <p className="text-sm text-text-muted py-6 text-center">Loading models...</p>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-[10px] border border-border divide-y divide-black/[0.03] dark:divide-white/[0.03]">
                {filteredCombos.length > 0 && (
                  <div className="p-2">
                    <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Combos</p>
                    {filteredCombos.map((c) => (
                      <label
                        key={`combo-${c.name}`}
                        className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedSet.has(c.name.toLowerCase())}
                          onChange={() => toggleEntry(c.name)}
                          className="accent-brand-500"
                        />
                        <span className="material-symbols-outlined text-[16px] text-primary">hub</span>
                        <span className="text-sm font-mono">{c.name}</span>
                      </label>
                    ))}
                  </div>
                )}
                <div className="p-2">
                  <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-text-muted">Models</p>
                  {filteredModels.length === 0 ? (
                    <p className="px-2 py-1.5 text-sm text-text-muted">No models match.</p>
                  ) : (
                    filteredModels.map((m) => (
                      <label
                        key={m.fullModel}
                        className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedSet.has(m.fullModel.toLowerCase())}
                          onChange={() => toggleEntry(m.fullModel)}
                          className="accent-brand-500"
                        />
                        <span className="text-sm truncate">{m.name || m.fullModel}</span>
                        <span className="text-xs text-text-muted font-mono truncate ml-auto">{m.fullModel}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {staleSelected.length > 0 && (
              <div className="rounded-[10px] border border-orange-300 dark:border-orange-800 bg-orange-500/5 p-3">
                <p className="text-xs text-orange-600 dark:text-orange-400 mb-2">
                  These allowed entries no longer exist in your catalog. They still grant
                  access if they come back — remove them to be safe:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {staleSelected.map((e) => (
                    <button
                      key={e}
                      onClick={() => toggleEntry(e)}
                      className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-mono hover:bg-red-500/10 hover:text-red-500 transition-colors"
                      title="Remove"
                    >
                      {e}
                      <span className="material-symbols-outlined text-[14px]">close</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {restricted && selected.length === 0 && (
              <p className="text-xs text-orange-600 dark:text-orange-400">
                No models selected — this key will be rejected on every model.
              </p>
            )}

            <p className="text-xs text-text-muted">
              {selected.length} selected{overLimit ? ` (max ${KEY_ACCESS_MAX_ENTRIES})` : ""}
            </p>
          </>
        )}

        {error && <p className="text-sm text-red-500">{error}</p>}

        <div className="flex gap-2">
          <Button onClick={handleSave} fullWidth disabled={saving || overLimit}>
            {saving ? "Saving..." : "Save"}
          </Button>
          <Button onClick={onClose} variant="ghost" fullWidth>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}

KeyModelsModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  apiKey: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string,
    access: PropTypes.shape({
      restricted: PropTypes.bool,
      allow: PropTypes.arrayOf(PropTypes.string),
    }),
  }),
  onClose: PropTypes.func.isRequired,
  onSaved: PropTypes.func.isRequired,
};