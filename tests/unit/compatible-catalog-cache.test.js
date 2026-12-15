import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES,
  COMPATIBLE_MODEL_CATALOG_TTL_MS,
  __test__,
  clearCompatibleModelCatalogCache,
  getCachedCompatibleModelCatalog,
  getCompatibleModelCatalogCacheStats,
} from "../../src/lib/modelCatalog/compatibleCatalogCache.js";

const BASE_SCOPE = {
  provider: "openai-compatible-test",
  baseUrl: "http://127.0.0.1:43123/v1",
  apiKey: "test-key",
};

describe("compatible-provider model catalog cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    clearCompatibleModelCatalogCache();
  });

  afterEach(() => {
    clearCompatibleModelCatalogCache();
    vi.useRealTimers();
  });

  it("deduplicates concurrent catalog loads", async () => {
    let resolveLoader;
    const loader = vi.fn(() => new Promise((resolve) => {
      resolveLoader = resolve;
    }));

    const first = getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    const second = getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await Promise.resolve();

    expect(loader).toHaveBeenCalledTimes(1);
    resolveLoader([{ id: "model-a" }]);

    await expect(first).resolves.toEqual([{ id: "model-a" }]);
    await expect(second).resolves.toEqual([{ id: "model-a" }]);
  });

  it("reuses a successful non-empty catalogue until its TTL expires", async () => {
    const loader = vi.fn(async () => [{ id: "model-a" }]);

    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    expect(loader).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(COMPATIBLE_MODEL_CATALOG_TTL_MS + 1);
    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("starts the TTL when an in-flight catalogue load succeeds", async () => {
    let resolveLoader;
    const loader = vi.fn(() => new Promise((resolve) => {
      resolveLoader = resolve;
    }));

    const pending = getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);

    // A load that outlives the TTL stays shared: the entry must not expire
    // while the upstream request is still in flight.
    vi.advanceTimersByTime(COMPATIBLE_MODEL_CATALOG_TTL_MS + 1);
    resolveLoader([{ id: "model-a" }]);
    await pending;

    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("does not cache empty or failed catalogue loads", async () => {
    const emptyLoader = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "recovered" }]);
    await expect(getCachedCompatibleModelCatalog(BASE_SCOPE, emptyLoader)).resolves.toEqual([]);
    await expect(getCachedCompatibleModelCatalog(BASE_SCOPE, emptyLoader)).resolves.toEqual([
      { id: "recovered" },
    ]);
    expect(emptyLoader).toHaveBeenCalledTimes(2);

    clearCompatibleModelCatalogCache();
    const failingLoader = vi.fn()
      .mockRejectedValueOnce(new Error("upstream unavailable"))
      .mockResolvedValueOnce([{ id: "recovered" }]);
    await expect(getCachedCompatibleModelCatalog(BASE_SCOPE, failingLoader)).rejects.toThrow(
      "upstream unavailable",
    );
    await expect(getCachedCompatibleModelCatalog(BASE_SCOPE, failingLoader)).resolves.toEqual([
      { id: "recovered" },
    ]);
    expect(failingLoader).toHaveBeenCalledTimes(2);
  });

  it("isolates entries by provider and base URL", async () => {
    const loader = vi.fn(async () => [{ id: "model-a" }]);

    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await getCachedCompatibleModelCatalog({
      ...BASE_SCOPE,
      baseUrl: "http://127.0.0.1:43124/v1",
    }, loader);
    await getCachedCompatibleModelCatalog({
      ...BASE_SCOPE,
      provider: "another-compatible-provider",
    }, loader);
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it("isolates entries by credential", async () => {
    const loader = vi.fn(async () => [{ id: "model-a" }]);
    const otherCredential = { ...BASE_SCOPE, apiKey: "other-key" };

    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await getCachedCompatibleModelCatalog(otherCredential, loader);
    expect(loader).toHaveBeenCalledTimes(2);

    await getCachedCompatibleModelCatalog(BASE_SCOPE, loader);
    await getCachedCompatibleModelCatalog(otherCredential, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("never retains a raw credential or base URL in its cache key", () => {
    const key = __test__.cacheKey({
      provider: BASE_SCOPE.provider,
      baseUrl: "https://user:secret@provider.example/v1?api_key=secret",
      apiKey: "raw-api-key",
    });

    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toContain("raw-api-key");
    expect(key).not.toContain("provider.example");
  });

  it("enforces a hard entry bound with least-recently-used eviction", async () => {
    for (let index = 0; index < COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES; index += 1) {
      await getCachedCompatibleModelCatalog(
        { ...BASE_SCOPE, apiKey: `key-${index}` },
        async () => [{ id: `model-${index}` }],
      );
    }

    expect(getCompatibleModelCatalogCacheStats().size).toBe(
      COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES,
    );

    // One more unique scope evicts the least-recently-used entry.
    await getCachedCompatibleModelCatalog(
      { ...BASE_SCOPE, apiKey: "key-newest" },
      async () => [{ id: "model-newest" }],
    );

    const oldestLoader = vi.fn(async () => [{ id: "model-oldest" }]);
    await getCachedCompatibleModelCatalog(
      { ...BASE_SCOPE, apiKey: "key-0" },
      oldestLoader,
    );
    expect(oldestLoader).toHaveBeenCalledTimes(1);
    expect(getCompatibleModelCatalogCacheStats().size).toBe(
      COMPATIBLE_MODEL_CATALOG_MAX_ENTRIES,
    );
  });
});
