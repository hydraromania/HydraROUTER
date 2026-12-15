"use client";

// Keeps the dashboard shell (sidebar/header) alive when a client-side navigation
// throws — without a boundary React unmounts the whole tree and the user is left
// with a blank page until a manual refresh.
export default function DashboardError({ error, reset }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <span className="material-symbols-outlined text-5xl text-text-muted">error</span>
      <div>
        <h2 className="text-lg font-semibold text-text-main">This page failed to load</h2>
        <p className="mt-1 max-w-md text-sm text-text-muted">
          {error?.message || "An unexpected error occurred while navigating."}
        </p>
      </div>
      <button
        type="button"
        onClick={() => reset()}
        className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
      >
        Try again
      </button>
    </div>
  );
}
