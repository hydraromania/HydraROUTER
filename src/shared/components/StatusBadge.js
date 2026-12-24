"use client";

import PropTypes from "prop-types";
import Badge from "./Badge";

const STATUS_MAP = {
  ok: { variant: "success", label: "OK" },
  success: { variant: "success", label: "Success" },
  completed: { variant: "success", label: "Completed" },
  final: { variant: "success", label: "Final" },
  done: { variant: "success", label: "Done" },
  finished: { variant: "success", label: "Finished" },
  pending: { variant: "warning", label: "Pending" },
  queued: { variant: "warning", label: "Queued" },
  waiting: { variant: "warning", label: "Waiting" },
  connecting: { variant: "info", label: "Connecting" },
  thinking: { variant: "info", label: "Thinking" },
  streaming: { variant: "success", label: "Streaming" },
  ready: { variant: "success", label: "Ready" },
  active: { variant: "success", label: "Active" },
  connected: { variant: "success", label: "Connected" },
  healthy: { variant: "success", label: "Healthy" },
  degraded: { variant: "warning", label: "Degraded" },
  warning: { variant: "warning", label: "Warning" },
  error: { variant: "error", label: "Error" },
  failed: { variant: "error", label: "Failed" },
  disabled: { variant: "default", label: "Disabled" },
  "needs setup": { variant: "info", label: "Needs setup" },
  unconfigured: { variant: "info", label: "Needs setup" },
  stale: { variant: "warning", label: "Stale" },
  running: { variant: "success", label: "Running" },
  stopped: { variant: "default", label: "Stopped" },
  configured: { variant: "success", label: "Configured" },
  incomplete: { variant: "warning", label: "Incomplete" },
};

export default function StatusBadge({ status, label, size = "sm", dot = true, animate = false, className }) {
  const entry = STATUS_MAP[String(status || "").toLowerCase()];
  if (!entry && !label) return null;

  return (
    <Badge
      variant={entry?.variant || "default"}
      size={size}
      dot={dot}
      animate={animate}
      className={className}
    >
      {label || entry?.label || status}
    </Badge>
  );
}

StatusBadge.propTypes = {
  status: PropTypes.string,
  label: PropTypes.string,
  size: PropTypes.string,
  dot: PropTypes.bool,
  animate: PropTypes.bool,
  className: PropTypes.string,
};
