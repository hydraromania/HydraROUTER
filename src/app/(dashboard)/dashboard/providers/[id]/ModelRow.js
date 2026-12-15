import PropTypes from "prop-types";
import { Badge, CapacityBadges, StatusBadge } from "@/shared/components";

export default function ModelRow({ model, fullModel, alias, copied, onCopy, testStatus, isCustom, isFree, onDeleteAlias, onTest, isTesting, onDisable, caps, thinkingSuffix, isDisabled, onToggleDisable, modelKey, settings, onOpenSettings }) {
  const displayModel = thinkingSuffix ? `${fullModel}(${thinkingSuffix})` : fullModel;
  const effectiveModelKey = modelKey || fullModel;
  const state = isDisabled
    ? { status: "disabled", label: "Blocked" }
    : testStatus === "ok"
      ? { status: "ready", label: "Reachable" }
      : testStatus === "error"
        ? { status: "error", label: "Test failed" }
        : { status: "stale", label: "Untested" };

  const copyLabel = copied === `model-${model.id}` ? "Copied" : "Copy model ID";
  return (
    <div className={`provider-model-row group ${isDisabled ? "is-disabled" : ""}`}>
      <div className="provider-model-identity">
        <code className="provider-model-code" title={displayModel}>{displayModel}</code>
        {model.name ? <span className="provider-model-name">{model.name}</span> : null}
        <div className="flex flex-wrap gap-1">
          {isCustom ? <Badge variant="info" size="sm">Custom</Badge> : null}
          {isFree ? <Badge variant="success" size="sm">Free</Badge> : null}
          {alias ? <Badge variant="secondary" size="sm">{alias}</Badge> : null}
        </div>
      </div>

      <div className="provider-model-capabilities">
        <CapacityBadges caps={caps} colorOverride="text-text-muted" size={12} />
      </div>

      <div className="provider-model-state">
        <StatusBadge status={state.status} label={state.label} />
        {settings ? <span className="text-[9px] text-brand-400">Configured</span> : null}
      </div>

      <div className="provider-model-actions" onClick={(event) => event.stopPropagation()}>
        {onTest ? (
          <button type="button" onClick={onTest} disabled={isTesting} className="provider-row-action" title={isTesting ? "Testing…" : "Test model"} aria-label={`Test ${effectiveModelKey}`}>
            <span className={`material-symbols-outlined ${isTesting ? "animate-spin" : ""}`}>{isTesting ? "progress_activity" : "science"}</span>
          </button>
        ) : null}
        <button type="button" onClick={() => onCopy(displayModel, `model-${model.id}`)} className="provider-row-action" title={copyLabel} aria-label={`${copyLabel}: ${displayModel}`}>
          <span className="material-symbols-outlined">{copied === `model-${model.id}` ? "check" : "content_copy"}</span>
        </button>
        {onOpenSettings ? (
          <button type="button" onClick={onOpenSettings} className="provider-row-action" title="Model settings" aria-label={`Settings for ${effectiveModelKey}`}>
            <span className="material-symbols-outlined">tune</span>
          </button>
        ) : null}
        {onToggleDisable ? (
          <button type="button" onClick={onToggleDisable} className={`provider-row-action ${isDisabled ? "text-amber-500" : ""}`} title={isDisabled ? "Unblock model" : "Block model"} aria-label={`${isDisabled ? "Unblock" : "Block"} ${effectiveModelKey}`}>
            <span className="material-symbols-outlined">{isDisabled ? "lock_open" : "lock"}</span>
          </button>
        ) : null}
        {isCustom ? (
          <button type="button" onClick={onDeleteAlias} className="provider-row-action is-danger" title="Remove custom model" aria-label={`Remove ${effectiveModelKey}`}>
            <span className="material-symbols-outlined">delete</span>
          </button>
        ) : onDisable ? (
          <button type="button" onClick={onDisable} className="provider-row-action is-danger" title="Disable this model" aria-label={`Disable ${effectiveModelKey}`}>
            <span className="material-symbols-outlined">close</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

ModelRow.propTypes = {
  model: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string,
  }).isRequired,
  fullModel: PropTypes.string.isRequired,
  alias: PropTypes.string,
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  testStatus: PropTypes.oneOf(["ok", "error"]),
  isCustom: PropTypes.bool,
  isFree: PropTypes.bool,
  onDeleteAlias: PropTypes.func,
  onTest: PropTypes.func,
  isTesting: PropTypes.bool,
  onDisable: PropTypes.func,
  caps: PropTypes.object,
  thinkingSuffix: PropTypes.string,
  isDisabled: PropTypes.bool,
  onToggleDisable: PropTypes.func,
  modelKey: PropTypes.string,
  settings: PropTypes.object,
  onOpenSettings: PropTypes.func,
};
