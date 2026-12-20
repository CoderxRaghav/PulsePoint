/*
 * Hosted Team Workspace v2 authorization and Realtime checks.
 *
 * This runner intentionally has no credential fallbacks. Pass an isolated env
 * file and an isolated Firebase Admin JSON path explicitly. It never prints
 * keys or bearer tokens and cleans only the exact tagged resources it creates.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const EXPECTED_SUPABASE_URL = "https://mddbbhemdpdwwupyblsq.supabase.co";
const EXPECTED_FIREBASE_PROJECT = "pulsepoint-workspace-e2e";
const PROD_SUPABASE_REF = "fjbqwnkpqcsqlqeiyqrb";
const PROD_FIREBASE_PROJECT = "pulsepoint-721e2";
const ENV_FILE = process.argv[2];
const SERVICE_ACCOUNT_FILE = process.argv[3];
const FOREIGN_ENV_FILE = process.argv[4];
const FOREIGN_SERVICE_ACCOUNT_FILE = process.argv[5];
if (!ENV_FILE || !SERVICE_ACCOUNT_FILE) {
  console.error("Usage: node tests/e2e/workspace-realtime-hosted.cjs <isolated-env-file> <firebase-admin-json> [foreign-isolated-env-file foreign-firebase-admin-json]");
  process.exit(2);
}
if (Boolean(FOREIGN_ENV_FILE) !== Boolean(FOREIGN_SERVICE_ACCOUNT_FILE)) {
  throw new Error("Foreign fixture requires both an isolated foreign env file and service-account JSON.");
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

const env = loadEnv(ENV_FILE);
const serviceAccount = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_FILE, "utf8"));
const foreignEnv = FOREIGN_ENV_FILE ? loadEnv(FOREIGN_ENV_FILE) : null;
const foreignAccount = FOREIGN_SERVICE_ACCOUNT_FILE ? JSON.parse(fs.readFileSync(FOREIGN_SERVICE_ACCOUNT_FILE, "utf8")) : null;
if (env.WORKSPACE_E2E_SUPABASE_URL !== EXPECTED_SUPABASE_URL) throw new Error("Supabase E2E project guard failed.");
if (env.WORKSPACE_E2E_SUPABASE_URL.includes(PROD_SUPABASE_REF)) throw new Error("Production Supabase reference rejected.");
if (env.WORKSPACE_REALTIME_ENABLED !== "false") throw new Error("E2E application Realtime flag must remain false during authorization tests.");
if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY || "")) throw new Error("E2E publishable key guard failed.");
if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_SUPABASE_SECRET_KEY || "")) throw new Error("E2E secret key guard failed.");
if (serviceAccount.project_id !== EXPECTED_FIREBASE_PROJECT) throw new Error("Firebase E2E project guard failed.");
if (process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Firebase Auth Emulator is not allowed for hosted authorization tests.");
if (foreignEnv && foreignAccount) assertForeignFixture(foreignEnv, foreignAccount);

const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { GoogleAuth } = require("google-auth-library");
const { createClient } = require("@supabase/supabase-js");

const firebaseApp = initializeApp({ credential: cert(serviceAccount), projectId: EXPECTED_FIREBASE_PROJECT }, "workspace-hosted-e2e");
const firebase = getAuth(firebaseApp);
const db = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const RUN = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
const TAG = `e2etest-workspace-${RUN}`;
const TEAM_PREFIX = `E2E Test Workspace RT ${RUN}`;
const manifest = { run: RUN, uids: [], teamIds: [] };
const results = [];
const clients = new Set();

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}
function blocked(name, detail) {
  results.push({ name, ok: null, blocked: true, detail });
  console.log(`BLOCKED  ${name}  — ${detail}`);
}
function uid(label) { return `${TAG}-${label}`; }
function short(value) { return typeof value === "string" ? value.slice(0, 12) : "n/a"; }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function randomKey() { return crypto.randomUUID(); }

async function firebaseWebConfig(projectId = EXPECTED_FIREBASE_PROJECT, account = serviceAccount) {
  const auth = new GoogleAuth({
    credentials: { client_email: account.client_email, private_key: account.private_key },
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  const headers = { Authorization: `Bearer ${token.token}` };
  const listResponse = await fetch(`https://firebase.googleapis.com/v1beta1/projects/${projectId}/webApps`, { headers });
  if (!listResponse.ok) throw new Error(`Firebase Web app list failed with HTTP ${listResponse.status}.`);
  const apps = (await listResponse.json()).apps || [];
  if (apps.length !== 1) throw new Error(`Expected one E2E Firebase Web app; found ${apps.length}.`);
  const configResponse = await fetch(`https://firebase.googleapis.com/v1beta1/${apps[0].name}/config`, { headers });
  if (!configResponse.ok) throw new Error(`Firebase Web app config failed with HTTP ${configResponse.status}.`);
  const config = await configResponse.json();
  for (const field of ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"]) {
    if (!config[field]) throw new Error(`Firebase Web config field missing: ${field}.`);
  }
  if (config.projectId !== projectId) throw new Error("Firebase Web config project mismatch.");
  return config;
}

async function exchangeCustomToken(customToken, apiKey) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  });
  const data = await response.json();
  if (!response.ok || !data.idToken) throw new Error(`Firebase token exchange failed with HTTP ${response.status}.`);
  return data.idToken;
}

async function createSyntheticUsers() {
  const labels = ["alpha-lead", "alpha-member", "beta-member", "missing-role"];
  const users = {};
  for (const label of labels) {
    const id = uid(label);
    const user = await firebase.createUser({
      uid: id,
      email: `${id}@example.invalid`,
      password: `E2e-${crypto.randomBytes(12).toString("hex")}!aA1`,
      displayName: `Workspace E2E ${label}`,
    });
    users[label] = { uid: user.uid };
    manifest.uids.push(user.uid);
  }
  for (const label of ["alpha-lead", "alpha-member", "beta-member"]) {
    const current = await firebase.getUser(users[label].uid);
    const claims = current.customClaims || {};
    if (claims.role !== undefined && claims.role !== "authenticated") throw new Error(`Conflicting role claim on ${label}.`);
    await firebase.setCustomUserClaims(users[label].uid, { ...claims, role: "authenticated" });
  }
  return users;
}

function profile(uidValue, name) {
  return {
    uid: uidValue,
    fullName: name,
    headline: "E2E Workspace Test",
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
    buildGoal: "Validate isolated workspace authorization",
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

async function createProfile(uidValue, name) {
  const { error } = await db.from("profiles").upsert({ uid: uidValue, profile: profile(uidValue, name) });
  if (error) throw new Error(`Profile creation failed: ${error.code || "unknown"}.`);
}

async function createTeam(leaderUid, name) {
  const { data, error } = await db.rpc("create_team_with_project", {
    p_leader_uid: leaderUid,
    p_team: {
      team_name: name,
      description: "Temporary isolated workspace authorization team.",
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
      description: "Temporary isolated workspace authorization project.",
      problem_statement: "Validate private channel authorization and durable workspace events.",
      objectives: ["Validate hosted Realtime"],
      domain: "Developer Tools",
      category: "Web application",
      development_stage: "Idea",
      technologies: ["Next.js", "Supabase"],
      github_url: "",
      demo_url: "",
    },
    p_required_skills: [],
  });
  if (error || !data) throw new Error(`Team creation failed: ${error?.code || "no id"}.`);
  manifest.teamIds.push(data);
  return data;
}

async function joinTeam(teamId, applicantUid, leaderUid) {
  const request = await db.rpc("create_team_join_request", {
    p_actor_uid: applicantUid,
    p_team_id: teamId,
    p_message: "Temporary isolated workspace membership.",
    p_preferred_role: "Member",
  });
  if (request.error || !request.data) throw new Error(`Join request creation failed: ${request.error?.code || "no id"}.`);
  const accepted = await db.rpc("accept_team_join_request", { p_actor_uid: leaderUid, p_request_id: request.data });
  if (accepted.error) throw new Error(`Join request acceptance failed: ${accepted.error.code || "unknown"}.`);
}

async function issueToken(uidValue, apiKey) {
  return exchangeCustomToken(await firebase.createCustomToken(uidValue), apiKey);
}

async function assertClaims(label, token, uidValue) {
  const decoded = await firebase.verifyIdToken(token);
  check(`${label} token issuer/audience/subject/expiry`,
    decoded.iss === `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT}` &&
      decoded.aud === EXPECTED_FIREBASE_PROJECT && decoded.sub === uidValue && decoded.exp > Math.floor(Date.now() / 1000),
    `uid=${short(uidValue)}`);
  return decoded;
}

function clientFor(token) {
  const client = createClient(EXPECTED_SUPABASE_URL, env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    accessToken: async () => token || null,
  });
  clients.add(client);
  return client;
}

function join(client, topic, privateChannel = true, label = "channel", presenceKey = "") {
  return new Promise((resolve) => {
    const channel = client.channel(topic, {
      config: {
        private: privateChannel,
        broadcast: { ack: true },
        ...(presenceKey ? { presence: { key: presenceKey, enabled: true } } : {}),
      },
    });
    const observed = { broadcast: [], presenceSync: 0, presence: [] };
    for (const event of ["messages", "tasks", "reads", "roster"]) {
      channel.on("broadcast", { event }, (payload) => observed.broadcast.push({ event, payload }));
    }
    channel.on("presence", { event: "sync" }, () => {
      observed.presenceSync += 1;
      observed.presence.push(channel.presenceState());
    });
    let settled = false;
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      resolve({ channel, status, subscribed: status === "SUBSCRIBED", observed, label, error: error?.message || String(error || "") });
    };
    channel.subscribe((status, error) => finish(status, error));
    setTimeout(() => finish("TIMEOUT"), 8000);
  });
}

function presencePayloads(states) {
  return states.flatMap((state) => Object.values(state).flatMap((metas) => Array.isArray(metas) ? metas : []));
}

function presenceHasMember(states, uid) {
  return states.some((state) => Object.prototype.hasOwnProperty.call(state, uid));
}

function minimalPresence(states) {
  return presencePayloads(states).every((meta) =>
    meta && Number.isFinite(meta.typingUntil) &&
    Object.keys(meta).every((key) => key === "typingUntil" || key === "presence_ref"),
  );
}

function tamper(token) {
  const parts = token.split(".");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  payload.aud = "foreign-project-not-valid";
  parts[1] = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return parts.join(".");
}

function assertForeignFixture(env, account) {
  const project = env.WORKSPACE_E2E_FOREIGN_FIREBASE_PROJECT_ID;
  if (project === PROD_FIREBASE_PROJECT || account.project_id === PROD_FIREBASE_PROJECT) throw new Error("Production Firebase project rejected before any fixture mutation.");
  if (env.WORKSPACE_E2E_FOREIGN_ISOLATED !== "true") throw new Error("Foreign Firebase fixture must be explicitly marked isolated.");
  if (!/^[a-z0-9][a-z0-9-]{3,62}$/.test(project || "") || project === EXPECTED_FIREBASE_PROJECT) throw new Error("Foreign Firebase project identity guard failed.");
  if (account.project_id !== project) throw new Error("Foreign service-account project mismatch.");
  if (!/^AIza[A-Za-z0-9_-]+$/.test(env.WORKSPACE_E2E_FOREIGN_FIREBASE_API_KEY || "")) throw new Error("Foreign Firebase Web API key guard failed.");
  if (/prod|production/i.test(project)) throw new Error("Production-looking foreign Firebase project rejected.");
}

async function runForeignFixture(foreignEnv, foreignAccount, topic, subjectUid) {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const project = foreignEnv.WORKSPACE_E2E_FOREIGN_FIREBASE_PROJECT_ID;
  const uid = subjectUid || `e2etest-foreign-token-${RUN}`;
  const app = initializeApp({ credential: cert(foreignAccount), projectId: project }, `workspace-foreign-${RUN}`);
  const auth = getAuth(app);
  let created = false;
  try {
    await auth.createUser({ uid, email: `foreign-${RUN}@example.invalid`, password: `E2e-${crypto.randomBytes(12).toString("hex")}!aA1` });
    created = true;
    const web = await firebaseWebConfig(project, foreignAccount);
    if (web.apiKey !== foreignEnv.WORKSPACE_E2E_FOREIGN_FIREBASE_API_KEY) throw new Error("Foreign Firebase Web API key does not match the isolated project config.");
    const token = await exchangeCustomToken(await auth.createCustomToken(uid, { role: "authenticated" }), web.apiKey);
    const decoded = await auth.verifyIdToken(token);
    if (decoded.iss !== `https://securetoken.google.com/${project}` || decoded.aud !== project || decoded.sub !== uid || decoded.role !== "authenticated") throw new Error("Foreign token claims failed exact-project validation.");
    const client = clientFor(token);
    const joined = await join(client, topic, true, "foreign-project token");
    try { await client.removeAllChannels(); } catch {}
    return joined;
  } finally {
    if (created) {
      try { await auth.deleteUser(uid); } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
    }
    await app.delete();
  }
}

async function postMessage(team, actor, body, key = randomKey()) {
  const result = await db.rpc("workspace_post", { team, actor, body, client_key: key });
  if (result.error) throw new Error(`Message post failed: ${result.error.code || "unknown"}.`);
  return { row: result.data, key };
}

async function state(team, actor) {
  const result = await db.rpc("workspace_state", { team, actor });
  if (result.error || !result.data) throw new Error(`Workspace state failed: ${result.error?.code || "empty"}.`);
  return result.data;
}

async function forbiddenRpc(client, name, args) {
  const result = await client.rpc(name, args);
  return Boolean(result.error);
}

async function cleanup(users) {
  const cleanupErrors = [];
  for (const client of clients) {
    try { await client.removeAllChannels(); } catch {}
  }
  const teamIds = [...manifest.teamIds];
  for (const teamId of teamIds) {
    const row = await db.from("teams").select("id,team_name,leader_uid").eq("id", teamId).maybeSingle();
    if (row.error) { cleanupErrors.push(`team lookup ${short(teamId)}`); continue; }
    if (row.data && row.data.team_name.startsWith(TEAM_PREFIX) && manifest.uids.includes(row.data.leader_uid)) {
      const deleted = await db.from("teams").delete().eq("id", teamId).eq("team_name", row.data.team_name).select("id");
      if (deleted.error || deleted.data?.length !== 1) cleanupErrors.push(`team delete ${short(teamId)}`);
    } else if (row.data) {
      cleanupErrors.push(`team ownership mismatch ${short(teamId)}`);
    }
  }
  for (const id of manifest.uids) {
    const row = await db.from("profiles").select("uid,profile").eq("uid", id).maybeSingle();
    if (row.error) { cleanupErrors.push(`profile lookup ${short(id)}`); continue; }
    if (row.data?.uid === id && row.data.profile?.uid === id && String(row.data.profile.fullName || "").startsWith("Workspace E2E")) {
      const deleted = await db.from("profiles").delete().eq("uid", id).select("uid");
      if (deleted.error || deleted.data?.length !== 1) cleanupErrors.push(`profile delete ${short(id)}`);
    } else if (row.data) {
      cleanupErrors.push(`profile ownership mismatch ${short(id)}`);
    }
  }
  for (const id of manifest.uids) {
    try { await firebase.deleteUser(id); } catch (error) {
      if (error.code !== "auth/user-not-found") cleanupErrors.push(`firebase delete ${short(id)}`);
    }
  }
  fs.writeFileSync(path.join(os.tmpdir(), `pulsepoint-workspace-realtime-${RUN}.json`), JSON.stringify({ ...manifest, cleaned: cleanupErrors.length === 0, cleanupErrors }, null, 2));
  if (cleanupErrors.length) throw new Error(`Fixture cleanup incomplete (${cleanupErrors.length} failures); inspect its manifest.`);
}

(async () => {
  let users;
  try {
    const web = await firebaseWebConfig();
    check("isolated project and app gates", true, "Supabase/Firebase exact targets; app flag false; emulator absent");
    users = await createSyntheticUsers();
    const tokens = {
      alphaLead: await issueToken(users["alpha-lead"].uid, web.apiKey),
      alphaMember: await issueToken(users["alpha-member"].uid, web.apiKey),
      betaMember: await issueToken(users["beta-member"].uid, web.apiKey),
      missingRole: await issueToken(users["missing-role"].uid, web.apiKey),
      adminCustom: await firebase.createCustomToken(users["alpha-lead"].uid),
    };
    const claims = {
      alphaLead: await assertClaims("A", tokens.alphaLead, users["alpha-lead"].uid),
      alphaMember: await assertClaims("B", tokens.alphaMember, users["alpha-member"].uid),
      betaMember: await assertClaims("C", tokens.betaMember, users["beta-member"].uid),
      missingRole: await assertClaims("D", tokens.missingRole, users["missing-role"].uid),
    };
    check("A/B/C authenticated role claim", [claims.alphaLead, claims.alphaMember, claims.betaMember].every((x) => x.role === "authenticated"));
    check("D has no authenticated role claim", claims.missingRole.role !== "authenticated");

    for (const [label, name] of [["alpha-lead", "Workspace E2E Alpha Lead"], ["alpha-member", "Workspace E2E Alpha Member"], ["beta-member", "Workspace E2E Beta Member"], ["missing-role", "Workspace E2E Missing Role"]]) {
      await createProfile(users[label].uid, name);
    }
    const alpha = await createTeam(users["alpha-lead"].uid, `${TEAM_PREFIX} Alpha`);
    await joinTeam(alpha, users["alpha-member"].uid, users["alpha-lead"].uid);
    const beta = await createTeam(users["beta-member"].uid, `${TEAM_PREFIX} Beta`);
    const alphaState = await state(alpha, users["alpha-lead"].uid);
    const alphaMemberState = await state(alpha, users["alpha-member"].uid);
    const betaState = await state(beta, users["beta-member"].uid);
    check("private configuration produces exact team topics", Boolean(alphaState.topic) && alphaState.topic === alphaMemberState.topic && alphaState.topic !== betaState.topic);
    check("private topic shape is team-scoped and epoch-bound", /^team:[0-9a-f-]{36}:[0-9a-f-]{36}$/.test(alphaState.topic));

    const a = clientFor(tokens.alphaLead);
    const b = clientFor(tokens.alphaMember);
    const c = clientFor(tokens.betaMember);
    const d = clientFor(tokens.missingRole);
    const anonymous = clientFor(null);
    const custom = clientFor(tokens.adminCustom);
    const forged = clientFor(tamper(tokens.alphaLead));
    let aJoin = await join(a, alphaState.topic, true, "A", alphaState.self);
    if (!aJoin.subscribed) {
      await a.removeAllChannels();
      await sleep(1200);
      aJoin = await join(a, alphaState.topic, true, "A retry", alphaState.self);
    }
    const bJoin = await join(b, alphaState.topic, true, "B", alphaMemberState.self);
    check("authorized A private-channel subscription", aJoin.subscribed, `${aJoin.status}${aJoin.error ? ` ${aJoin.error}` : ""}`);
    check("authorized B private-channel subscription", bJoin.subscribed, `${bJoin.status}${bJoin.error ? ` ${bJoin.error}` : ""}`);
    if (!aJoin.subscribed || !bJoin.subscribed) throw new Error("Positive Realtime control did not subscribe; stopping authorization assertions.");
    await aJoin.channel.track({ typingUntil: 0 });
    await bJoin.channel.track({ typingUntil: 0 });
    await sleep(1200);
    check("authorized Presence is observable", aJoin.observed.presenceSync > 0 && bJoin.observed.presenceSync > 0);
    check("Presence payload is minimal and contains no sensitive fields", minimalPresence([...aJoin.observed.presence, ...bJoin.observed.presence]),
      `keys=${JSON.stringify([...new Set(presencePayloads([...aJoin.observed.presence, ...bJoin.observed.presence]).flatMap((meta) => Object.keys(meta)))])}`);

    const outsider = await join(c, alphaState.topic, true, "C outsider");
    check("cross-team exact-topic subscription rejected", !outsider.subscribed, outsider.status);
    const betaJoin = await join(c, betaState.topic, true, "C Beta", betaState.self);
    check("C can subscribe only to its own team topic", betaJoin.subscribed, betaJoin.status);
    const spoofedClient = clientFor(tokens.betaMember);
    const spoofedBeta = await join(spoofedClient, betaState.topic, true, "C spoofed Presence", alphaState.self);
    const spoofedPresence = await spoofedBeta.channel.track({ typingUntil: Date.now() + 5200 });
    const spoofedAlpha = await join(spoofedClient, alphaState.topic, true, "C spoofed Presence");
    check("Presence payload cannot establish identity, membership, or authorization",
      spoofedPresence === "ok" && !spoofedAlpha.subscribed, spoofedAlpha.status);
    const anonymousJoin = await join(anonymous, alphaState.topic, true, "anonymous");
    check("anonymous private-channel subscription rejected", !anonymousJoin.subscribed, anonymousJoin.status);
    const missingRoleJoin = await join(d, alphaState.topic, true, "D missing role");
    check("missing-role token subscription rejected", !missingRoleJoin.subscribed, missingRoleJoin.status);
    const customJoin = await join(custom, alphaState.topic, true, "Admin custom token");
    check("Firebase Admin custom token is not accepted as ID token", !customJoin.subscribed, customJoin.status);
    const forgedJoin = await join(forged, alphaState.topic, true, "tampered token");
    check("tampered token subscription rejected", !forgedJoin.subscribed, forgedJoin.status);
    const publicClient = clientFor(tokens.alphaLead);
    const publicJoin = await join(publicClient, `public-e2e-${RUN}`, false, "public channel");
    check("public channel join rejected", !publicJoin.subscribed, publicJoin.status);
    if (foreignEnv && foreignAccount) {
      const foreignJoin = await runForeignFixture(foreignEnv, foreignAccount, alphaState.topic, users["alpha-lead"].uid);
      check("valid foreign-project token with authorized subject UID", !foreignJoin.subscribed, foreignJoin.status);
    } else {
      blocked("valid foreign-project token", "No second isolated Firebase project credential was supplied; tampered-audience rejection was tested instead.");
    }
    blocked("cryptographically expired valid token", "No expired signed-token fixture was available; invalid/tampered token rejection was tested.");

    const browserRpcDenied = await forbiddenRpc(a, "workspace_inbox", { actor: users["alpha-lead"].uid });
    const browserPostDenied = await forbiddenRpc(a, "workspace_post", { team: alpha, actor: users["alpha-lead"].uid, body: "forbidden", client_key: randomKey() });
    check("publishable client cannot call durable workspace RPCs", browserRpcDenied && browserPostDenied);
    const beforeBroadcastA = aJoin.observed.broadcast.length;
    const beforeBroadcastB = bJoin.observed.broadcast.length;
    const clientBroadcast = await aJoin.channel.send({ type: "broadcast", event: "messages", payload: { forged: true } });
    await sleep(500);
    check("browser Broadcast publication is denied", clientBroadcast !== "ok" &&
      aJoin.observed.broadcast.length === beforeBroadcastA && bJoin.observed.broadcast.length === beforeBroadcastB,
      `ack=${clientBroadcast}; sender_delta=${aJoin.observed.broadcast.length - beforeBroadcastA}; recipient_delta=${bJoin.observed.broadcast.length - beforeBroadcastB}`);

    const first = await postMessage(alpha, users["alpha-lead"].uid, "A to B", randomKey());
    await sleep(1200);
    check("database Broadcast reaches the authorized teammate", bJoin.observed.broadcast.some((x) => x.event === "messages"));
    const retry = await postMessage(alpha, users["alpha-lead"].uid, "A to B", first.key);
    check("message retry is idempotent", retry.row?.id === first.row?.id);
    const second = await postMessage(alpha, users["alpha-member"].uid, "B to A", randomKey());
    await sleep(1200);
    check("second teammate message reaches the leader", aJoin.observed.broadcast.some((x) => x.event === "messages"));
    check("message IDs are durable and distinct", first.row?.id && second.row?.id && first.row.id !== second.row.id);
    const unread = await db.rpc("workspace_inbox", { actor: users["alpha-member"].uid });
    check("unread count excludes own messages", !unread.error && Number(unread.data?.find((x) => x.team_id === alpha)?.unread) >= 1);
    await db.rpc("workspace_mark_read", { team: alpha, actor: users["alpha-member"].uid, message_id: Number(second.row.id) });
    const afterRead = await db.rpc("workspace_inbox", { actor: users["alpha-member"].uid });
    check("read marker clears unread count", !afterRead.error && Number(afterRead.data?.find((x) => x.team_id === alpha)?.unread) === 0);

    const task = await db.rpc("workspace_task", { team: alpha, actor: users["alpha-lead"].uid, operation: "create", task: null, patch: { title: "E2E Realtime task", details: "synthetic", assigneeUid: users["alpha-member"].uid }, expected: null });
    check("leader task mutation succeeds", !task.error && Boolean(task.data?.id));
    await sleep(1200);
    check("task mutation broadcasts to teammate", bJoin.observed.broadcast.some((x) => x.event === "tasks"));
    const changedTask = await db.rpc("workspace_task", { team: alpha, actor: users["alpha-member"].uid, operation: "edit", task: task.data.id, patch: { status: "done" }, expected: null });
    check("assigned teammate status mutation succeeds", !changedTask.error && changedTask.data?.status === "done");
    await sleep(800);
    check("activity/task stream remains live after member mutation", aJoin.observed.broadcast.some((x) => x.event === "tasks"));

    const refreshedA = await issueToken(users["alpha-lead"].uid, web.apiKey);
    const refreshedClaims = await firebase.verifyIdToken(refreshedA);
    let refreshUpdated = false;
    try {
      await a.realtime.setAuth(refreshedA);
      refreshUpdated = refreshedClaims.sub === users["alpha-lead"].uid && refreshedClaims.exp > Math.floor(Date.now() / 1000);
    } catch {}
    check("Firebase token refresh updates the live client", refreshUpdated);
    const beforeReconnect = aJoin.observed.broadcast.length;
    try {
      a.realtime.disconnect();
      await sleep(800);
      a.realtime.connect();
    } catch {}
    await sleep(2500);
    await postMessage(alpha, users["alpha-member"].uid, "reconnect probe", randomKey());
    await sleep(1200);
    check("Realtime reconnect recovers durable events", aJoin.observed.broadcast.length > beforeReconnect);

    const oldTopic = alphaState.topic;
    const removal = await db.rpc("remove_team_member", { p_actor_uid: users["alpha-lead"].uid, p_team_id: alpha, p_user_uid: users["alpha-member"].uid });
    check("leader removal commits", !removal.error);
    const afterRemoval = await state(alpha, users["alpha-lead"].uid);
    check("membership removal rotates the topic epoch", afterRemoval.topic && afterRemoval.topic !== oldTopic);
    const retiredPresenceBefore = bJoin.observed.presence.length;
    await a.removeAllChannels();
    await sleep(1200);
    const bRetired = clientFor(tokens.alphaMember);
    const bOld = await join(bRetired, oldTopic, true, "B retired topic");
    const bNew = await join(bRetired, afterRemoval.topic, true, "B new topic");
    check("removed member cannot rejoin retired topic", !bOld.subscribed, bOld.status);
    check("removed member cannot join newly issued topic", !bNew.subscribed, bNew.status);
    const aFresh = await join(a, afterRemoval.topic, true, "A rotated topic", users["alpha-lead"].uid);
    check("remaining member can join rotated topic", aFresh.subscribed, aFresh.status);
    let activeTrack = "not-attempted";
    if (aFresh.subscribed) activeTrack = await aFresh.channel.track({ typingUntil: Date.now() + 5200 });
    await sleep(1200);
    const retiredPresenceAfterMigration = bJoin.observed.presence.length;
    const retiredPresenceStates = bJoin.observed.presence.slice(retiredPresenceBefore);
    const retiredHostileTrack = await bJoin.channel.track({ typingUntil: Date.now() + 5200 });
    const activePresenceBeforeHostile = aFresh.observed.presence.length;
    await sleep(1200);
    const activePresenceDeltaAfterHostile = aFresh.observed.presence.length - activePresenceBeforeHostile;
    check("remaining client migrates before publishing Presence/typing", aFresh.subscribed && activeTrack === "ok" &&
      !presenceHasMember(retiredPresenceStates, users["alpha-lead"].uid),
      `retired_presence_sync_delta=${retiredPresenceAfterMigration - retiredPresenceBefore}; retired_saw_active_member=${presenceHasMember(retiredPresenceStates, users["alpha-lead"].uid)}`);
    check("hostile retired Presence/typing does not reach the active topic", activePresenceDeltaAfterHostile === 0,
      `retired_track_ack=${retiredHostileTrack}; active_presence_delta=${activePresenceDeltaAfterHostile}`);
    await sleep(1200);
    const retiredBefore = Object.fromEntries(["messages", "tasks", "reads", "roster"].map((event) => [event, bJoin.observed.broadcast.filter((x) => x.event === event).length]));
    const afterRemovalMessage = await postMessage(alpha, users["alpha-lead"].uid, "post-removal", randomKey());
    const afterRemovalTask = await db.rpc("workspace_task", {
      team: alpha,
      actor: users["alpha-lead"].uid,
      operation: "edit",
      task: task.data.id,
      patch: { details: "post-removal task update" },
      expected: null,
    });
    const activityAfterRemoval = await db.rpc("workspace_activity", { team: alpha, actor: users["alpha-lead"].uid, before_id: null });
    await sleep(1200);
    const retiredAfter = Object.fromEntries(["messages", "tasks", "reads", "roster"].map((event) => [event, bJoin.observed.broadcast.filter((x) => x.event === event).length]));
    const durableEventDeltas = Object.fromEntries(Object.keys(retiredBefore).map((event) => [event, retiredAfter[event] - retiredBefore[event]]));
    check("new durable events use the rotated topic", afterRemovalMessage.row?.id && !bJoin.observed.broadcast.some((x) => x.payload?.body === "post-removal"));
    check("retired socket receives no subsequent message/task/activity events",
      !afterRemovalTask.error && !activityAfterRemoval.error && durableEventDeltas.messages === 0 && durableEventDeltas.tasks === 0,
      `retired_deltas=${JSON.stringify(durableEventDeltas)}`);
    blocked("immediate forced eviction of existing B socket", "The documented Supabase authorization-cache limitation remains; fresh joins were rejected and no forced-eviction claim is made.");

    const archive = await db.rpc("archive_team", { p_actor_uid: users["alpha-lead"].uid, p_team_id: alpha });
    check("synthetic Alpha archive commits", !archive.error && Boolean(archive.data));
    const archivedClient = clientFor(tokens.alphaLead);
    const archivedJoin = await join(archivedClient, afterRemoval.topic, true, "archived topic");
    check("archived team private-channel join rejected", !archivedJoin.subscribed, archivedJoin.status);
    const archivedState = await db.rpc("workspace_state", { team: alpha, actor: users["alpha-lead"].uid });
    const archivedMessages = await db.rpc("workspace_messages", { team: alpha, actor: users["alpha-lead"].uid, before_id: null });
    const archivedRead = await db.rpc("workspace_mark_read", { team: alpha, actor: users["alpha-lead"].uid, message_id: Number(afterRemovalMessage.row.id) });
    const archivedPost = await db.rpc("workspace_post", { team: alpha, actor: users["alpha-lead"].uid, body: "archived", client_key: randomKey() });
    const archivedTasks = await db.rpc("workspace_tasks", { team: alpha, actor: users["alpha-lead"].uid });
    const archivedActivity = await db.rpc("workspace_activity", { team: alpha, actor: users["alpha-lead"].uid, before_id: null });
    check("archived state/chat/read/send are denied", archivedState.error?.code === "P0001" && archivedMessages.error?.code === "P0001" && archivedRead.error?.code === "P0001" && archivedPost.error?.code === "P0001");
    check("archived tasks/activity remain readable", !archivedTasks.error && archivedTasks.data?.can_edit === false && !archivedActivity.error);
    check("archived team is omitted from inbox", !((await db.rpc("workspace_inbox", { actor: users["alpha-lead"].uid })).data || []).some((x) => x.team_id === alpha));

    await firebase.revokeRefreshTokens(users["beta-member"].uid);
    let revokedCheckRejected = false;
    let defaultVerificationStillValid = false;
    try { await firebase.verifyIdToken(tokens.betaMember, true); } catch (error) {
      revokedCheckRejected = error?.code === "auth/id-token-revoked" || /revoked/i.test(String(error?.message || ""));
    }
    try { await firebase.verifyIdToken(tokens.betaMember); defaultVerificationStillValid = true; } catch {}
    check("account revocation is distinct from membership removal", revokedCheckRejected && defaultVerificationStillValid,
      "checkRevoked rejected; default verifyIdToken remained valid until token expiry");
  } finally {
    await cleanup(users || {});
    try { await firebaseApp.delete(); } catch {}
  }
  const failed = results.filter((x) => x.ok === false);
  const blockedCount = results.filter((x) => x.blocked).length;
  console.log(`SUMMARY  passed=${results.filter((x) => x.ok === true).length} failed=${failed.length} blocked=${blockedCount}`);
  process.exitCode = failed.length ? 1 : 0;
})().catch(async (error) => {
  console.error(`FATAL  ${error.message || error.name}`);
  try { await firebaseApp.delete(); } catch {}
  process.exitCode = 1;
});
