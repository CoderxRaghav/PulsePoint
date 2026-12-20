"use strict";

const fs = require("node:fs");
const { test, expect } = require("@playwright/test");

const stateFile = process.env.WORKSPACE_BROWSER_STATE_FILE;
if (!stateFile || !fs.existsSync(stateFile)) throw new Error("Workspace browser state file is missing.");
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
if (!state.alphaTeam || !state.betaTeam || !state.users?.A || !state.users?.B || !state.users?.C) {
  throw new Error("Workspace browser fixture identity guard failed.");
}
const baseURL = process.env.WORKSPACE_BROWSER_BASE_URL;
const supabaseURL = "https://mddbbhemdpdwwupyblsq.supabase.co";
const firebaseProject = "pulsepoint-workspace-e2e";
const productionRef = "fjbqwnkpqcsqlqeiyqrb";

let aContext;
let bContext;
let cContext;
let a;
let b;
let c;
const unexpectedRequests = new Set();
const latencySamples = [];

function allowedBrowserRequest(raw) {
  const url = new URL(raw);
  if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:") return true;
  if (url.origin === baseURL) return true;
  if (url.origin === supabaseURL) return true;
  const host = url.hostname;
  return host === "identitytoolkit.googleapis.com" ||
    host === "securetoken.googleapis.com" ||
    host === "firebaseinstallations.googleapis.com" ||
    host === "firebase.googleapis.com" ||
    host === "www.googleapis.com" ||
    host === "apis.google.com" ||
    host === `${firebaseProject}.firebaseapp.com` ||
    host === `${firebaseProject}.web.app` ||
    host === "firebasestorage.googleapis.com";
}

function guardContext(context) {
  context.on("request", (request) => {
    const raw = request.url();
    if (raw.includes(productionRef) || raw.includes("pulse-point-mocha.vercel.app")) {
      unexpectedRequests.add("production-target");
    } else if (!allowedBrowserRequest(raw)) {
      const url = new URL(raw);
      unexpectedRequests.add(`${url.protocol}//${url.host}`);
    }
  });
}

async function signIn(page, user, teamId, view = "chat") {
  const next = `/teams/${teamId}?view=${view}`;
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email address").fill(user.email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/teams/${teamId}`));
  await expect(page.getByRole("navigation", { name: "Team workspace" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible({ timeout: 30_000 });
}

function workspaceNav(page) {
  return page.getByRole("navigation", { name: "Team workspace" });
}

function taskCard(page, title) {
  return page.locator("li").filter({ hasText: title }).first();
}

async function getIdToken(uid) {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const app = initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY,
    }),
    projectId: firebaseProject,
  }, `workspace-browser-token-${uid}`);
  try {
    const custom = await getAuth(app).createCustomToken(uid);
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(process.env.NEXT_PUBLIC_FIREBASE_API_KEY)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: custom, returnSecureToken: true }),
    });
    const data = await response.json();
    if (!response.ok || !data.idToken) throw new Error("E2E token exchange failed.");
    return data.idToken;
  } finally {
    await app.delete();
  }
}

async function revokeFirebaseTokens(uid, token) {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getAuth } = require("firebase-admin/auth");
  const app = initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY,
    }),
    projectId: firebaseProject,
  }, `workspace-browser-revoke-${uid}`);
  try {
    const auth = getAuth(app);
    const decoded = await auth.verifyIdToken(token, true);
    if (decoded.uid !== uid || decoded.aud !== firebaseProject || decoded.iss !== `https://securetoken.google.com/${firebaseProject}`)
      throw new Error("Revocation fixture identity mismatch.");
    // Admin SDK revocation uses the operator's wall clock, whereas auth_time
    // comes from Firebase. A fixed sleep can leave equal timestamps if this
    // laptop's clock is behind. Confirm the actual stored boundary instead.
    const deadline = performance.now() + 30_000;
    while (Math.floor(Date.now() / 1000) <= decoded.auth_time + 1) {
      if (performance.now() > deadline) throw new Error("BLOCKED: clock skew exceeds the bounded revocation fixture wait.");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    await auth.revokeRefreshTokens(uid);
    const user = await auth.getUser(uid);
    if (!(decoded.auth_time * 1000 < Date.parse(user.tokensValidAfterTime)))
      throw new Error("BLOCKED: Firebase has not stored a revocation boundary newer than this token.");
    let code;
    try { await auth.verifyIdToken(token, true); } catch (error) { code = error.code; }
    if (code !== "auth/id-token-revoked") throw new Error("Firebase did not reject the genuinely revoked fixture token.");
    console.log(`REVOCATION_BOUNDARY ${JSON.stringify({ authTime: decoded.auth_time, validAfter: user.tokensValidAfterTime, sdk: code })}`);
  } finally {
    await app.delete();
  }
}

test.describe.serial("Team Workspace browser E2E", () => {
  test.beforeAll(async ({ browser }) => {
    aContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
    bContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "dark" });
    cContext = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light" });
    guardContext(aContext);
    guardContext(bContext);
    guardContext(cContext);
    a = await aContext.newPage();
    b = await bContext.newPage();
    c = await cContext.newPage();
    await Promise.all([
      signIn(a, state.users.A, state.alphaTeam),
      signIn(b, state.users.B, state.alphaTeam),
      signIn(c, state.users.C, state.betaTeam),
    ]);
    await expect(a.getByLabel("Online teammates")).toContainText(state.users.B.name);
    await expect(b.getByLabel("Online teammates")).toContainText(state.users.A.name);
  });

  test.afterAll(async () => {
    for (const context of [aContext, bContext, cContext]) {
      try { await context?.close(); } catch {}
    }
    if (latencySamples.length) console.log(`LATENCY ${JSON.stringify(latencySamples)}`);
    if (unexpectedRequests.size) throw new Error(`Unexpected browser network targets: ${[...unexpectedRequests].join(", ")}`);
  });

  test("chat, history, ordering, retry deduplication, unread and invalid input", async () => {
    const first = `browser chat A ${state.run}`;
    const firstStarted = Date.now();
    await a.getByRole("textbox", { name: "Message" }).fill(first);
    await a.getByRole("button", { name: "Send", exact: true }).click();
    await expect(b.getByLabel("Chat history")).toContainText(first);
    latencySamples.push({ event: "A-to-B message", ms: Date.now() - firstStarted });

    const second = `browser chat B ${state.run}`;
    const secondStarted = Date.now();
    await b.getByRole("textbox", { name: "Message" }).fill(second);
    await b.getByRole("button", { name: "Send", exact: true }).click();
    await expect(a.getByLabel("Chat history")).toContainText(second);
    latencySamples.push({ event: "B-to-A message", ms: Date.now() - secondStarted });

    const messages = await a.getByLabel("Chat history").locator("[data-message]").allTextContents();
    expect(messages.join(" ").indexOf(first)).toBeLessThan(messages.join(" ").indexOf(second));
    await b.reload();
    await expect(b.getByLabel("Chat history")).toContainText(first);
    await expect(b.getByLabel("Chat history")).toContainText(second);

    let firstPost = true;
    await a.route(/\/api\/teams\/[^/]+\/workspace$/, async (route) => {
      if (firstPost && route.request().method() === "POST") {
        firstPost = false;
        await route.abort();
      } else {
        await route.continue();
      }
    });
    const retryMessage = `browser retry ${state.run}`;
    await a.getByRole("textbox", { name: "Message" }).fill(retryMessage);
    await a.getByRole("button", { name: "Send", exact: true }).click();
    const outgoing = a.getByRole("status").filter({ hasText: retryMessage });
    await expect(outgoing).toContainText(retryMessage);
    await outgoing.getByRole("button", { name: "Retry send" }).click();
    await expect(b.getByLabel("Chat history")).toContainText(retryMessage);
    await a.unroute(/\/api\/teams\/[^/]+\/workspace$/);
    await expect(b.getByLabel("Chat history").locator("[data-message]").filter({ hasText: retryMessage })).toHaveCount(1);

    await workspaceNav(b).getByRole("button", { name: "Tasks", exact: true }).click();
    const unreadMessage = `browser unread ${state.run}`;
    await a.getByRole("textbox", { name: "Message" }).fill(unreadMessage);
    await a.getByRole("button", { name: "Send", exact: true }).click();
    const chatTab = workspaceNav(b).getByRole("button", { name: /Chat/ });
    await expect(chatTab).toContainText("1");
    await chatTab.click();
    await expect(b.getByLabel("Chat history")).toContainText(unreadMessage);
    await expect(chatTab).not.toContainText("1");

    const token = await getIdToken(state.users.A.uid);
    const invalid = await a.evaluate(async ({ team, token }) => {
      const response = await fetch(`/api/teams/${team}/workspace`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ body: "x".repeat(2001), key: crypto.randomUUID() }),
      });
      return response.status;
    }, { team: state.alphaTeam, token });
    expect(invalid).toBe(400);
  });

  test("presence, typing expiry, multi-tab deduplication and offline presence", async () => {
    const bSecondContext = await bContext.browser().newContext({ viewport: { width: 900, height: 700 } });
    guardContext(bSecondContext);
    const bSecond = await bSecondContext.newPage();
    await signIn(bSecond, state.users.B, state.alphaTeam);
    await expect(a.getByLabel("Online teammates")).toContainText("2 online");
    await a.getByRole("textbox", { name: "Message" }).fill("typing from A");
    await expect(b.getByText(new RegExp(`${state.users.A.name} is typing`))).toBeVisible();
    await a.getByRole("textbox", { name: "Message" }).fill("");
    await expect(b.getByText(new RegExp(`${state.users.A.name} is typing`))).toHaveCount(0, { timeout: 8_000 });
    await new Promise((resolve) => setTimeout(resolve, 3_200));
    await a.getByRole("textbox", { name: "Message" }).fill("typing expiry from A");
    await expect(b.getByText(new RegExp(`${state.users.A.name} is typing`))).toBeVisible();
    await expect(b.getByText(new RegExp(`${state.users.A.name} is typing`))).toHaveCount(0, { timeout: 9_000 });
    await bSecondContext.close();
    await expect(a.getByLabel("Online teammates")).toContainText("2 online");
    await bContext.setOffline(true);
    await expect(b.locator('span[role="status"]').filter({ hasText: "Offline" })).toBeVisible({ timeout: 8_000 });
    const recovered = `browser offline recovery ${state.run}`;
    await a.getByRole("textbox", { name: "Message" }).fill(recovered);
    await a.getByRole("button", { name: "Send", exact: true }).click();
    await expect(a.getByLabel("Chat history")).toContainText(recovered);
    await bContext.setOffline(false);
    await b.reload();
    await expect(b.locator('span[role="status"]').filter({ hasText: "Live" })).toBeVisible({ timeout: 15_000 });
    await expect(b.getByLabel("Chat history")).toContainText(recovered, { timeout: 15_000 });
  });

  test("Kanban synchronization, edit/delete, stale conflict and permissions", async () => {
    await workspaceNav(a).getByRole("button", { name: "Tasks", exact: true }).click();
    await workspaceNav(b).getByRole("button", { name: "Tasks", exact: true }).click();
    const title = `Browser task ${state.run}`;
    await a.getByPlaceholder("e.g. Draft the onboarding flow").fill(title);
    await a.getByLabel("Assignee").selectOption({ label: state.users.B.name });
    await a.getByLabel("Details").fill("Created through the browser UI.");
    await a.getByRole("button", { name: "Add task", exact: true }).click();
    await expect(a.getByText(title)).toBeVisible();
    await expect(b.getByText(title)).toBeVisible({ timeout: 15_000 });

    const moved = a.getByLabel(`Move ${title}`);
    await moved.selectOption("in_progress");
    await expect(b.getByLabel("In progress").getByText(title)).toBeVisible({ timeout: 15_000 });
    await expect(c.getByText(title)).toHaveCount(0);

    const aSecondContext = await aContext.browser().newContext({ viewport: { width: 1000, height: 800 } });
    guardContext(aSecondContext);
    const aSecond = await aSecondContext.newPage();
    await signIn(aSecond, state.users.A, state.alphaTeam, "tasks");
    await workspaceNav(aSecond).getByRole("button", { name: "Tasks", exact: true }).click();
    await expect(aSecond.getByText(title)).toBeVisible();
    const cardSecond = taskCard(aSecond, title);
    await cardSecond.getByRole("button", { name: "Edit" }).click();
    const aCard = taskCard(a, title);
    await aCard.getByRole("button", { name: "Edit" }).click();
    await aSecond.getByPlaceholder("e.g. Draft the onboarding flow").fill(`${title} winner`);
    await aSecond.getByRole("button", { name: "Save changes" }).click();
    await expect(b.getByText(`${title} winner`)).toBeVisible({ timeout: 15_000 });
    await a.getByPlaceholder("e.g. Draft the onboarding flow").fill(`${title} stale`);
    await a.getByRole("button", { name: "Save changes" }).click();
    await expect(a.getByRole("alert").filter({ hasText: "Another teammate changed this task" })).toBeVisible();
    await aSecondContext.close();

    a.once("dialog", (dialog) => dialog.accept());
    await taskCard(a, `${title} winner`).getByRole("button", { name: "Delete" }).click();
    await expect(a.getByText(`${title} winner`)).toHaveCount(0, { timeout: 15_000 });
    await expect(b.getByText(`${title} winner`)).toHaveCount(0, { timeout: 15_000 });
  });

  test("activity feed, team isolation, themes and mobile UI", async () => {
    await workspaceNav(a).getByRole("button", { name: "Activity", exact: true }).click();
    await expect(a.getByRole("heading", { name: "Team activity" })).toBeVisible();
    await expect(a.getByText(/created|completed|moved|updated/).first()).toBeVisible();
    await expect(c.getByLabel("Online teammates")).toBeVisible();
    await c.getByRole("button", { name: /Switch to dark mode|Switch to light mode/ }).click();
    await expect(c.locator("html")).toHaveClass(/dark|light/);
    await c.getByRole("button", { name: /Switch to dark mode|Switch to light mode/ }).click();
    await c.goto(`/teams/${state.betaTeam}`);
    await expect(c.getByRole("navigation", { name: "Team workspace" })).toBeVisible();
    await expect(c.getByRole("button", { name: "Archive", exact: true })).toBeVisible();
    c.once("dialog", (dialog) => dialog.accept());
    await c.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(c.getByText("Archived", { exact: true })).toBeVisible();
    await expect(workspaceNav(c).getByRole("button", { name: "Chat", exact: true })).toHaveCount(0);
  });

  test("logout cleans the active browser session and Alpha remains private to C", async () => {
    await c.goto(`/teams/${state.alphaTeam}`);
    await expect(c.getByRole("button", { name: "Request to join" })).toBeVisible();
    await expect(c.getByRole("navigation", { name: "Team workspace" })).toHaveCount(0);
    await workspaceNav(a).getByRole("button", { name: "Chat", exact: true }).click();
    const revokedToken = await getIdToken(state.users.B.uid);
    await revokeFirebaseTokens(state.users.B.uid, revokedToken);
    const revokedApiProbe = await b.evaluate(async ({ token, team }) => {
      const statuses = [];
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await fetch(`/api/teams/${team}/workspace?view=state`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        statuses.push(response.status);
        if (response.status === 401) return { status: response.status, statuses };
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return { status: statuses.at(-1), statuses };
    }, { token: revokedToken, team: state.alphaTeam });
    expect(revokedApiProbe.status, JSON.stringify(revokedApiProbe.statuses)).toBe(401);
    await bContext.close();
    bContext = null;
    b = null;
    await expect(a.getByLabel("Online teammates")).toContainText("1 online", { timeout: 8_000 });
    await a.goto("/profile");
    const signOut = a.getByRole("button", { name: "Sign out" }).first();
    await expect(signOut).toBeVisible();
    await signOut.click();
    await expect(a.getByLabel("Email address")).toBeVisible();
  });
});
