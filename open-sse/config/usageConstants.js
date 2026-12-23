// Usage-tracking constants shared by the DB repos, handlers and dashboard.

// Fallback endpoint label for usage records whose request source cannot be
// determined (tests, internal dashboard chat, calls without a known
// endpoint). Replaces the old "Unknown" label.
export const USAGE_ENDPOINT_FALLBACK = "INTERN";