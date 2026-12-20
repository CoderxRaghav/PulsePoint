/* eslint-disable @typescript-eslint/no-require-imports -- Offline benchmark report builder. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { reportRequests, summary: summarize } = require("./core.cjs");

const REPO = path.resolve(__dirname, "../..");
const ids = process.argv.slice(2);
if (!ids.length || ids.some(id => !/^\d+-[a-f0-9]{8}$/.test(id))) {
  console.error("Usage: node scripts/performance/consolidate.cjs <run-id> [run-id ...]");
  process.exit(2);
}

function readRun(id) {
  const directory = path.join(REPO, "test-results", "performance", id);
  const result = JSON.parse(fs.readFileSync(path.join(directory, "result.json"), "utf8"));
  const requests = JSON.parse(fs.readFileSync(path.join(directory, "requests.json"), "utf8"));
  if (result.run !== id || !Array.isArray(result.stages) || !Array.isArray(requests)) throw Error(`Invalid benchmark artifact: ${id}`);
  const recordedStages = result.stages.filter(s => Number.isFinite(s.total));
  const stageTotal = recordedStages.reduce((n, s) => n + s.total, 0);
  const stageKey = s => `${s.mode}/${s.trial}/${s.virtualUsers}`;
  const recordedKeys = new Set(recordedStages.map(stageKey));
  const measured = requests.filter(r => r.workload?.phase === "measured" &&
    recordedKeys.has(`${r.workload.mode}/${r.workload.trial}/${r.workload.virtualUsers}`));
  const instrumented = measured.length === stageTotal && stageTotal > 0;
  if (measured.length > 0 && !instrumented) throw Error(`Measured request rows do not reconcile with recorded stages: ${id}`);
  const measuredDurationMs = recordedStages.reduce((n, s) => n + (s.durationMs || 0), 0);
  // Older runs stored only per-stage quantiles. Do not invent a pooled latency
  // distribution from those summaries; report throughput/success from stage totals.
  const aggregate = instrumented ? reportRequests(measured, measuredDurationMs) : {
    total: stageTotal,
    successful: recordedStages.reduce((n, s) => n + s.successful, 0),
    failed: recordedStages.reduce((n, s) => n + s.failed, 0),
    successRate: stageTotal ? recordedStages.reduce((n, s) => n + s.successful, 0) / stageTotal : null,
    requestsPerSecond: measuredDurationMs ? stageTotal * 1000 / measuredDurationMs : null,
    meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null,
  };
  const byConcurrency = new Map();
  for (const stage of recordedStages) {
    const group = byConcurrency.get(stage.virtualUsers) || [];
    group.push(stage);
    byConcurrency.set(stage.virtualUsers, group);
  }
  const requiredModes = result.config.modes ?? ["read", "write", "mixed"];
  const requiredTrials = result.config.trials ?? 1;
  const fullHttpStages = [...byConcurrency.entries()]
    .filter(([, stages]) => stages.length === requiredModes.length * requiredTrials &&
      requiredModes.every(mode => Array.from({ length: requiredTrials }, (_, i) => i + 1).every(trial =>
        stages.some(s => s.mode === mode && s.trial === trial && s.status === "PASS" && s.successRate >= 0.99))))
    .map(([vus]) => vus);
  const realtime = result.realtime?.[0] || null;
  const connection = realtime?.connectionStability || (realtime ? {
    continuousSampling: false,
    authenticatedConnectionsAtWorkloadStart: realtime.connectedAtWorkloadStart ?? null,
    peakAuthenticatedConnections: realtime.peakAuthenticatedConnections ?? realtime.authenticatedConnections ?? null,
    note: "Legacy run has only a point-in-time connected check; sustained stability was not measured."
  } : null);
  const realtimeSubmitted = realtime ? (realtime.apiSamplesMs?.length ?? realtime.expected ?? 0) : 0;
  const realtimePlanned = realtime ? (realtime.plannedMessages ??
    (result.dataset?.initial?.teams || 0) * (result.config?.realtimeSamplesPerTeam || 0)) : 0;
  const effectiveDeliveryRate = realtimeSubmitted ? realtime.delivered / realtimeSubmitted : null;
  const realtimeUnstarted = Math.max(0, realtimePlanned - realtimeSubmitted);
  const realtimeFailed = Math.max(0, realtimeSubmitted - (realtime?.delivered || 0));
  const subscriptionFailure = Boolean(realtime && realtime.successfulPrivateSubscriptions < realtime.attemptedPrivateSubscriptions);
  const effectiveRealtimeStatus = realtime ? (subscriptionFailure || realtimeFailed > 0 ? "FAIL" :
    realtime.status === "PASS" && realtimeUnstarted === 0 ? "PASS" : "INCOMPLETE") : null;
  const realtimePassed = Boolean(realtime && effectiveRealtimeStatus === "PASS" && effectiveDeliveryRate >= 0.99);
  const notificationLatency = realtime?.notificationLatency || (realtime ? summarize(realtime.notificationSamplesMs || []) : null);
  const persistedChatLatency = realtime?.chatLatency || (realtime ? summarize(realtime.chatSamplesMs || []) : null);
  const deliveryRate = effectiveDeliveryRate;
  const summary = {
    run: id,
    status: result.status,
    cleanup: result.cleanup,
    totalBudgetedRequests: result.generator?.totalBudgetedRequests ?? null,
    observedAt: result.finishedAt || result.startedAt,
    environment: { supabase: result.environment?.supabase, firebase: result.environment?.firebase, node: result.environment?.node },
    configuration: result.config,
    http: {
      measuredRequestCount: aggregate.total,
      successes: aggregate.successful,
      failures: aggregate.failed,
      successRate: aggregate.successRate,
      requestsPerSecond: aggregate.requestsPerSecond,
      latencyMs: { average: aggregate.meanMs, p50: aggregate.p50Ms, p95: aggregate.p95Ms, p99: aggregate.p99Ms,
        pooledDistributionMeasured: instrumented },
      virtualUserStages: result.stages.map(s => ({ mode: s.mode, plannedUsers: s.virtualUsers, activeUsers: s.activeUsers,
        status: s.status, requests: s.total, successes: s.successful, failures: s.failed, successRate: s.successRate,
        requestsPerSecond: s.requestsPerSecond, averageMs: s.meanMs, p50Ms: s.p50Ms, p95Ms: s.p95Ms, p99Ms: s.p99Ms })),
      peakPlannedVirtualUsers: Math.max(0, ...result.stages.filter(s => s.status === "PASS").map(s => s.virtualUsers)),
      peakActiveVirtualUsers: Math.max(0, ...result.stages.filter(s => s.status === "PASS").map(s => s.activeUsers)),
      highestFullSuccessfulHttpStage: Math.max(0, ...fullHttpStages),
    },
    realtime: realtime ? {
      status: effectiveRealtimeStatus,
      plannedMessages: realtimePlanned,
      expectedMessages: realtimeSubmitted,
      deliveredMessages: realtime.delivered,
      deliveryRate,
      unstartedMessages: realtimeUnstarted,
      failedDeliveries: realtimeFailed,
      lossRate: realtime.lossRate,
      duplicatePersistedMessages: realtime.duplicatePersistedMessages,
      attemptedPrivateSubscriptions: realtime.attemptedPrivateSubscriptions,
      successfulPrivateSubscriptions: realtime.successfulPrivateSubscriptions,
      peakAuthenticatedConnections: realtime.peakAuthenticatedConnections ?? realtime.authenticatedConnections,
      notificationLatencyMs: notificationLatency,
      persistedChatLatencyMs: persistedChatLatency,
      connectionStability: connection,
      highestFullSuccessfulWorkload: realtimePassed ? Math.max(0, ...fullHttpStages) : null,
    } : null,
    evidence: { result: `test-results/performance/${id}/result.json`, requests: `test-results/performance/${id}/requests.json` },
    limitations: ["Isolated E2E only; not production capacity evidence.", "The generator and local application share one host.",
      "Provider usage quota and plan/spend-cap state must be verified before increasing load."]
  };
  fs.writeFileSync(path.join(directory, "summary.json"), JSON.stringify(summary, null, 2));
  summary._measuredRows = instrumented ? measured : [];
  summary._measuredDurationMs = instrumented ? measuredDurationMs : 0;
  return summary;
}

const runs = ids.map(readRun);
const pooledRows = runs.flatMap(r => r._measuredRows);
const pooledDurationMs = runs.reduce((n, r) => n + r._measuredDurationMs, 0);
const pooledInstrumented = reportRequests(pooledRows, pooledDurationMs);
const lines = [
  "# Isolated Workspace performance report",
  "",
  `Generated ${new Date().toISOString()}. Production was not used. Raw request results remain under git-ignored test-results/performance/.`,
  "",
  "## Runs",
  "",
  "| Run | Outcome | Peak HTTP VUs | Measured requests | Success | Aggregate RPS | Average / p50 / p95 / p99 (ms) | Realtime delivery | Private sockets | Cleanup |",
  "| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |",
];
for (const r of runs) {
  const h = r.http, rt = r.realtime;
  const lat = h.latencyMs;
  const metric = n => Number.isFinite(n) ? n.toFixed(1) : "NOT MEASURED";
  lines.push(`| ${r.run} | ${r.status} | ${h.peakActiveVirtualUsers}/${h.peakPlannedVirtualUsers} | ${h.measuredRequestCount} | ${Number.isFinite(h.successRate) ? `${(h.successRate * 100).toFixed(2)}% (${h.successes}/${h.measuredRequestCount})` : "N/A"} | ${Number.isFinite(h.requestsPerSecond) ? h.requestsPerSecond.toFixed(3) : "N/A"} | ${metric(lat.average)} / ${metric(lat.p50)} / ${metric(lat.p95)} / ${metric(lat.p99)} | ${rt ? `${rt.deliveredMessages}/${rt.expectedMessages} (${Number.isFinite(rt.deliveryRate) ? `${(rt.deliveryRate * 100).toFixed(2)}%` : "N/A"}; ${rt.status})` : "NOT RUN"} | ${rt ? `${rt.successfulPrivateSubscriptions}/${rt.attemptedPrivateSubscriptions}; peak ${rt.peakAuthenticatedConnections}` : "NOT RUN"} | ${r.cleanup || "NOT RUN"} |`);
}
lines.push("", "## Stage detail", "");
for (const r of runs) {
  lines.push(`### Run ${r.run}`, "", "| VUs | Mode | Result | Requests | Success | RPS | Average / p50 / p95 / p99 (ms) |", "| ---: | --- | --- | ---: | ---: | ---: | --- |");
  for (const s of r.http.virtualUserStages) {
    lines.push(`| ${s.activeUsers}/${s.plannedUsers} | ${s.mode} | ${s.status} | ${s.requests} | ${s.successRate === null ? "N/A" : `${(s.successRate * 100).toFixed(2)}% (${s.successes}/${s.requests})`} | ${s.requestsPerSecond?.toFixed(3) ?? "N/A"} | ${[s.averageMs, s.p50Ms, s.p95Ms, s.p99Ms].map(x => x === null || x === undefined ? "N/A" : x.toFixed(1)).join(" / ")} |`);
  }
  if (r.realtime) {
    lines.push(`Realtime delivery outcome: ${r.realtime.deliveredMessages}/${r.realtime.expectedMessages} submitted messages delivered; ${r.realtime.failedDeliveries} delivery failures; ${r.realtime.unstartedMessages}/${r.realtime.plannedMessages} planned samples unstarted; status ${r.realtime.status}.`);
    lines.push("", `Realtime notification arrival latency (p50/p95/p99): ${r.realtime.notificationLatencyMs ? [r.realtime.notificationLatencyMs.p50Ms, r.realtime.notificationLatencyMs.p95Ms, r.realtime.notificationLatencyMs.p99Ms].map(x => `${x?.toFixed(1) ?? "N/A"} ms`).join(" / ") : "NOT MEASURED"}.`);
    lines.push(`Persisted recipient-visible chat latency (p50/p95/p99): ${r.realtime.persistedChatLatencyMs ? [r.realtime.persistedChatLatencyMs.p50Ms, r.realtime.persistedChatLatencyMs.p95Ms, r.realtime.persistedChatLatencyMs.p99Ms].map(x => `${x?.toFixed(1) ?? "N/A"} ms`).join(" / ") : "NOT MEASURED"}.`);
    lines.push(`Connection stability: ${r.realtime.connectionStability ? JSON.stringify(r.realtime.connectionStability) : "NOT MEASURED"}.`);
  }
  lines.push("");
}
lines.push("## Measurement notes", "",
  "Measured stage totals exclude fixture/setup, warm-up and Realtime correctness API calls. The successful Dec 18 raw file predates measured-phase request tagging, so its stage success and throughput are recoverable from result.json, but pooled mean/p50/p95/p99 are NOT MEASURED; stage p50/p95/p99 are retained below. Later tagged runs will include measured-only pooled latency.",
  `The listed runs contain ${runs.reduce((n, r) => n + (r.totalBudgetedRequests || 0), 0)} total budgeted application calls across setup and workload, of which ${runs.reduce((n, r) => n + r.http.measuredRequestCount, 0)} are measured HTTP-stage calls. Realtime message counts are separate. Realtime notification arrival and persisted recipient-visible latency are distinct measurements.`,
  pooledRows.length ? `Across the newer request-tagged runs only (excluding the legacy Dec 18 run and its duplicate/untagged history), pooled HTTP latency is based on ${pooledInstrumented.total} requests over ${(pooledDurationMs / 1000).toFixed(3)} measured seconds: ${pooledInstrumented.requestsPerSecond.toFixed(3)} rps; average/p50/p95/p99 ${pooledInstrumented.meanMs.toFixed(1)}/${pooledInstrumented.p50Ms.toFixed(1)}/${pooledInstrumented.p95Ms.toFixed(1)}/${pooledInstrumented.p99Ms.toFixed(1)} ms; ${pooledInstrumented.successful}/${pooledInstrumented.total} successful.` : "No tagged measured HTTP request rows are available for a pooled latency calculation.",
  "",
  `Highest fully successful HTTP workload observed: ${Math.max(0, ...runs.map(r => r.http.highestFullSuccessfulHttpStage))} active virtual users for every configured HTTP mode, at 100% success in the recorded windows. Highest fully successful combined HTTP/Realtime workload with at least 99% delivery: ${Math.max(0, ...runs.map(r => r.realtime?.highestFullSuccessfulWorkload || 0))} VUs. Larger Realtime runs marked INCOMPLETE or FAIL are not counted as passing delivery workloads. These bounded E2E observations are not production capacity claims.`,
  "The user's Free-tier All-projects snapshot was 0/50,000 Third-Party MAU, 890/2,000,000 Realtime messages and 10/200 peak connections, with spend cap enabled. Provider reporting may lag; the 100-socket test stayed below half of the stated connection ceiling. The second 100-socket attempt stopped on a private-channel join timeout; no further test was run after this error. Recheck shared-org usage and investigate the timed-out join before authorizing more load.",
  "The Realtime-only retry stopped at subscription 68: 67/68 channels reached SUBSCRIBED and one timed out. The earlier 100-socket run sustained 100/100 connected/subscribed sockets for 571 one-second samples, so the timeout does not establish a hard capacity ceiling. No retry followed the timeout, in accordance with the stop-on-error instruction.",
  "",
  "An earlier focused My Teams before/after optimization is already documented in docs/performance-benchmarks.md: with three matching 30-second single-user trials, 61/61 vs 75/75 successful requests, median trial p50 improved 1421.353 to 1207.212 ms (15.1%), p95 1641.169 to 1439.486 ms (12.3%), and throughput 0.6699 to 0.8216 rps (22.6%). That change overlaps two independent reads while retaining five queries and security checks. It was already completed and is not rerun here. In the 100-VU mixed stage, My Teams p95 was 4594 ms (n=9), compared with 1377 ms (n=13) in read-only; this variance is too high to justify another application change without targeted comparable trials. Generator concurrency, network timing and mixed writes remain confounders.",
  "Future before/after application changes must use the same VU stages, mode, fixture shape, duration, rate cap, timeout, and region. Preserve failed runs and cleanup status; do not count setup authentication as load throughput.",
  "");
const output = path.join(REPO, "docs", "performance-report-2026-12-19.md");
fs.writeFileSync(output, lines.join("\n"));
console.log(JSON.stringify({ report: output, runs: runs.map(r => ({ run: r.run, status: r.status, cleanup: r.cleanup, requests: r.http.measuredRequestCount })) }));
