/* eslint-disable @typescript-eslint/no-require-imports -- Direct Node protocol runner. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { spawn, execFileSync } = require("node:child_process");
const { performance, monitorEventLoopDelay } = require("node:perf_hooks");
const { createClient } = require("@supabase/supabase-js");
const { initializeApp, cert, deleteApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { verifyTeamOwnership, teamCleanupDiagnostic, finalizeCleanup } = require("./cleanup.cjs");
const helpers = require("../../tests/e2e/workspace-browser-run.cjs");
const { validateConfig, summary, Budget, reportRequests } = require("./core.cjs");
const REPO = path.resolve(__dirname, "../..");
const URL = "https://mddbbhemdpdwwupyblsq.supabase.co";
const PROJECT = "pulsepoint-workspace-e2e";
const BASE = "http://127.0.0.1:3200";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (ok, message) => { if (!ok) throw Error(message); };
const unwrap = result => { check(!result.error, `Database operation rejected (${result.error?.code || "unknown"})`); return result.data; };
function safeError(error) {
  const name = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error?.name || "") ? error.name : "Error";
  const code = typeof error?.code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(error.code) ? error.code : undefined;
  let message = typeof error?.message === "string" ? error.message : "Unexpected error";
  message = message.replace(/Bearer\s+[^\s"'&]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_TOKEN]")
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|private[_-]?key)\s*[=:]\s*)[^\s,;&]+/gi, "$1[REDACTED]")
    .replace(/([?&](?:key|token|access_token|apikey)=)[^&\s]+/gi, "$1[REDACTED]");
  return { name, ...(code ? { code } : {}), message: message.slice(0, 240) };
}

async function main() {
  const [envFile, accountFile, configFile = path.join(__dirname, "baseline.json")] = process.argv.slice(2);
  check(envFile && accountFile, "Usage: node scripts/performance/run.cjs <isolated-env> <isolated-admin-json> [config.json]");
  const config = validateConfig(JSON.parse(fs.readFileSync(configFile, "utf8")));
  const env = helpers.loadEnv(envFile);
  const account = JSON.parse(fs.readFileSync(accountFile, "utf8"));
  helpers.assertE2ETarget(env, account);
  const web = await helpers.firebaseWebConfig(account); // Live Firebase identity, before mutations.
  const metadata = await fetch(URL + "/rest/v1/", { headers: { apikey: env.WORKSPACE_E2E_SUPABASE_SECRET_KEY }, signal: AbortSignal.timeout(config.timeoutMs) });
  check(metadata.ok, "Live isolated Supabase identity probe rejected");
  const catalog = await metadata.json();
  check(catalog.paths?.["/rpc/archive_team"], "Hosted security hardening must be validated before benchmarks");
  const run = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const tag = `e2etest-perf-${run}`;
  const teamPrefix = `E2E Test Perf ${run}`;
  const directory = path.join(REPO, "test-results/performance", run);
  fs.mkdirSync(directory, { recursive: true });
  const app = initializeApp({ credential: cert(account), projectId: PROJECT }, tag);
  const auth = getAuth(app);
  const db = createClient(URL, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const budget = new Budget(config.rps, config.maxRequests);
  const users = [], teams = [], sockets = [], requests = [];
  let activeWorkload = null;
  const result = { status: "BLOCKED", run, startedAt: new Date().toISOString(),
    commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(), dirtyTree: true,
    sourceSha256: crypto.createHash("sha256").update(execFileSync("git", ["diff", "--", "src"], { cwd: REPO })).digest("hex"),
    config, environment: { app: "local next start, isolated production build", supabase: URL, firebase: PROJECT,
      node: process.version, platform: process.platform, cpuCount: os.cpus().length, totalRamBytes: os.totalmem() },
    authenticationMs: [], stages: [], realtime: [], correctness: [], cleanup: "NOT RUN" };
  const save = () => fs.writeFileSync(path.join(directory, "result.json"), JSON.stringify(result, null, 2));
  const ledger = () => fs.writeFileSync(path.join(directory, "fixture-manifest.json"), JSON.stringify({ tag, teamPrefix, uids: users.map(u => u.uid), teams: teams.map(t => t.id), hackathon: tag }, null, 2));
  let server, appDir, socketMonitor, inflight = 0, peak = 0;
  const loop = monitorEventLoopDelay({ resolution: 20 }); loop.enable();
  const cpuStart = process.cpuUsage(), clockStart = performance.now();
  const durationTimer = setTimeout(() => {
    budget.stopped = true;
    result.abortReason = "Overall run duration budget exhausted";
  }, (config.maxRunSeconds ?? 900) * 1000);
  durationTimer.unref();
  process.once("SIGINT", () => { budget.stopped = true; });
  process.once("SIGTERM", () => { budget.stopped = true; });

  async function api(user, endpoint, method = "GET", body, expected = [200], label = endpoint, headers = {}, timeoutMs = config.timeoutMs) {
    const queueMs = await budget.take();
    const start = performance.now(); inflight++; peak = Math.max(peak, inflight);
    let status, data, ok = false;
    try {
      const response = await fetch(BASE + endpoint, { method, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      status = response.status; data = await response.json(); ok = expected.includes(status);
      if (status === 429 || status >= 500) budget.stopped = true;
    } catch (e) { status = e.name === "TimeoutError" ? "timeout" : "network_error"; budget.stopped = true; }
    finally { inflight--; }
    const row = { label, method, status, ok, actor: users.indexOf(user), ms: performance.now() - start, queueMs,
      ...(activeWorkload ? { workload: { ...activeWorkload } } : {}) };
    requests.push(row);
    if (!ok) result.failedRequest = { ...row, error: typeof data?.error === "string" ? data.error : undefined };
    return { ...row, data };
  }
  const workspace = u => `/api/teams/${u.team.id}/workspace`;
  async function exchange(u) {
    const start = performance.now();
    const custom = await auth.createCustomToken(u.uid);
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(web.apiKey)}`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }), signal: AbortSignal.timeout(config.timeoutMs),
        });
        break;
      } catch (error) {
        if (attempt) throw error;
        result.setupNetworkRetries = (result.setupNetworkRetries || 0) + 1;
        await sleep(2000); // One bounded setup retry; measured API calls never retry silently.
      }
    }
    const data = await response.json(); check(response.ok && data.idToken, "Isolated sign-in rejected");
    const identity = await auth.verifyIdToken(data.idToken, true);
    check(identity.uid === u.uid && identity.sub === u.uid && identity.aud === PROJECT && identity.iss === `https://securetoken.google.com/${PROJECT}` && identity.role === "authenticated", "Token identity mismatch");
    u.token = data.idToken; result.authenticationMs.push(performance.now() - start);
  }
  try {
    const fixtureUsers = Math.max(4, config.stages.at(-1) + config.stages.at(-1) % 2);
    for (let i = 0; i < fixtureUsers; i++) {
      const uid = `${tag}-${i}`;
      await auth.createUser({ uid, email: `${uid}@example.invalid`, displayName: `E2E Test Perf ${i}` });
      const u = { uid }; users.push(u); ledger();
      const current = await auth.getUser(uid);
      check(current.customClaims?.role === undefined, "Unexpected initial synthetic claims");
      await auth.setCustomUserClaims(uid, { ...current.customClaims, role: "authenticated" });
      unwrap(await db.from("profiles").insert({ uid, profile: helpers.profile(uid, `E2E Test Perf ${i}`) }));
      await exchange(u); await sleep(150);
    }
    for (let i = 0; i < users.length; i += 2) {
      const members = users.slice(i, i + 2);
      const leader = members[0];
      const id = unwrap(await db.rpc("create_team_with_project", { p_leader_uid: leader.uid,
        p_team: { team_name: `${teamPrefix} ${teams.length}`, description: "Temporary protocol benchmark team", college: "E2E Test University", max_members: 4, positions_open: 3, recruitment_status: "open", experience_level: "Any", collaboration_preferences: ["Remote"] },
        p_project: { project_name: `${teamPrefix} project`, description: "Synthetic performance fixture", problem_statement: "Measure authenticated collaboration safely", domain: "Developer Tools", category: "Web application", development_stage: "Idea", technologies: ["Next.js"] }, p_required_skills: [] }));
      const team = { id, leader, members }; teams.push(team); ledger();
      for (const u of members) {
        u.team = team;
      }
    }
    unwrap(await db.from("hackathons").insert({ id: tag, slug: tag, title: teamPrefix, source_platform: "Curated", source_url: "https://example.invalid", apply_url: "https://example.invalid", sync_hash: tag, verified: true }));
    appDir = helpers.makeAppCopy(run);
    const measuredRoute = "src/app/api/teams/mine/route.ts";
    if (config.variant === "baseline") {
      // The initial worktree had no edits to this route. Reproduce its exact
      // Git-base body only in the isolated copy; retain current security fixes.
      const originalCommit = "e76867cfaa83085703e915da6eb356d12ba1ec9d";
      const original = execFileSync("git", ["show", `${originalCommit}:${measuredRoute}`], { cwd: REPO });
      fs.writeFileSync(path.join(appDir, measuredRoute), original);
    }
    result.measuredRoute = { path: measuredRoute, variant: config.variant ?? "current",
      sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(appDir, measuredRoute))).digest("hex") };
    const appEnv = { ...process.env };
    for (const key of Object.keys(appEnv)) if (/FIREBASE|SUPABASE|WORKSPACE|GROQ|AI_/.test(key)) delete appEnv[key];
    Object.assign(appEnv, { SUPABASE_URL: URL, SUPABASE_SECRET_KEY: env.WORKSPACE_E2E_SUPABASE_SECRET_KEY,
      SUPABASE_PUBLISHABLE_KEY: env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY, WORKSPACE_REALTIME_ENABLED: "true", WORKSPACE_PRESENCE_ENABLED: "true",
      FIREBASE_ADMIN_PROJECT_ID: PROJECT, FIREBASE_ADMIN_CLIENT_EMAIL: account.client_email, FIREBASE_ADMIN_PRIVATE_KEY: account.private_key });
    for (const [key, value] of Object.entries({ API_KEY: web.apiKey, AUTH_DOMAIN: web.authDomain, PROJECT_ID: web.projectId, STORAGE_BUCKET: web.storageBucket, MESSAGING_SENDER_ID: web.messagingSenderId, APP_ID: web.appId })) appEnv[`NEXT_PUBLIC_FIREBASE_${key}`] = value;
    const next = path.join(appDir, "node_modules/next/dist/bin/next");
    console.log("Building isolated production-mode application; no .env files copied.");
    await helpers.runCommand(process.execPath, [next, "build"], { cwd: appDir, env: appEnv });
    const serverArgs = config.traceServer ? ["--require", path.join(__dirname, "trace-server.cjs"), next, "start", "-p", "3200", "-H", "127.0.0.1"] : [next, "start", "-p", "3200", "-H", "127.0.0.1"];
    server = spawn(process.execPath, serverArgs, { cwd: appDir, env: { ...appEnv, PULSEPOINT_TRACE_PATH: path.join(directory, "dependency-trace.jsonl") }, stdio: ["ignore", "pipe", "pipe"] });
    await helpers.waitForServer(server, BASE);
    server.stdout.on("data", () => {}); server.stderr.on("data", () => {});
    const bootstrap = await api(users[0], workspace(users[0]), "GET", undefined, [200], "setup.coldBootstrap", {}, 30000);
    result.coldBootstrap = { status: bootstrap.status, ms: bootstrap.ms, timeoutMs: 30000,
      note: "Separate cold-start diagnostic; previous attempt exceeded 15s before steady-state measurement. Measured requests retain their 15s timeout." };
    check(bootstrap.ok, "Cold bootstrap rejected");
    for (const team of teams) for (const member of team.members.slice(1)) {
      const joined = await api(member, `/api/teams/${team.id}/join-requests`, "POST", { message: "E2E Test benchmark", preferredRole: "Member" }, [201], "setup.membershipRequest");
      check(joined.ok, "Membership request rejected");
      const accepted = await api(team.leader, `/api/teams/${team.id}/join-requests/${joined.data.requestId}`, "PATCH", { action: "accept" }, [200], "setup.membershipAccept");
      check(accepted.ok, "Membership acceptance rejected");
    }
    const updated = await api(users[0], "/api/profile", "PUT", { profile: { ...helpers.profile(users[0].uid, "E2E Test Perf 0"), headline: "Edited synthetic benchmark profile" } }, [200], "setup.profileEdit");
    check(updated.ok, "Profile edit rejected");
    const matching = await api(users[0], "/api/matching/suggest", "POST", { teamId: teams[0].id }, [200], "setup.matching");
    check(matching.ok, "Matching endpoint rejected");
    for (const u of users) {
      const state = await api(u, workspace(u), "GET", undefined, [200], "setup.state");
      check(state.ok && state.data.realtime?.url === URL && state.data.realtime.presence === true && state.data.topic, "App target or isolated Realtime configuration mismatch");
      u.state = state.data;
      const task = await api(u.team.leader, `/api/teams/${u.team.id}/tasks`, "POST", { title: `E2E Test task ${u.uid}`, assigneeUid: u.uid }, [201], "setup.task");
      check(task.ok, "Task fixture rejected"); u.task = task.data.task;
    }
    const outsider = await api(teams[1].leader, workspace(users[0]), "GET", undefined, [403], "security.crossTeam");
    check(outsider.ok, "Cross-team access was not rejected"); result.correctness.push({ name: "cross-team HTTP isolation", status: "PASS" });
    result.dataset = { initial: { users: users.length, teams: teams.length, tasks: users.length, messages: 0, membersPerTeam: 2 },
      workloadMutatesData: !config.myTeamsOnly };
    async function operation(u, mode, index) {
      if (config.myTeamsOnly) return api(u, "/api/teams/mine", "GET", undefined, [200], "myTeams");
      if (config.messagesOnly) {
        const actor = users[index % 2 ? 2 : 0];
        return api(actor, workspace(actor), "POST", { key: crypto.randomUUID(), body: `${tag} diagnostic ${index}` }, [201], "diagnostic.message");
      }
      const reads = [
        ["profile", "/api/profile"], ["teams", "/api/teams"], ["workspace", workspace(u)],
        ["history", workspace(u) + "?view=messages"], ["tasks", `/api/teams/${u.team.id}/tasks`],
        ["unread", "/api/teams/inbox"], ["activity", workspace(u) + "?view=activity"],
        ["hackathons", "/api/hackathons"], ["bookmarks", "/api/hackathons/saved"], ["myTeams", "/api/teams/mine"],
      ];
      if (mode === "read" || (mode === "mixed" && index % 3)) {
        const [label, endpoint] = reads[index % reads.length]; return api(u, endpoint, "GET", undefined, [200], label);
      }
      switch (index % 6) {
        case 0: return api(u, workspace(u), "POST", { key: crypto.randomUUID(), body: `${tag} ${crypto.randomUUID()}` }, [201], "message.create");
        case 1: return api(u, `/api/teams/${u.team.id}/tasks/${u.task.id}`, "PATCH", { status: index % 2 ? "in_progress" : "done" }, [200], "kanban.move");
        case 2: return api(u, "/api/hackathons/saved", "POST", { hackathonId: tag }, [200], "bookmark.save");
        case 3: return api(u, "/api/hackathons/saved", "DELETE", { hackathonId: tag }, [200], "bookmark.delete");
        case 4: return api(u, `/api/teams/${u.team.id}/tasks/${u.task.id}`, "PATCH", u === u.team.leader ? { details: `E2E Test update ${index}`, assigneeUid: u.uid } : { status: "done" }, [200], "task.update");
        default: return u === u.team.leader ? api(u, `/api/teams/${u.team.id}/tasks`, "POST", { title: `E2E Test new task ${index}` }, [201], "task.create") : api(u, `/api/teams/${u.team.id}/tasks/${u.task.id}`, "PATCH", { status: "todo" }, [200], "task.memberStatus");
      }
    }
    for (const concurrency of config.stages) for (const mode of (config.modes ?? ["read", "write", "mixed"])) for (let trial = 1; trial <= (config.trials ?? 1); trial++) {
      let sequence = 0;
      async function period(seconds) {
        const start = performance.now(), offset = requests.length; peak = 0;
        await Promise.all(users.slice(0, concurrency).map(async (u, i) => {
          await sleep(i * 100); // Controlled stagger, no instant connection/request burst.
          while (performance.now() - start < seconds * 1000 && !budget.stopped) await operation(u, mode, sequence++);
        }));
        const durationMs = performance.now() - start;
        const rows = requests.slice(offset);
        return { durationMs, rows, peakConcurrentRequests: peak };
      }
      activeWorkload = { mode, trial, virtualUsers: concurrency, phase: "warmup" };
      const warmup = await period(config.warmupSeconds);
      if (budget.stopped) {
        result.stages.push({ mode, trial, virtualUsers: concurrency, activeUsers: 0, status: "NOT RUN",
          reason: "Warm-up failed; measured window was not started", warmup: reportRequests(warmup.rows, warmup.durationMs) });
        throw Error("Warm-up failed; higher stages aborted");
      }
      activeWorkload.phase = "measured";
      const measured = await period(config.seconds);
      const endpoints = {};
      for (const label of new Set(measured.rows.map(r => r.label))) endpoints[label] = reportRequests(measured.rows.filter(r => r.label === label), measured.durationMs);
      const stats = reportRequests(measured.rows, measured.durationMs);
      result.stages.push({ mode, trial, virtualUsers: concurrency, activeUsers: new Set(measured.rows.map(r => r.actor)).size, peakConcurrentRequests: measured.peakConcurrentRequests,
        durationMs: measured.durationMs, status: stats.total && stats.successRate >= .99 ? "PASS" : "FAIL", ...stats, endpoints });
      activeWorkload = null;
      save(); console.log(`${mode} trial=${trial} users=${concurrency} requests=${stats.total} p95=${stats.p95Ms?.toFixed(1)}ms peakRequests=${measured.peakConcurrentRequests}`);
      check(!budget.stopped && stats.successRate >= .99, "Stage failed; higher stages aborted");
      await sleep(1000);
    }
    if (config.skipRealtime) { check(!budget.stopped, result.abortReason || "Run aborted"); result.status = "PASS"; return; }
    // Same monotonic clock for submit, notification, and persisted recipient observation.
    const rt = { status: "FAIL", authenticatedConnections: 0, attemptedPrivateSubscriptions: 0, successfulPrivateSubscriptions: 0,
      plannedMessages: teams.length * config.realtimeSamplesPerTeam, expected: 0, delivered: 0, duplicatePersistedMessages: 0, notificationCallbacks: 0,
      chatSamplesMs: [], notificationSamplesMs: [], presenceSamplesMs: [], typingSamplesMs: [], apiSamplesMs: [],
      kanbanSamplesMs: [], activitySamplesMs: [], unreadSamplesMs: [], recoverySamplesMs: [], channelStatusCounts: {},
      joinAttempts: [], joinStages: [], joinErrors: [] };
    result.realtime.push(rt);
    activeWorkload = { mode: "realtime", trial: 1, virtualUsers: users.length, phase: "realtime" };
    let stageIndex = 0, stageLatencyStart = 0;
    for (const team of teams) for (const u of team.members) {
      const client = createClient(URL, env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY, { accessToken: async () => u.token, auth: { persistSession: false, autoRefreshToken: false }, realtime: { timeout: 10000 } });
      sockets.push(client); u.client = client; await client.realtime.setAuth(u.token);
      const channel = client.channel(u.state.topic, { config: { private: true, presence: { key: String(u.state.self) } } });
      u.events = []; channel.on("broadcast", { event: "messages" }, () => u.events.push(performance.now()));
      u.taskEvents = []; channel.on("broadcast", { event: "tasks" }, () => u.taskEvents.push(performance.now()));
      channel.on("presence", { event: "sync" }, () => {});
      const started = performance.now();
      const attempt = { attempt: rt.attemptedPrivateSubscriptions + 1, targetStage: config.stages[stageIndex], result: "PENDING", statusTransitions: [] };
      rt.attemptedPrivateSubscriptions++;
      let joinError;
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            attempt.result = "RUNNER_TIMEOUT";
            reject(Error("Private join timed out"));
          }, config.timeoutMs);
          channel.subscribe((status, error) => {
            u.channelState = status;
            rt.channelStatusCounts[status] = (rt.channelStatusCounts[status] || 0) + 1;
            attempt.statusTransitions.push({ status, elapsedMs: performance.now() - started,
              errorCode: typeof error?.code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(error.code) ? error.code : undefined });
            if (status === "SUBSCRIBED") { clearTimeout(timer); attempt.result = "SUBSCRIBED"; resolve(); }
            else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
              clearTimeout(timer); attempt.result = status; joinError = { status,
                errorCode: typeof error?.code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(error.code) ? error.code : undefined };
              reject(Error(`Private join failed with ${status}`));
            }
          });
        });
      } catch (error) {
        attempt.elapsedMs = performance.now() - started;
        attempt.errorName = error?.name || "Error";
        rt.joinAttempts.push(attempt);
        rt.joinErrors.push({ attempt: attempt.attempt, targetStage: attempt.targetStage, result: attempt.result,
          elapsedMs: attempt.elapsedMs, ...joinError });
        const targetStage = config.stages[stageIndex];
        rt.joinStages.push({ targetConnections: targetStage, attemptedJoins: rt.attemptedPrivateSubscriptions - stageLatencyStart,
          successfulJoins: rt.successfulPrivateSubscriptions - stageLatencyStart, joinLatencyMs: summary(users.slice(stageLatencyStart, rt.successfulPrivateSubscriptions).map(x => x.joinMs)),
          connectionErrors: 1, status: "STOPPED", error: rt.joinErrors.at(-1) });
        console.error(`Realtime join stopped at attempt ${attempt.attempt}; stage=${targetStage}; status=${attempt.result}; elapsedMs=${attempt.elapsedMs.toFixed(1)}; errorCode=${joinError?.errorCode || "unavailable"}`);
        save();
        throw error;
      }
      attempt.elapsedMs = performance.now() - started;
      rt.successfulPrivateSubscriptions++; rt.authenticatedConnections++;
      u.channel = channel; u.joinMs = performance.now() - started;
      attempt.joinLatencyMs = u.joinMs;
      rt.joinAttempts.push(attempt);
      if (rt.successfulPrivateSubscriptions === config.stages[stageIndex]) {
        const targetStage = config.stages[stageIndex];
        const stageLatencies = users.slice(stageLatencyStart, rt.successfulPrivateSubscriptions).map(x => x.joinMs);
        const stage = { targetConnections: targetStage, attemptedJoins: rt.attemptedPrivateSubscriptions - stageLatencyStart,
          successfulJoins: rt.successfulPrivateSubscriptions - stageLatencyStart, cumulativeConnections: rt.authenticatedConnections,
          joinLatencyMs: summary(stageLatencies), connectionErrors: 0, status: "PASS" };
        rt.joinStages.push(stage);
        console.log(`Realtime join stage PASS: target=${targetStage}; attempted=${stage.attemptedJoins}; successful=${stage.successfulJoins}; joinLatencyMs p50/p95/p99=${stage.joinLatencyMs.p50Ms}/${stage.joinLatencyMs.p95Ms}/${stage.joinLatencyMs.p99Ms}`);
        save(); stageLatencyStart = rt.successfulPrivateSubscriptions; stageIndex++;
      }
      check(await channel.track({ typingUntil: 0 }) === "ok", "Presence tracking rejected");
      await sleep(300); // Bound join and Presence fanout rate.
    }
    rt.joinLatency = summary(users.map(u => u.joinMs));
    rt.connectedAtWorkloadStart = sockets.filter(c => c.realtime.isConnected()).length;
    check(rt.connectedAtWorkloadStart === users.length, "Not all authenticated sockets remain connected");
    rt.peakAuthenticatedConnections = rt.connectedAtWorkloadStart;
    rt.minAuthenticatedConnections = rt.connectedAtWorkloadStart;
    rt.minSubscribedChannels = users.filter(u => u.channelState === "SUBSCRIBED").length;
    rt.connectionSamples = 0;
    rt.fullyConnectedSamples = 0;
    rt.authenticatedConnectionSampleTotal = 0;
    rt.subscribedChannelSampleTotal = 0;
    socketMonitor = setInterval(() => {
      const active = sockets.filter(c => c.realtime.isConnected()).length;
      const subscribed = users.filter(u => u.channelState === "SUBSCRIBED").length;
      rt.connectionSamples++;
      rt.authenticatedConnectionSampleTotal += active;
      rt.subscribedChannelSampleTotal += subscribed;
      if (active === users.length) rt.fullyConnectedSamples++;
      rt.peakAuthenticatedConnections = Math.max(rt.peakAuthenticatedConnections, active);
      rt.minAuthenticatedConnections = Math.min(rt.minAuthenticatedConnections, active);
      rt.minSubscribedChannels = Math.min(rt.minSubscribedChannels, subscribed);
    }, 1000);
    for (const team of teams) {
      const sender = team.leader, recipient = team.members[1];
      check(recipient && recipient !== sender, "Independent recipient required");
      for (let i = 0; i < config.realtimeSamplesPerTeam; i++) {
        await sleep(1500); // Below the app's per-user message limit.
        const start = performance.now(), eventOffset = recipient.events.length;
        const body = `${tag} delivery ${crypto.randomUUID()}`, key = crypto.randomUUID();
        const posted = await api(sender, workspace(sender), "POST", { body, key }, [201], "realtime.message");
        rt.expected++;
        rt.apiSamplesMs.push(posted.ms); check(posted.ok, "Realtime message API rejected");
        const deadline = performance.now() + config.timeoutMs;
        while (recipient.events.length === eventOffset && performance.now() < deadline) await sleep(20);
        if (recipient.events.length === eventOffset) throw Error("Realtime notification delivery timed out");
        rt.notificationSamplesMs.push(recipient.events[eventOffset] - start);
        const history = await api(recipient, workspace(recipient) + "?view=messages", "GET", undefined, [200], "realtime.recipientSync");
        check(history.ok && Array.isArray(history.data), "Recipient history unavailable");
        const matches = history.data.filter(m => m.id === posted.data.id && m.body === body);
        rt.duplicatePersistedMessages += Math.max(0, history.data.filter(m => m.body === body).length - 1);
        if (matches.length === 1) { rt.delivered++; rt.chatSamplesMs.push(performance.now() - start); }
        const inbox = await api(recipient, "/api/teams/inbox", "GET", undefined, [200], "realtime.unreadSync");
        check(inbox.ok && inbox.data.rooms.some(r => r.team_id === team.id && Number(r.unread) > 0), "Unread state failed to reflect persisted message");
        rt.unreadSamplesMs.push(performance.now() - start);
        // Retry same idempotency key; persistence must return the same durable ID.
        const retry = await api(sender, workspace(sender), "POST", { body, key }, [201], "reliability.retry");
        check(retry.ok && retry.data.id === posted.data.id, "Idempotency regression");
        const read = await api(recipient, workspace(recipient), "POST", { read: posted.data.id }, [200], "read.mark");
        check(read.ok, "Read marker rejected");
      }
      // Correlate task invalidation with persisted board and activity state.
      const taskStart = performance.now(), taskOffset = recipient.taskEvents.length;
      const title = `E2E Test realtime ${crypto.randomUUID()}`;
      const created = await api(sender, `/api/teams/${team.id}/tasks`, "POST", { title, assigneeUid: recipient.uid }, [201], "realtime.taskCreate");
      check(created.ok, "Task creation rejected");
      while (recipient.taskEvents.length === taskOffset && performance.now() - taskStart < config.timeoutMs) await sleep(20);
      check(recipient.taskEvents.length > taskOffset, "Task invalidation missing");
      const board = await api(recipient, `/api/teams/${team.id}/tasks`, "GET", undefined, [200], "realtime.boardSync");
      check(board.ok && board.data.tasks.some(t => t.id === created.data.task.id && t.assignee_uid === recipient.uid), "Assigned task not persisted");
      rt.kanbanSamplesMs.push(performance.now() - taskStart);
      const activity = await api(recipient, workspace(recipient) + "?view=activity", "GET", undefined, [200], "realtime.activitySync");
      check(activity.ok && activity.data.some(a => a.title === title && a.action === "created"), "Task activity missing");
      rt.activitySamplesMs.push(performance.now() - taskStart);
      const conflict = await Promise.all(["in_progress", "done"].map(status => api(sender, `/api/teams/${team.id}/tasks/${created.data.task.id}`, "PATCH", { status }, [200, 409], "reliability.taskConflict", { "If-Unmodified-Since-Version": created.data.task.updated_at })));
      check(conflict.filter(r => r.status === 200).length === 1 && conflict.filter(r => r.status === 409).length === 1, "Concurrent task version conflict was not enforced");
      // Refresh real signed credentials without substituting an emulator token.
      await exchange(recipient); await recipient.client.realtime.setAuth(recipient.token);
      for (const typing of [false, true]) {
        if (!typing) {
          await sender.channel.untrack();
          const removedAt = performance.now();
          while (recipient.channel.presenceState()[String(sender.state.self)]?.length && performance.now() - removedAt < config.timeoutMs) await sleep(20);
          check(!recipient.channel.presenceState()[String(sender.state.self)]?.length, "Presence removal not observed");
        }
        const until = typing ? Date.now() + 5200 : 0, start = performance.now();
        check(await sender.channel.track({ typingUntil: until }) === "ok", "Typing update rejected");
        let observed = false;
        while (performance.now() - start < config.timeoutMs) {
          observed = (recipient.channel.presenceState()[String(sender.state.self)] || []).some(v => v.typingUntil === until);
          if (observed) break; await sleep(20);
        }
        check(observed, "Presence/typing observation timed out");
        (typing ? rt.typingSamplesMs : rt.presenceSamplesMs).push(performance.now() - start);
      }
    }
    rt.notificationCallbacks = users.reduce((n, u) => n + u.events.length, 0);
    rt.connectionStability = {
      samples: rt.connectionSamples,
      peakAuthenticatedConnections: rt.peakAuthenticatedConnections,
      minimumAuthenticatedConnections: rt.minAuthenticatedConnections,
      minimumSubscribedChannels: rt.minSubscribedChannels,
      fullyConnectedSampleRate: rt.connectionSamples ? rt.fullyConnectedSamples / rt.connectionSamples : null,
      meanConnectedSocketRate: rt.connectionSamples && users.length
        ? rt.authenticatedConnectionSampleTotal / (rt.connectionSamples * users.length) : null,
      meanSubscribedChannelRate: rt.connectionSamples && users.length
        ? rt.subscribedChannelSampleTotal / (rt.connectionSamples * users.length) : null,
      channelStatusCounts: { ...rt.channelStatusCounts },
    };
    rt.deliveryRate = rt.delivered / rt.expected; rt.lossRate = 1 - rt.deliveryRate;
    rt.chatLatency = summary(rt.chatSamplesMs); rt.apiLatency = summary(rt.apiSamplesMs);
    rt.notificationLatency = summary(rt.notificationSamplesMs);
    rt.presenceLatency = summary(rt.presenceSamplesMs); rt.typingLatency = summary(rt.typingSamplesMs);
    rt.kanbanLatency = summary(rt.kanbanSamplesMs); rt.activityLatency = summary(rt.activitySamplesMs); rt.unreadLatency = summary(rt.unreadSamplesMs);
    rt.status = rt.deliveryRate >= .99 && !rt.duplicatePersistedMessages ? "PASS" : "FAIL";
    check(rt.status === "PASS", "Realtime delivery objective failed");
    result.correctness.push({ name: "idempotent durable message retries and read markers", status: "PASS" });
    check(!budget.stopped, result.abortReason || "Run aborted");
    result.status = "PASS";
  } catch (error) {
    const diagnostic = safeError(error);
    result.status = "FAIL"; result.stopReason = result.abortReason || diagnostic.message; result.networkCode = error.cause?.code;
    console.error(`Stopped safely: ${diagnostic.name}${diagnostic.code ? ` (${diagnostic.code})` : ""}: ${diagnostic.message}`);
    process.exitCode = 1;
  } finally {
    clearTimeout(durationTimer);
    clearInterval(socketMonitor);
    const activeRealtime = result.realtime.at(-1);
    if (activeRealtime?.connectionSamples && !activeRealtime.connectionStability) {
      activeRealtime.connectionStability = {
        samples: activeRealtime.connectionSamples,
        peakAuthenticatedConnections: activeRealtime.peakAuthenticatedConnections,
        minimumAuthenticatedConnections: activeRealtime.minAuthenticatedConnections,
        minimumSubscribedChannels: activeRealtime.minSubscribedChannels,
        fullyConnectedSampleRate: activeRealtime.fullyConnectedSamples / activeRealtime.connectionSamples,
        meanConnectedSocketRate: activeRealtime.authenticatedConnectionSampleTotal / (activeRealtime.connectionSamples * users.length),
        meanSubscribedChannelRate: activeRealtime.subscribedChannelSampleTotal / (activeRealtime.connectionSamples * users.length),
        channelStatusCounts: { ...activeRealtime.channelStatusCounts },
      };
    }
    if (activeRealtime) {
      activeRealtime.deliveryRate = activeRealtime.expected ? activeRealtime.delivered / activeRealtime.expected : null;
      activeRealtime.unstartedMessages = Math.max(0, activeRealtime.plannedMessages - activeRealtime.expected);
      activeRealtime.failedDeliveries = Math.max(0, activeRealtime.expected - activeRealtime.delivered);
      activeRealtime.chatLatency = summary(activeRealtime.chatSamplesMs);
      activeRealtime.apiLatency = summary(activeRealtime.apiSamplesMs);
      activeRealtime.notificationLatency = summary(activeRealtime.notificationSamplesMs);
      activeRealtime.presenceLatency = summary(activeRealtime.presenceSamplesMs);
      activeRealtime.typingLatency = summary(activeRealtime.typingSamplesMs);
      activeRealtime.kanbanLatency = summary(activeRealtime.kanbanSamplesMs);
      activeRealtime.activityLatency = summary(activeRealtime.activitySamplesMs);
      activeRealtime.unreadLatency = summary(activeRealtime.unreadSamplesMs);
      if (activeRealtime.expected === activeRealtime.plannedMessages && activeRealtime.deliveryRate >= .99 && !activeRealtime.duplicatePersistedMessages) activeRealtime.status = "PASS";
      else if (activeRealtime.deliveryRate >= .99 && !activeRealtime.duplicatePersistedMessages) activeRealtime.status = "INCOMPLETE";
      else activeRealtime.status = "FAIL";
    }
    save(); // Preserve partial evidence even if cleanup or local file removal stalls.
    helpers.stopProcess(server);
    await Promise.allSettled(sockets.map(s => s.removeAllChannels()));
    for (const socket of sockets) socket.realtime.disconnect();
    const errors = [], cleanupDiagnostics = [];
    const cleanupLeaderUids = new Set(users.map(u => u.uid));
    for (let i = 0; i < teams.length; i++) {
      const team = teams[i];
      let operation = "team_lookup";
      try {
        const row = unwrap(await db.from("teams").select("id,team_name,leader_uid").eq("id", team.id).maybeSingle());
        if (row) {
          operation = "ownership_verification";
          verifyTeamOwnership(row, team.id, teamPrefix, cleanupLeaderUids);
          operation = "team_deletion";
          unwrap(await db.from("teams").delete().eq("id", row.id).eq("team_name", row.team_name));
        }
      } catch (error) {
        errors.push("team cleanup failed");
        cleanupDiagnostics.push(teamCleanupDiagnostic(operation, i + 1, error));
      }
    }
    for (const u of users) {
      try { const row = unwrap(await db.from("profiles").select("uid,profile").eq("uid", u.uid).maybeSingle());
        if (row) { check(row.profile?.uid === u.uid && row.profile.fullName?.startsWith("E2E Test Perf"), "Cleanup profile ownership mismatch"); unwrap(await db.from("saved_hackathons").delete().eq("user_id", u.uid)); unwrap(await db.from("profiles").delete().eq("uid", u.uid)); }
      } catch { errors.push("profile cleanup failed"); }
      try { const user = await auth.getUser(u.uid); check(user.email === `${u.uid}@example.invalid` && u.uid.startsWith(tag), "Cleanup Firebase ownership mismatch"); await auth.deleteUser(u.uid); }
      catch (e) { if (e.code !== "auth/user-not-found") errors.push("Firebase cleanup failed"); }
    }
    try { unwrap(await db.from("hackathons").delete().eq("id", tag).eq("title", teamPrefix)); } catch { errors.push("hackathon cleanup failed"); }
    await deleteApp(app);
    if (appDir) helpers.removeAppCopy(appDir);
    if (finalizeCleanup(result, errors, cleanupDiagnostics)) process.exitCode = 1;
    loop.disable();
    result.generator = { peakRssBytes: process.resourceUsage().maxRSS * 1024, cpuMicroseconds: process.cpuUsage(cpuStart),
      wallMs: performance.now() - clockStart, eventLoopP95Ms: loop.percentile(95) / 1e6, eventLoopMaxMs: loop.max / 1e6,
      childAppResources: "NOT MEASURED", totalBudgetedRequests: budget.used, rateCapRps: config.rps,
      limitation: "Intentional rate cap limits achieved throughput; generator and app share one laptop. CPU includes fixture setup, not child build/server CPU." };
    result.authenticationLatency = summary(result.authenticationMs);
    result.finishedAt = new Date().toISOString(); save();
    fs.writeFileSync(path.join(directory, "requests.json"), JSON.stringify(requests));
    console.log(`Evidence: ${directory}; status=${result.status}; cleanup=${result.cleanup}`);
  }
}
main().then(() => {
  // All cleanup and synchronous evidence writes have completed. Some SDKs keep
  // idle transport timers alive; flush stdout and close the owned test process.
  process.stdout.write("", () => process.exit(process.exitCode ?? 0));
}).catch(error => {
  const diagnostic = safeError(error);
  console.error(`Runner blocked or failed during preflight (${diagnostic.name}${diagnostic.code ? `; code=${diagnostic.code}` : ""}): ${diagnostic.message}`);
  console.error("No workload retry is automatic; inspect partial evidence and fixture ownership before any new invocation.");
  process.stdout.write("", () => process.exit(1));
});
