import Card from "./Card";

export default function RoutingPathBanner({ title = "Connection path", description, steps = [] }) {
  return (
    <Card padding="sm">
      {title ? <h2 className="text-xs font-semibold text-text-main">{title}</h2> : null}
      {description ? <p className="mt-1 text-[10px] text-text-muted">{description}</p> : null}
      <div className="provider-capacity-flow">
        {steps.slice(0, 3).map((step, index) => (
          <div key={step.label} className="contents">
            {index > 0 ? <span className="provider-capacity-edge" aria-hidden="true" /> : null}
            <div className={`provider-capacity-node ${index === 1 ? "is-core" : ""}`}>
              <span className="material-symbols-outlined">{step.icon}</span>
              <strong>{step.value}</strong>
              <span>{step.label}</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
