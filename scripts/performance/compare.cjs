/* eslint-disable @typescript-eslint/no-require-imports -- Offline evidence comparison. */
"use strict";
const fs = require("node:fs");
const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) throw Error("Supply two sanitized result.json paths");
const a = JSON.parse(fs.readFileSync(beforeFile, "utf8")), b = JSON.parse(fs.readFileSync(afterFile, "utf8"));
const comparableConfig = c => { const copy = { ...c }; delete copy.variant; return copy; };
const canonical = value => JSON.stringify(value, (_, v) => v && !Array.isArray(v) && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
const same = canonical(comparableConfig(a.config)) === canonical(comparableConfig(b.config)) && canonical(a.environment) === canonical(b.environment);
const counterpart = x => b.stages.find(y => y.mode === x.mode && y.virtualUsers === x.virtualUsers && (y.trial ?? 1) === (x.trial ?? 1));
const validStage = s => s?.status === "PASS" && s.total > 0 && ["p50Ms", "p95Ms", "p99Ms", "requestsPerSecond", "durationMs"].every(k => Number.isFinite(s[k])) && s.durationMs > 0;
const paired = Array.isArray(a.stages) && Array.isArray(b.stages) && a.stages.length > 0 && a.stages.length === b.stages.length && a.stages.every(x => validStage(x) && validStage(counterpart(x)));
if (!same || !paired || a.status !== "PASS" || b.status !== "PASS" || !a.dataset || !b.dataset || canonical(a.dataset) !== canonical(b.dataset) || a.dataset.workloadMutatesData || b.dataset.workloadMutatesData) {
  console.log(JSON.stringify({ status: "BLOCKED", reason: "Successful comparable configurations, environment and dataset evidence required", improvement: "N/A" }));
  process.exitCode = 1;
} else {
  const rows = a.stages.map(x => {
    const y = counterpart(x);
    const improvement = y && x.p95Ms > 0 ? (x.p95Ms - y.p95Ms) / x.p95Ms * 100 : null;
    return { mode: x.mode, trial: x.trial ?? 1, users: x.virtualUsers, baselineP95Ms: x.p95Ms, finalP95Ms: y?.p95Ms ?? null, improvementPercent: improvement };
  });
  const median = values => { const s = [...values].sort((a, b) => a - b); return s.length % 2 ? s[Math.floor(s.length / 2)] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const trials = r => ({ requests: r.stages.reduce((n, s) => n + s.total, 0), trialSampleCounts: r.stages.map(s => s.total),
    p50Ms: median(r.stages.map(s => s.p50Ms)), p95Ms: median(r.stages.map(s => s.p95Ms)), p99Ms: median(r.stages.map(s => s.p99Ms)),
    p95RangeMs: [Math.min(...r.stages.map(s => s.p95Ms)), Math.max(...r.stages.map(s => s.p95Ms))],
    requestsPerSecond: r.stages.reduce((n, s) => n + s.total, 0) * 1000 / r.stages.reduce((n, s) => n + s.durationMs, 0) });
  const baseline = trials(a), optimized = trials(b);
  const improvementPercent = {};
  for (const key of ["p50Ms", "p95Ms", "p99Ms"]) improvementPercent[key] = (baseline[key] - optimized[key]) / baseline[key] * 100;
  improvementPercent.throughput = (optimized.requestsPerSecond - baseline.requestsPerSecond) / baseline.requestsPerSecond * 100;
  console.log(JSON.stringify({ status: "PASS", methodology: "Matched config/environment/nonmutating dataset. Quantiles summarize medians of trial quantiles, not pooled requests. Review provider state and variation before claiming causation.", baseline, optimized, improvementPercent, rows }, null, 2));
}
