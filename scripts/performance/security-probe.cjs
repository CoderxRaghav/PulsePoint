/* eslint-disable @typescript-eslint/no-require-imports -- Isolated hosted authorization probe. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { initializeApp, cert, deleteApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { createClient } = require("@supabase/supabase-js");
const h = require("../../tests/e2e/workspace-browser-run.cjs");
async function main() {
  const [envFile, accountFile] = process.argv.slice(2);
  if (!envFile || !accountFile) throw Error("Explicit isolated env and Admin JSON required");
  const env = h.loadEnv(envFile), account = JSON.parse(fs.readFileSync(accountFile, "utf8"));
  h.assertE2ETarget(env, account); const web = await h.firebaseWebConfig(account);
  const url = "https://mddbbhemdpdwwupyblsq.supabase.co";
  const app = initializeApp({ credential: cert(account), projectId: "pulsepoint-workspace-e2e" }, "hardening-probe");
  const auth = getAuth(app), uid = `e2etest-hardening-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const db = createClient(url, env.WORKSPACE_E2E_SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const checks = [], out = { status: "BLOCKED", observedAt: new Date().toISOString(), supabase: url, firebase: account.project_id, checks, cleanup: "NOT RUN" };
  let created = false;
  try {
    await auth.createUser({ uid, email: `${uid}@example.invalid` }); created = true;
    await auth.setCustomUserClaims(uid, { role: "authenticated", fixture: true });
    const custom = await auth.createCustomToken(uid);
    const exchanged = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${web.apiKey}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: custom, returnSecureToken: true }), signal: AbortSignal.timeout(15000) });
    const data = await exchanged.json(); if (!exchanged.ok || !data.idToken) throw Error("Synthetic sign-in rejected");
    const token = await auth.verifyIdToken(data.idToken, true);
    if (token.uid !== uid || token.aud !== account.project_id || token.iss !== `https://securetoken.google.com/${account.project_id}` || token.role !== "authenticated") throw Error("Token identity mismatch");
    for (const [name, endpoint, method, body] of [
      ["profile read", "/profiles?select=uid&limit=1", "GET"],
      ["profile write bypass", "/profiles", "POST", { uid, profile: { uid, fullName: "E2E Test hardening probe" } }],
      ["bookmark read", "/saved_hackathons?select=user_id&limit=1", "GET"],
      ["team read", "/teams?select=id&limit=1", "GET"],
      ["workspace message read", "/team_messages?select=id&limit=1", "GET"],
      ["caller supplied archive actor", "/rpc/archive_team", "POST", { p_actor_uid: uid, p_team_id: "00000000-0000-4000-8000-000000000000" }],
    ]) {
      const response = await fetch(url + "/rest/v1" + endpoint, { method,
        headers: { apikey: env.WORKSPACE_E2E_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${data.idToken}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const bodyResult = await response.json();
      // PostgREST may hide an unexecutable RPC as a missing schema-cache entry.
      const denied = (response.status === 403 && bodyResult.code === "42501") || (name.includes("archive") && response.status === 404 && bodyResult.code === "PGRST202");
      checks.push({ name, status: denied ? "PASS" : "FAIL", http: response.status, code: bodyResult.code });
    }
    out.status = checks.every(c => c.status === "PASS") ? "PASS" : "FAIL";
  } finally {
    const failures = [];
    // If a regression permitted the insert, clean only the owned synthetic row.
    const row = await db.from("profiles").select("uid,profile").eq("uid", uid).maybeSingle();
    if (row.error) failures.push("profile lookup");
    else if (row.data) {
      if (row.data.profile?.uid !== uid || row.data.profile?.fullName !== "E2E Test hardening probe") failures.push("profile ownership");
      else if ((await db.from("profiles").delete().eq("uid", uid)).error) failures.push("profile delete");
    }
    if (created) try { const u = await auth.getUser(uid); if (u.email !== `${uid}@example.invalid`) throw Error("Ownership mismatch"); await auth.deleteUser(uid); } catch { failures.push("Firebase cleanup"); }
    out.cleanup = failures.length ? "FAIL" : "PASS"; out.cleanupFailures = failures;
    if (failures.length) out.status = "FAIL";
    await deleteApp(app);
    fs.mkdirSync("test-results/security-hardening", { recursive: true });
    fs.writeFileSync(path.join("test-results/security-hardening", `hosted-denials-${Date.now()}.json`), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out));
  }
  if (out.status !== "PASS") process.exitCode = 1;
}
main().catch(() => { console.error("Hosted probe blocked or failed; inspect sanitized evidence"); process.exitCode = 1; });
