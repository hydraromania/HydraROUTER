"use client";

import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";
import StatusBadge from "./StatusBadge";

export default function PageHeader({ title, description, icon, status, actions, className, eyebrow = "Hydra control plane" }) {
  return (
    <header className={cn("page-header", className)}>
      <div className="page-header-copy">
        {icon ? (
          <div className="page-header-icon" aria-hidden="true">
            <span className="material-symbols-outlined">{icon}</span>
          </div>
        ) : null}
        <div className="min-w-0">
          {eyebrow ? <p className="page-header-eyebrow">{eyebrow}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="page-header-title">{title}</h1>
            {status ? <StatusBadge status={status} /> : null}
          </div>
          {description ? <p className="page-header-description">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}

PageHeader.propTypes = {
  title: PropTypes.string.isRequired,
  description: PropTypes.string,
  icon: PropTypes.string,
  status: PropTypes.string,
  actions: PropTypes.node,
  className: PropTypes.string,
  eyebrow: PropTypes.string,
};
