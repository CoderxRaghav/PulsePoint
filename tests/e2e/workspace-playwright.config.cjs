"use strict";

const path = require("node:path");
const { defineConfig } = require("@playwright/test");

const run = process.env.WORKSPACE_BROWSER_RUN;
if (!run || !/^\d+-[a-f0-9]+$/.test(run)) throw new Error("Workspace Playwright run guard failed.");
const reportDir = process.env.WORKSPACE_BROWSER_REPORT_DIR;
const baseURL = process.env.WORKSPACE_BROWSER_BASE_URL;
if (!reportDir || !baseURL || !/^http:\/\/127\.0\.0\.1:3100$/.test(baseURL)) {
  throw new Error("Workspace Playwright application target guard failed.");
}

module.exports = defineConfig({
  testDir: path.join(__dirname, "workspace-browser"),
  testMatch: "**/*.spec.cjs",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  outputDir: path.join(reportDir, "artifacts"),
  reporter: [
    ["list"],
    ["html", { outputFolder: path.join(reportDir, "html"), open: "never" }],
  ],
  use: {
    baseURL,
    headless: true,
    screenshot: "only-on-failure",
    video: "off",
    trace: "off",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
});
