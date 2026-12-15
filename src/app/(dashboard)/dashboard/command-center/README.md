# Routing Command Center

## Data contract

- `useDashboardData.js` consumes `/api/monitoring/stream`, `/api/monitoring/active`, `/api/usage/stats?period=today`, `/api/usage/stream`, `/api/providers`, `/api/provider-nodes`, and redacted `/api/usage/request-details`.
- `sceneModel.js` is the shared topology model for the 2D and 3D views. Do not add decorative packets: every path must map to a monitored request ID.
- `RequestInspector.js` uses `/api/monitoring/traces?requestId=...` and falls back to the milestones already present in the monitoring snapshot.
- Historical totals remain scoped to **today**. The usage SSE stream is merged only for its real-time fields; it must not replace today's REST aggregates with its default-period payload.

## Routing traces

`src/lib/routingTrace.js` uses `AsyncLocalStorage` to correlate combo decisions, attempts, provider dispatch, and stream milestones without changing request semantics. Traces are process-local, capped at 200, and retained for 60 minutes. The API is authenticated by the dashboard guard.

Use `recordRoutingEvent(type, label, metadata)` at existing decision points. Metadata is recursively sanitized. Never pass request/response bodies, messages, prompts, headers, credentials, API keys, cookies, or conversation content.

## Rendering and accessibility

- The command center and 3D scene are dynamically imported from Client Components.
- Desktop defaults to 3D when WebGL and motion are available; mobile and reduced-motion sessions default to 2D.
- The tables are the accessible DOM alternative for route selection and request actions.
- `RoutingScene3D` uses a stable HTML portal target. Keep all Drei `Html` instances on that target to avoid root unmount races.
- Rendering is paused on user request and when the document is hidden. DPR is capped and no post-processing pipeline is used.
- Keep motion event-driven and respect `useReducedMotion`; do not introduce ambient infinite animation.

## Preview and testing

The implementation was checked with deterministic preview data at desktop (1600px, 3D) and mobile (390px, 2D), then the preview route was removed. Unit coverage for the scene model and provider health is in `tests/unit/dashboard-command-center.test.js`; tracing coverage is in `tests/unit/routing-trace.test.js`.
