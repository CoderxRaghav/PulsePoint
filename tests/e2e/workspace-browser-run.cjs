/*
 * Isolated Workspace browser E2E launcher.
 *
 * This launcher deliberately does not read .env.local. It builds a temporary
 * application directory without environment files, starts that copy with the
 * explicitly supplied E2E values, runs the dedicated Playwright config, and
 * removes only the tagged fixture resources it created.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const EXPECTED_SUPABASE_URL = "https://mddbbhemdpdwwupyblsq.supabase.co";
const EXPECTED_FIREBASE_PROJECT = "pulsepoint-workspace-e2e";
const PRODUCTION_SUPABASE_REF = "fjbqwnkpqcsqlqeiyqrb";
const REPO = path.resolve(__dirname, "../..");
const ENV_FILE = process.argv[2];
const SERVICE_ACCOUNT_FILE = process.argv[3];
if (require.main === module && (!ENV_FILE || !SERVICE_ACCOUNT_FILE)) {
  console.error("Usage: npm run test:e2e:workspace -- <isolated-env-file> <firebase-admin-json>");
  process.exit(2);
}

function loadEnv(file) {
  const values = {};
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    values[line.slice(0, index).trim()] = line.slice(index + 1).trim().replace(/^["']|["']$/g, "");
  }
  return values;
}

function assertE2ETarget(env, serviceAccount) {
  if (env.WORKSPACE_E2E_SUPABASE_URL !== EXPECTED_SUPABASE_URL) throw new Error("Supabase E2E URL guard failed.");
  if (env.WORKSPACE_E2E_SUPABASE_URL.includes(PRODUCTION_SUPABASE_REF)) throw new Error("Production Supabase reference rejected.");
  if (env.WORKSPACE_REALTIME_ENABLED !== "false") throw new Error("The source E2E flag must be false before browser activation.");
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY || "")) throw new Error("E2E publishable key guard failed.");
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_SECRET_KEY || "")) throw new Error("E2E secret key guard failed.");
  if (serviceAccount.project_id !== EXPECTED_FIREBASE_PROJECT) throw new Error("Firebase E2E project guard failed.");
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firebase Auth Emulator is not allowed.");
  const inherited = [
    ["SUPABASE_URL", process.env.SUPABASE_URL],
    ["NEXT_PUBLIC_FIREBASE_PROJECT_ID", process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID],
    ["FIREBASE_ADMIN_PROJECT_ID", process.env.FIREBASE_ADMIN_PROJECT_ID],
  ];
  for (const [name, value] of inherited) {
    if (value && value !== EXPECTED_SUPABASE_URL && value !== EXPECTED_FIREBASE_PROJECT) {
      throw new Error(`Unexpected inherited ${name} rejected.`);
    }
  }
}

async function firebaseWebConfig(serviceAccount) {
  const { GoogleAuth } = require("google-auth-library");
  const auth = new GoogleAuth({
    credentials: { client_email: serviceAccount.client_email, private_key: serviceAccount.private_key },
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  const headers = { Authorization: `Bearer ${token.token}` };
  const list = await fetch(`https://firebase.googleapis.com/v1beta1/projects/${EXPECTED_FIREBASE_PROJECT}/webApps`, { headers });
  if (!list.ok) throw new Error(`Firebase Web app list failed with HTTP ${list.status}.`);
  const apps = (await list.json()).apps || [];
  if (apps.length !== 1) throw new Error(`Expected one E2E Firebase Web app; found ${apps.length}.`);
  const response = await fetch(`https://firebase.googleapis.com/v1beta1/${apps[0].name}/config`, { headers });
  if (!response.ok) throw new Error(`Firebase Web config failed with HTTP ${response.status}.`);
  const config = await response.json();
  for (const field of ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"]) {
    if (!config[field]) throw new Error(`Firebase Web config field missing: ${field}.`);
  }
  if (config.projectId !== EXPECTED_FIREBASE_PROJECT) throw new Error("Firebase Web config project mismatch.");
  return config;
}

function profile(uid, name) {
  return {
    uid,
    fullName: name,
    headline: "Workspace browser E2E",
    college: "E2E Test University",
    degree: "B.Tech",
    branch: "CSE",
    academicYear: "3rd year",
    graduationYear: "2027",
    location: "E2E City",
    photoUrl: "",
    skills: [{ name: "Realtime", category: "Programming languages", level: "Experienced" }],
    roles: ["Frontend Developer"],
    interests: ["collaboration"],
    buildGoal: "Validate isolated Workspace browser behavior",
    experienceLinks: [],
    hoursPerWeek: "10+ hours",
    duration: "Flexible",
    collaboration: ["Remote", "Async"],
    github: "",
    linkedin: "",
    portfolio: "",
    otherLinks: [],
    visibleToStudents: true,
    completed: true,
  };
}

async function createFixture(env, serviceAccount, run) {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const { createClient } = require("@supabase/supabase-js");
  const firebaseApp = initializeApp({ credential: cert(serviceAccount), projectId: EXPECTED_FIREBASE_PROJECT }, `workspace-browser-${run}`);
  const firebase = getAuth(firebaseApp);
  const db = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const tag = `e2etest-workspace-browser-${run}`;
  const teamPrefix = `E2E Test Workspace Browser ${run}`;
  const state = { run, tag, teamPrefix, uids: [], teamIds: [], users: {}, alphaTeam: "", betaTeam: "" };
  try {
    for (const [label, name, role] of [
      ["A", "Workspace Browser Alpha Lead", "authenticated"],
      ["B", "Workspace Browser Alpha Member", "authenticated"],
      ["C", "Workspace Browser Beta Member", "authenticated"],
      ["D", "Workspace Browser Missing Role", null],
    ]) {
      const uid = `${tag}-${label.toLowerCase()}`;
      const password = `E2e-${crypto.randomBytes(12).toString("hex")}!aA1`;
      const user = await firebase.createUser({ uid, email: `${uid}@example.invalid`, password, displayName: name });
      if (role) await firebase.setCustomUserClaims(user.uid, { role });
      state.users[label] = { uid: user.uid, email: user.email, password, name };
      state.uids.push(user.uid);
      const profileResult = await db.from("profiles").upsert({ uid: user.uid, profile: profile(user.uid, name) });
      if (profileResult.error) throw new Error(`Profile setup failed for ${label}: ${profileResult.error.code || "unknown"}.`);
    }

    async function createTeam(leader, name) {
      const result = await db.rpc("create_team_with_project", {
        p_leader_uid: leader,
        p_team: {
          team_name: name,
          description: "Temporary isolated Workspace browser team.",
          college: "E2E Test University",
          max_members: 4,
          positions_open: 3,
          recruitment_status: "open",
          experience_level: "Any",
          beginner_friendly: false,
          collaboration_preferences: ["Remote", "Async"],
          hackathon_name: "",
          logo_url: "",
        },
        p_project: {
          project_name: `${name} Project`,
          description: "Temporary isolated Workspace browser project.",
          problem_statement: "Validate browser chat and Kanban synchronization.",
          objectives: ["Validate Workspace browser behavior"],
          domain: "Developer Tools",
          category: "Web application",
          development_stage: "Idea",
          technologies: ["Next.js", "Supabase"],
          github_url: "",
          demo_url: "",
        },
        p_required_skills: [],
      });
      if (result.error || !result.data) throw new Error(`Team setup failed: ${result.error?.code || "no id"}.`);
      state.teamIds.push(result.data);
      return result.data;
    }

    async function joinTeam(team, applicant, leader) {
      const request = await db.rpc("create_team_join_request", {
        p_actor_uid: applicant,
        p_team_id: team,
        p_message: "Temporary isolated browser membership.",
        p_preferred_role: "Member",
      });
      if (request.error || !request.data) throw new Error("Join request setup failed.");
      const accepted = await db.rpc("accept_team_join_request", { p_actor_uid: leader, p_request_id: request.data });
      if (accepted.error) throw new Error(`Join acceptance setup failed: ${accepted.error.code || "unknown"}.`);
    }

    state.alphaTeam = await createTeam(state.users.A.uid, `${teamPrefix} Alpha`);
    state.betaTeam = await createTeam(state.users.C.uid, `${teamPrefix} Beta`);
    await joinTeam(state.alphaTeam, state.users.B.uid, state.users.A.uid);
    return { state, firebaseApp };
  } catch (error) {
    await cleanupFixture(db, firebase, firebaseApp, state);
    throw error;
  }
}

async function cleanupFixture(db, firebase, firebaseApp, state) {
  let teams = 0;
  let profiles = 0;
  let firebaseUsers = 0;
  try {
    for (const teamId of [...new Set(state.teamIds.filter(Boolean))]) {
      const row = await db.from("teams").select("id,team_name,leader_uid").eq("id", teamId).maybeSingle();
      if (row.error) throw new Error(`Cleanup team lookup failed: ${row.error.code || "unknown"}.`);
      if (row.data && row.data.team_name.startsWith(state.teamPrefix) && state.uids.includes(row.data.leader_uid)) {
        const deleted = await db.from("teams").delete().eq("id", teamId).eq("team_name", row.data.team_name).select("id");
        if (deleted.error) throw new Error(`Cleanup team delete failed: ${deleted.error.code || "unknown"}.`);
        teams += deleted.data?.length || 0;
      } else if (row.data) {
        throw new Error("Cleanup ownership mismatch for team.");
      }
    }
    for (const uid of state.uids) {
      const row = await db.from("profiles").select("uid,profile").eq("uid", uid).maybeSingle();
      if (row.error) throw new Error(`Cleanup profile lookup failed: ${row.error.code || "unknown"}.`);
      if (row.data?.uid === uid && row.data.profile?.uid === uid && String(row.data.profile.fullName || "").startsWith("Workspace Browser")) {
        const deleted = await db.from("profiles").delete().eq("uid", uid).select("uid");
        if (deleted.error) throw new Error(`Cleanup profile delete failed: ${deleted.error.code || "unknown"}.`);
        profiles += deleted.data?.length || 0;
      } else if (row.data) {
        throw new Error("Cleanup ownership mismatch for profile.");
      }
    }
    for (const uid of state.uids) {
      try {
        await firebase.deleteUser(uid);
        firebaseUsers += 1;
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
    }
    console.log(`CLEANUP  teams=${teams} profiles=${profiles} firebase_users=${firebaseUsers}`);
  } finally {
    try { await firebaseApp.delete(); } catch {}
  }
}

function makeAppCopy(run) {
  const root = path.join(REPO, "test-results");
  fs.mkdirSync(root, { recursive: true });
  const appDir = fs.mkdtempSync(path.join(root, `isolated-app-${run}-`));
  for (const file of ["package.json", "next.config.ts", "tsconfig.json"]) fs.copyFileSync(path.join(REPO, file), path.join(appDir, file));
  for (const directory of ["src", "public"]) fs.cpSync(path.join(REPO, directory), path.join(appDir, directory), { recursive: true });
  // Share read-only installed dependencies, with both paths inside the documented
  // Turbopack root. Source/config copies contain no .env files. Never npm install
  // in this directory. This avoids copying/deleting the entire dependency tree.
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(appDir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  const configFile = path.join(appDir, "next.config.ts");
  const config = fs.readFileSync(configFile, "utf8");
  if (!config.includes("export default nextConfig;")) throw new Error("Unexpected Next config export.");
  fs.writeFileSync(configFile, config.replace("export default nextConfig;", `nextConfig.turbopack = { ...nextConfig.turbopack, root: ${JSON.stringify(REPO)} };\nexport default nextConfig;`));
  return appDir;
}

function removeAppCopy(appDir) {
  const resolved = path.resolve(appDir);
  if (path.dirname(resolved) !== path.join(REPO, "test-results") || !path.basename(resolved).startsWith("isolated-app-")) throw new Error("Refusing unexpected app cleanup path");
  const dependencyLink = path.join(resolved, "node_modules");
  if (fs.existsSync(dependencyLink)) {
    if (!fs.lstatSync(dependencyLink).isSymbolicLink() || fs.realpathSync(dependencyLink) !== fs.realpathSync(path.join(REPO, "node_modules"))) throw new Error("Unexpected shared dependency target");
    fs.unlinkSync(dependencyLink); // Unlink the verified junction before recursion.
  }
  fs.rmSync(resolved, { recursive: true, force: true });
}

function waitForServer(server, url) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 90_000;
    let output = "";
    const onData = (chunk) => { output += chunk.toString(); };
    server.stdout.on("data", onData);
    server.stderr.on("data", onData);
    const timer = setInterval(async () => {
      if (server.exitCode !== null) {
        clearInterval(timer);
        reject(new Error(`Isolated application exited before readiness: ${output.slice(-1200)}`));
        return;
      }
      if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for isolated application: ${output.slice(-1200)}`));
        return;
      }
      try {
        const response = await fetch(url);
        if (response.status >= 200 && response.status < 500) {
          clearInterval(timer);
          resolve();
        }
      } catch {}
    }, 500);
  });
}

function stopProcess(server) {
  if (!server || server.exitCode !== null) return;
  if (process.platform === "win32") {
    require("node:child_process").spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}

function runCommand(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} ${code === null ? `terminated by ${signal}` : `exited with ${code}`}.`));
    });
  });
}

async function main() {
  const sourceEnv = loadEnv(ENV_FILE);
  const serviceAccount = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_FILE, "utf8"));
  assertE2ETarget(sourceEnv, serviceAccount);
  const web = await firebaseWebConfig(serviceAccount);
  const run = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const stateFile = path.join(os.tmpdir(), `pulsepoint-workspace-browser-state-${run}.json`);
  const reportDir = path.join(REPO, "test-results", `workspace-browser-${run}`);
  const appDir = makeAppCopy(run);
  const appEnv = { ...process.env };
  for (const key of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY", "WORKSPACE_REALTIME_ENABLED", "WORKSPACE_PRESENCE_ENABLED", "FIREBASE_ADMIN_PROJECT_ID", "FIREBASE_ADMIN_CLIENT_EMAIL", "FIREBASE_ADMIN_PRIVATE_KEY", "NEXT_PUBLIC_FIREBASE_API_KEY", "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "NEXT_PUBLIC_FIREBASE_PROJECT_ID", "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", "NEXT_PUBLIC_FIREBASE_APP_ID"]) delete appEnv[key];
  Object.assign(appEnv, {
    SUPABASE_URL: EXPECTED_SUPABASE_URL,
    SUPABASE_SECRET_KEY: sourceEnv.WORKSPACE_E2E_SUPABASE_SECRET_KEY,
    SUPABASE_PUBLISHABLE_KEY: sourceEnv.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY,
    WORKSPACE_REALTIME_ENABLED: "true",
    WORKSPACE_PRESENCE_ENABLED: "true",
    FIREBASE_ADMIN_PROJECT_ID: EXPECTED_FIREBASE_PROJECT,
    FIREBASE_ADMIN_CLIENT_EMAIL: serviceAccount.client_email,
    FIREBASE_ADMIN_PRIVATE_KEY: serviceAccount.private_key,
    NEXT_PUBLIC_FIREBASE_API_KEY: web.apiKey,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: web.authDomain,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: web.projectId,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: web.storageBucket,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: web.messagingSenderId,
    NEXT_PUBLIC_FIREBASE_APP_ID: web.appId,
    WORKSPACE_BROWSER_STATE_FILE: stateFile,
    WORKSPACE_BROWSER_REPORT_DIR: reportDir,
    WORKSPACE_BROWSER_BASE_URL: "http://127.0.0.1:3100",
    WORKSPACE_BROWSER_RUN: run,
  });
  let server;
  let exitCode = 1;
  let fixture;
  try {
    fixture = await createFixture(sourceEnv, serviceAccount, run);
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ ...fixture.state, baseURL: appEnv.WORKSPACE_BROWSER_BASE_URL }, null, 2), { mode: 0o600 });
    const nextBin = path.join(appDir, "node_modules", "next", "dist", "bin", "next");
    await runCommand(process.execPath, [nextBin, "build"], { cwd: appDir, env: appEnv });
    server = spawn(process.execPath, [nextBin, "start", "-p", "3100"], {
      cwd: appDir,
      env: appEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForServer(server, appEnv.WORKSPACE_BROWSER_BASE_URL);
    let frontendCompleted = false;
    if (process.argv.includes("--frontend") || process.argv.includes("--frontend-only")) {
      try {
        await require("../../scripts/performance/frontend.cjs").measure({ ...fixture.state, baseURL: appEnv.WORKSPACE_BROWSER_BASE_URL }, reportDir);
        frontendCompleted = true;
      } catch {
        fs.mkdirSync(path.join(reportDir, "frontend"), { recursive: true });
        fs.writeFileSync(path.join(reportDir, "frontend", "summary.json"), JSON.stringify({ status: "BLOCKED", reason: "Frontend probe did not complete; browser regression continues independently" }));
        console.log("Frontend lab probe BLOCKED; continuing the affected browser regression.");
      }
    }
    if (process.argv.includes("--frontend-only")) exitCode = frontendCompleted ? 0 : 1;
    else {
    const cli = path.join(REPO, "node_modules", "@playwright", "test", "cli.js");
    const targeted = process.argv.includes("--revocation-only") ? ["--grep", "logout cleans"] : [];
    const playwright = spawn(process.execPath, [cli, "test", "--config=tests/e2e/workspace-playwright.config.cjs", ...targeted], {
      cwd: REPO,
      env: appEnv,
      stdio: "inherit",
    });
    exitCode = await new Promise((resolve) => playwright.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0))));
    }
  } finally {
    stopProcess(server);
    if (fixture) {
      const db = require("@supabase/supabase-js").createClient(EXPECTED_SUPABASE_URL, sourceEnv.WORKSPACE_E2E_SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
      const { initializeApp, cert } = require("firebase-admin/app");
      const { getAuth } = require("firebase-admin/auth");
      const app = initializeApp({ credential: cert(serviceAccount), projectId: EXPECTED_FIREBASE_PROJECT }, `workspace-browser-cleanup-${run}`);
      await cleanupFixture(db, getAuth(app), app, fixture.state);
    }
    try { fs.rmSync(stateFile, { force: true }); } catch {}
    removeAppCopy(appDir);
  }
  process.exitCode = exitCode;
}

module.exports = { loadEnv, assertE2ETarget, firebaseWebConfig, profile, makeAppCopy, removeAppCopy, waitForServer, stopProcess, runCommand };

if (require.main === module) main().catch((error) => {
  console.error(`FATAL  ${error.message || error.name}`);
  process.exitCode = 1;
});
