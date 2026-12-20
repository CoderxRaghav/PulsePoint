/*
 * Isolated, two-phase Firebase ID-token security fixtures.
 *
 * prepare-expired creates a real E2E Firebase ID token and stores only a
 * DPAPI-protected copy in an OS-temp directory. It deliberately leaves the
 * synthetic account/team alive until verify-expired is run after the token's
 * real exp claim has passed.
 *
 * This file never prints, reports, or commits the bearer token. It never reads
 * .env.local and refuses a production Supabase target.
 */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const EXPECTED_SUPABASE_URL = "https://mddbbhemdpdwwupyblsq.supabase.co";
const EXPECTED_FIREBASE_PROJECT = "pulsepoint-workspace-e2e";
const PRODUCTION_SUPABASE_REF = "fjbqwnkpqcsqlqeiyqrb";
const [,, command, envFile, serviceAccountFile, fixtureArg] = process.argv;

if (!command || !envFile || !serviceAccountFile || (command === "verify-expired" && !fixtureArg)) {
  console.error("Usage: node tests/e2e/workspace-realtime-security-fixtures.cjs <prepare-expired|verify-expired> <isolated-env-file> <firebase-admin-json> [fixture-path]");
  process.exit(2);
}
if (!["prepare-expired", "verify-expired"].includes(command)) {
  console.error("Unsupported security fixture command.");
  process.exit(2);
}

function loadEnv(file) {
  const result = Object.create(null);
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const at = line.indexOf("=");
    result[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^['"]|['"]$/g, "");
  }
  return result;
}

function assertTarget(env, serviceAccount) {
  if (env.WORKSPACE_E2E_SUPABASE_URL !== EXPECTED_SUPABASE_URL) throw new Error("Supabase E2E target guard failed.");
  if (env.WORKSPACE_E2E_SUPABASE_URL.includes(PRODUCTION_SUPABASE_REF)) throw new Error("Production Supabase reference rejected.");
  if (env.WORKSPACE_REALTIME_ENABLED !== "false") throw new Error("The source E2E Realtime flag must remain false.");
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY || "")) throw new Error("E2E publishable key guard failed.");
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_SECRET_KEY || "")) throw new Error("E2E secret key guard failed.");
  if (serviceAccount.project_id !== EXPECTED_FIREBASE_PROJECT) throw new Error("Firebase E2E project guard failed.");
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firebase Auth Emulator is not allowed.");
  if (process.env.SUPABASE_URL && process.env.SUPABASE_URL !== EXPECTED_SUPABASE_URL) throw new Error("Inherited Supabase target rejected.");
  if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== EXPECTED_FIREBASE_PROJECT) throw new Error("Inherited Firebase target rejected.");
}

function assertFixturePath(file) {
  const root = path.resolve(os.tmpdir());
  const resolved = path.resolve(file);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Fixture must be inside the OS temp directory.");
  const dir = path.dirname(resolved);
  if (!path.basename(dir).startsWith("pulsepoint-workspace-expired-token-")) throw new Error("Fixture ownership guard failed.");
  if (path.basename(resolved) !== "fixture.json") throw new Error("Unexpected fixture filename.");
  return { file: resolved, dir };
}

function protectToken(token) {
  if (process.platform !== "win32") throw new Error("The secure fixture workflow currently requires Windows DPAPI.");
  const script = "$ErrorActionPreference='Stop'; $raw=[Console]::In.ReadToEnd(); $secure=ConvertTo-SecureString -String $raw -AsPlainText -Force; ConvertFrom-SecureString -SecureString $secure";
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    input: token,
    encoding: "utf8",
    maxBuffer: 64 * 1024,
  }).trim();
}

function unprotectToken(encrypted) {
  if (process.platform !== "win32") throw new Error("The secure fixture workflow currently requires Windows DPAPI.");
  const script = [
    "$ErrorActionPreference='Stop';",
    "$secure=ConvertTo-SecureString -String ([Console]::In.ReadToEnd());",
    "$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure);",
    "try {[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)} finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}",
  ].join(" ");
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    input: encrypted,
    encoding: "utf8",
    maxBuffer: 64 * 1024,
  }).trim();
}

function writePrivate(file, value) {
  const handle = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(handle, value, "utf8"); } finally { fs.closeSync(handle); }
  try { fs.chmodSync(file, 0o600); } catch {}
}

async function firebaseWebConfig(serviceAccount) {
  const { GoogleAuth } = require("google-auth-library");
  const auth = new GoogleAuth({
    credentials: { client_email: serviceAccount.client_email, private_key: serviceAccount.private_key },
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const access = await client.getAccessToken();
  const headers = { Authorization: `Bearer ${access.token}` };
  const list = await fetch(`https://firebase.googleapis.com/v1beta1/projects/${EXPECTED_FIREBASE_PROJECT}/webApps`, { headers });
  if (!list.ok) throw new Error(`Firebase Web app lookup failed with HTTP ${list.status}.`);
  const apps = (await list.json()).apps || [];
  if (apps.length !== 1) throw new Error(`Expected one isolated Firebase Web app; found ${apps.length}.`);
  const response = await fetch(`https://firebase.googleapis.com/v1beta1/${apps[0].name}/config`, { headers });
  if (!response.ok) throw new Error(`Firebase Web config lookup failed with HTTP ${response.status}.`);
  const config = await response.json();
  if (config.projectId !== EXPECTED_FIREBASE_PROJECT || !config.apiKey) throw new Error("Firebase Web config identity guard failed.");
  return config;
}

async function exchangeCustomToken(customToken, apiKey) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  });
  const data = await response.json();
  if (!response.ok || !data.idToken) throw new Error(`Firebase ID-token exchange failed with HTTP ${response.status}.`);
  return data.idToken;
}

function profile(uid, name) {
  return {
    uid,
    fullName: name,
    headline: "E2E Security Fixture",
    college: "E2E Test University",
    degree: "B.Tech",
    branch: "CSE",
    academicYear: "3rd year",
    graduationYear: "2027",
    location: "E2E City",
    photoUrl: "",
    skills: [{ name: "Realtime", category: "Programming languages", level: "Experienced" }],
    roles: ["Frontend Developer"],
    interests: ["security"],
    buildGoal: "Validate isolated expired-token rejection",
    experienceLinks: [],
    hoursPerWeek: "10+ hours",
    duration: "Flexible",
    collaboration: ["Remote", "Async"],
    github: "",
    linkedin: "",
    portfolio: "",
    otherLinks: [],
    visibleToStudents: false,
    completed: true,
  };
}

async function createTeam(db, uid, name) {
  const result = await db.rpc("create_team_with_project", {
    p_leader_uid: uid,
    p_team: {
      team_name: name,
      description: "Temporary isolated expired-token fixture team.",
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
      description: "Temporary isolated security fixture project.",
      problem_statement: "Validate expired Firebase ID-token rejection.",
      objectives: ["Validate expired token rejection"],
      domain: "Developer Tools",
      category: "Web application",
      development_stage: "Idea",
      technologies: ["Next.js", "Supabase"],
      github_url: "",
      demo_url: "",
    },
    p_required_skills: [],
  });
  if (result.error || !result.data) throw new Error(`Fixture team creation failed: ${result.error?.code || "no id"}.`);
  return result.data;
}

async function workspaceState(db, team, uid) {
  const result = await db.rpc("workspace_state", { team, actor: uid });
  if (result.error || !result.data?.topic) throw new Error(`Fixture workspace state failed: ${result.error?.code || "empty"}.`);
  return result.data;
}

async function cleanupFixture(db, firebase, state) {
  const row = await db.from("teams").select("id,team_name,leader_uid").eq("id", state.teamId).maybeSingle();
  if (row.error) throw new Error("Fixture team ownership lookup failed.");
  if (row.data && (row.data.id !== state.teamId || row.data.leader_uid !== state.uid || row.data.team_name !== state.teamName)) {
    throw new Error("Fixture team ownership mismatch; cleanup refused.");
  }
  if (row.data) {
    const deleted = await db.from("teams").delete().eq("id", state.teamId).eq("team_name", state.teamName).select("id");
    if (deleted.error) throw new Error("Fixture team cleanup failed.");
  }
  const profileRow = await db.from("profiles").select("uid,profile").eq("uid", state.uid).maybeSingle();
  if (profileRow.error) throw new Error("Fixture profile ownership lookup failed.");
  if (profileRow.data && (profileRow.data.uid !== state.uid || profileRow.data.profile?.uid !== state.uid || profileRow.data.profile?.fullName !== state.fullName)) {
    throw new Error("Fixture profile ownership mismatch; cleanup refused.");
  }
  if (profileRow.data) {
    const deleted = await db.from("profiles").delete().eq("uid", state.uid).select("uid");
    if (deleted.error || deleted.data?.length !== 1) throw new Error("Fixture profile cleanup failed.");
  }
  try { await firebase.deleteUser(state.uid); } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
  }
}

function joinExpired(client, topic) {
  return new Promise((resolve) => {
    const channel = client.channel(topic, { config: { private: true, broadcast: { ack: true } } });
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      resolve({ status, subscribed: status === "SUBSCRIBED", channel });
    };
    channel.subscribe((status) => finish(status));
    setTimeout(() => finish("TIMEOUT"), 8_000);
  });
}

async function prepare(env, serviceAccount) {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const { createClient } = require("@supabase/supabase-js");
  const run = `${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
  const uid = `e2etest-expired-token-${run}`;
  const teamName = `E2E Test Expired Token ${run}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pulsepoint-workspace-expired-token-"));
  const firebaseApp = initializeApp({ credential: cert(serviceAccount), projectId: EXPECTED_FIREBASE_PROJECT }, `workspace-expired-prepare-${run}`);
  const firebase = getAuth(firebaseApp);
  const db = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  let state;
  let createdTeamId;
  try {
    await firebase.createUser({ uid, email: `${uid}@example.invalid`, password: `E2e-${crypto.randomBytes(12).toString("hex")}!aA1`, displayName: "Workspace Expired Token Fixture" });
    await firebase.setCustomUserClaims(uid, { role: "authenticated" });
    const profileResult = await db.from("profiles").upsert({ uid, profile: profile(uid, "Workspace Expired Token Fixture") });
    if (profileResult.error) throw new Error("Fixture profile creation failed.");
    createdTeamId = await createTeam(db, uid, teamName);
    const live = await workspaceState(db, createdTeamId, uid);
    const web = await firebaseWebConfig(serviceAccount);
    const token = await exchangeCustomToken(await firebase.createCustomToken(uid), web.apiKey);
    const decoded = await firebase.verifyIdToken(token);
    if (decoded.iss !== `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT}` || decoded.aud !== EXPECTED_FIREBASE_PROJECT || decoded.sub !== uid) {
      throw new Error("Fixture ID-token claims failed the exact-project guard.");
    }
    const tokenFile = path.join(dir, "id-token.dpapi");
    writePrivate(tokenFile, protectToken(token));
    state = {
      schema: 1,
      kind: "expired-firebase-id-token",
      run,
      uid,
      fullName: "Workspace Expired Token Fixture",
      teamId: createdTeamId,
      teamName,
      topic: live.topic,
      firebaseProject: EXPECTED_FIREBASE_PROJECT,
      supabaseUrl: EXPECTED_SUPABASE_URL,
      tokenFile,
      expiresAt: decoded.exp,
      preparedAt: new Date().toISOString(),
    };
    writePrivate(path.join(dir, "fixture.json"), JSON.stringify(state, null, 2));
    console.log(`EXPIRED_FIXTURE_READY file=${path.join(dir, "fixture.json")} expires_at=${new Date(decoded.exp * 1000).toISOString()}`);
  } catch (error) {
    if (state?.teamId || createdTeamId) await cleanupFixture(db, firebase, state || {
      uid,
      fullName: "Workspace Expired Token Fixture",
      teamId: createdTeamId,
      teamName,
    });
    else {
      try { await db.from("profiles").delete().eq("uid", uid); } catch {}
      try { await firebase.deleteUser(uid); } catch {}
    }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    throw error;
  } finally {
    await firebaseApp.delete();
  }
}

async function verify(env, serviceAccount, fixtureFile) {
  const { file, dir } = assertFixturePath(fixtureFile);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  if (state.kind !== "expired-firebase-id-token" || state.firebaseProject !== EXPECTED_FIREBASE_PROJECT || state.supabaseUrl !== EXPECTED_SUPABASE_URL) throw new Error("Expired fixture identity guard failed.");
  if (path.resolve(state.tokenFile) !== path.join(dir, "id-token.dpapi")) throw new Error("Expired fixture token-file guard failed.");
  const remaining = state.expiresAt - Math.floor(Date.now() / 1000);
  if (remaining >= 0) {
    console.log(`EXPIRED_FIXTURE_WAITING file=${file} expires_at=${new Date(state.expiresAt * 1000).toISOString()}`);
    process.exitCode = 2;
    return;
  }

  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const { createClient } = require("@supabase/supabase-js");
  const appName = `workspace-expired-verify-${state.run}`;
  const firebaseApp = initializeApp({ credential: cert(serviceAccount), projectId: EXPECTED_FIREBASE_PROJECT }, appName);
  const firebase = getAuth(firebaseApp);
  const db = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  let cleaned = false;
  try {
    const token = unprotectToken(fs.readFileSync(state.tokenFile, "utf8"));
    let adminRejected = false;
    let realtimeStatus = "not-run";
    try { await firebase.verifyIdToken(token); } catch (error) {
      adminRejected = error?.code === "auth/id-token-expired" || /expired/i.test(String(error?.message || ""));
    }
    const client = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      accessToken: async () => token,
    });
    const joined = await joinExpired(client, state.topic);
    realtimeStatus = joined.status;
    try { await client.removeAllChannels(); } catch {}
    if (!adminRejected || joined.subscribed) throw new Error(`Expired token rejection failed: admin=${adminRejected}; realtime=${realtimeStatus}.`);
    console.log(`PASS expired signed Firebase ID token rejected; realtime_status=${realtimeStatus}`);
    await cleanupFixture(db, firebase, state);
    fs.rmSync(dir, { recursive: true, force: true });
    cleaned = true;
  } catch (error) {
    if (!cleaned) {
      try {
        await cleanupFixture(db, firebase, state);
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    throw error;
  } finally {
    await firebaseApp.delete();
  }
}

(async () => {
  const env = loadEnv(envFile);
  const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountFile, "utf8"));
  assertTarget(env, serviceAccount);
  if (command === "prepare-expired") await prepare(env, serviceAccount);
  else await verify(env, serviceAccount, fixtureArg);
})().catch((error) => {
  console.error(`FATAL ${error.message || "security fixture failure"}`);
  process.exitCode = 1;
});
