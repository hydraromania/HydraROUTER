// Availability matching for the basic-chat model picker. Kept JSX-free and
// import-free so it can be unit-tested (tests/unit/basic-chat-model-picker.test.js).

// Keys availability entries by provider+model, but only for providers present
// in `groups` — groups are built from active connections only, so entries for
// inactive providers never produce a badge.
export function buildAvailabilityMap(groups, availability) {
  const activeProviderIds = new Set(groups.map((group) => group.providerId));
  const map = new Map();
  for (const entry of availability || []) {
    if (!activeProviderIds.has(entry.provider)) continue;
    map.set(`${entry.provider}::${entry.model}`, entry);
  }
  return map;
}

// Model ids are `provider/rawId` for compatible providers and bare `rawId`
// otherwise; availability locks use the raw id, plus `__all` for a down
// connection. Try all three forms.
export function statusForModel(model, statusMap) {
  const prefix = `${model.providerId}/`;
  const rawId = model.id.startsWith(prefix) ? model.id.slice(prefix.length) : model.id;
  return statusMap.get(`${model.providerId}::${rawId}`)
    || statusMap.get(`${model.providerId}::${model.id}`)
    || statusMap.get(`${model.providerId}::__all`)
    || null;
}