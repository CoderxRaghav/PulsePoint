import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const { validateConfig, summary, Budget, reportRequests } = require("../../scripts/performance/core.cjs");
const config = require("../../scripts/performance/baseline.json");

describe("benchmark safety and evidence", () => {
  it("rejects production and excessive workloads before network access", () => {
    expect(validateConfig(config)).toBe(config);
    for (const patch of [
      { isolatedSupabase: "fjbqwnkpqcsqlqeiyqrb" }, { isolatedFirebase: "pulsepoint-721e2" },
      { stages: [10, 101] }, { stages: [10, 1] }, { rps: 100 }, { seconds: 3600 },
      { maxRequests: 100000 }, { timeoutMs: 0 }, { realtimeSamplesPerTeam: 100 },
      { modes: ["scrape"] }, { modes: ["read", "read"] },
      { maxRunSeconds: 3600 }, { trials: 4 }, { variant: "production" },
    ]) expect(() => validateConfig({ ...config, ...patch })).toThrow();
    expect(validateConfig({ ...config, stages: [10, 25, 50, 100] }).stages).toEqual([10, 25, 50, 100]);
  });
  it("stops when its request budget is exhausted or cancelled", async () => {
    const budget = new Budget(5, 1);
    await budget.take();
    await expect(budget.take()).rejects.toThrow();
    const cancelled = new Budget(5, 100);
    cancelled.stopped = true;
    await expect(cancelled.take()).rejects.toThrow();
  });
  it("keeps errors and absent evidence visible", () => {
    expect(summary([])).toMatchObject({ samples: 0, p95Ms: null });
    expect(summary([1, 2, 3, 4, 100])).toMatchObject({ p50Ms: 3, p95Ms: 100, p99Ms: 100 });
    expect(reportRequests([{ ok: true, ms: 10, status: 200 }, { ok: false, ms: 20, status: 429 },
      { ok: false, ms: 30, status: "timeout" }], 1000)).toMatchObject({
      total: 3, successful: 1, failed: 2, requestsPerSecond: 3, meanMs: 20, rateLimited: 1, timeouts: 1,
    });
  });
});
