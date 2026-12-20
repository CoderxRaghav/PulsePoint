/* eslint-disable @typescript-eslint/no-require-imports -- Direct Node protocol runner. */
"use strict";
const { performance } = require("node:perf_hooks");

function validateConfig(c) {
  const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (!c || c.isolatedSupabase !== "mddbbhemdpdwwupyblsq" || c.isolatedFirebase !== "pulsepoint-workspace-e2e") throw Error("Exact isolated identities required");
  if (!Array.isArray(c.stages) || !c.stages.length || c.stages.length > 5 ||
      c.stages.some((n, i) => !integer(n, 1, 100) || (i && n <= c.stages[i - 1]))) throw Error("Use ascending stages, hard cap 100 users");
  if (!integer(c.rps, 1, 5) || !integer(c.seconds, 10, 60) || !integer(c.warmupSeconds, 1, 15) ||
      !integer(c.maxRequests, 1, 2000) || !integer(c.realtimeSamplesPerTeam, 1, 20) ||
      !integer(c.timeoutMs, 1000, 15000)) throw Error("Invalid safety budget");
  if (c.stages.length * (c.seconds + c.warmupSeconds) * 3 > 900) throw Error("Workload duration exceeds 15 minutes");
  if (c.modes !== undefined && (!Array.isArray(c.modes) || c.modes.length > 3 || new Set(c.modes).size !== c.modes.length || c.modes.some(m => !["read", "write", "mixed"].includes(m)))) throw Error("Invalid workload modes");
  if (c.maxRunSeconds !== undefined && !integer(c.maxRunSeconds, 60, 1800)) throw Error("Invalid overall duration budget");
  if (c.trials !== undefined && !integer(c.trials, 1, 3)) throw Error("Invalid trial count");
  if (c.stages.length * (c.seconds + c.warmupSeconds) * 3 * (c.trials ?? 1) > 900) throw Error("Trial windows exceed duration limit");
  if (c.variant !== undefined && !["baseline", "optimized"].includes(c.variant)) throw Error("Invalid code variant");
  return c;
}

function summary(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const p = (q) => s.length ? s[Math.max(0, Math.ceil(q * s.length) - 1)] : null;
  return { samples: s.length, p50Ms: p(.5), p95Ms: p(.95), p99Ms: p(.99), maxMs: s.at(-1) ?? null };
}

class Budget {
  constructor(rps, maximum) { this.interval = 1000 / rps; this.maximum = maximum; this.used = 0; this.next = 0; this.stopped = false; }
  async take() {
    if (this.stopped || this.used >= this.maximum) throw Error("Safety request budget exhausted or aborted");
    this.used++;
    const now = performance.now();
    const at = Math.max(now, this.next);
    this.next = at + this.interval;
    await new Promise(r => setTimeout(r, Math.max(0, at - now)));
    if (this.stopped) throw Error("Run aborted");
    return Math.max(0, at - now);
  }
}

function reportRequests(rows, durationMs) {
  const successful = rows.filter(r => r.ok).length;
  const latency = rows.map(r => r.ms);
  const statuses = {};
  for (const r of rows) statuses[r.status] = (statuses[r.status] || 0) + 1;
  return { total: rows.length, successful, failed: rows.length - successful,
    successRate: rows.length ? successful / rows.length : null,
    requestsPerSecond: durationMs ? rows.length * 1000 / durationMs : null,
    meanMs: latency.length ? latency.reduce((sum, ms) => sum + ms, 0) / latency.length : null,
    ...summary(latency), statuses,
    timeouts: rows.filter(r => r.status === "timeout").length,
    timeoutRate: rows.length ? rows.filter(r => r.status === "timeout").length / rows.length : null,
    rateLimited: rows.filter(r => r.status === 429).length };
}
module.exports = { validateConfig, summary, Budget, reportRequests };
