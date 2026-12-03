import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const [, , officialApp, dailyApp, pluginSource] = process.argv;
const artifacts = process.env.AI_TEST_ARTIFACTS;
assert.ok(
  officialApp && dailyApp && pluginSource && artifacts,
  "Run this smoke test through ai-test.",
);
const { chromium, expect } = createRequire(path.resolve("package.json"))("@playwright/test");
const run = promisify(execFile);
const fixture = await mkdtemp(path.join(tmpdir(), "paseo-daily-smoke-"));
const liveApp = path.join(fixture, "Paseo.app");
const replacementApp = path.join(fixture, "replacement.app");
const daemonHome = path.join(fixture, "daemon");
const profile = path.join(fixture, "profile");
const env = {
  ...process.env,
  PASEO_HOME: daemonHome,
  PASEO_ELECTRON_USER_DATA_DIR: profile,
};
delete env.PASEO_HOST;

const cli = async (...args) => {
  const { stdout } = await run(
    path.join(liveApp, "Contents/Resources/bin/paseo"),
    [...args, "--home", daemonHome, "--json"],
    { env, timeout: 30_000 },
  );
  return JSON.parse(stdout);
};

let child;
let exited;
let browser;
let page;

async function startClient() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const endpoint = `http://127.0.0.1:${port}`;
  child = spawn(path.join(liveApp, "Contents/MacOS/Paseo"), [`--remote-debugging-port=${port}`], {
    env,
    stdio: "inherit",
  });
  exited = once(child, "exit");
  await expect
    .poll(
      async () => {
        const response = await fetch(`${endpoint}/json/version`, {
          signal: AbortSignal.timeout(1_000),
        }).catch(() => null);
        return response?.ok ?? false;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  browser = await chromium.connectOverCDP(endpoint);
  const [context] = browser.contexts();
  page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.waitForFunction(() => window.paseoDesktop?.platform === "darwin");
}

async function stopClient() {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    const result = await Promise.race([exited, delay(20_000, null, { ref: false })]);
    assert.notEqual(result, null, "Paseo did not quit gracefully");
  }
  assert.equal(child.exitCode, 0);
  await browser?.close().catch(() => {});
  child = undefined;
}

const status = () => page.evaluate(() => window.paseoDesktop.invoke("desktop_daemon_status"));
// Paseo 0.19 asks each app to allow a plugin's unsandboxed code once.
async function allowPluginIfAsked() {
  const approval = page.getByTestId("plugin-execution-approval");
  await approval.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  if (!(await approval.isVisible())) return false;
  await approval.getByRole("button", { name: /^(Allow|允许)$/ }).click();
  await expect(approval).toHaveCount(0);
  return true;
}
const composer = () => page.locator("[data-composer-input]:visible").first();

try {
  await mkdir(daemonHome);
  await mkdir(profile);
  await writeFile(
    path.join(daemonHome, "config.json"),
    JSON.stringify({
      pluginsEnabled: true,
      daemon: { listen: "127.0.0.1:0", relay: { enabled: false } },
    }),
  );
  await writeFile(
    path.join(profile, "desktop-settings.json"),
    JSON.stringify({
      version: 1,
      settings: {
        daemon: { manageBuiltInDaemon: true, keepRunningAfterQuit: true },
        updates: { mode: "off" },
      },
      migrations: { daemonStopOnQuitDefaultApplied: true },
    }),
  );
  await run("/usr/bin/ditto", [officialApp, liveApp]);
  await run("/usr/bin/ditto", [dailyApp, replacementApp]);
  await startClient();
  await expect.poll(status, { timeout: 60_000 }).toMatchObject({
    home: daemonHome,
    status: "running",
    desktopManaged: true,
  });
  const before = await cli("daemon", "status");
  const onboarding = page.getByTestId("onboarding-modal").getByRole("dialog");
  await onboarding.getByRole("button", { name: /^(Skip setup|跳过设置)$/ }).click();
  const pluginId = "composer-enhancement";
  const installed = await cli("plugin", "install", path.resolve(pluginSource));
  assert.equal(installed.status, "running");

  const project = path.join(fixture, "workspace");
  await run("git", ["init", "-q", project]);
  await run("git", [
    "-C",
    project,
    "-c",
    "user.name=Smoke",
    "-c",
    "user.email=smoke@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "Initialize smoke fixture",
  ]);
  const { workspaceId } = await cli(
    "workspace",
    "create",
    "--isolation",
    "local",
    "--path",
    project,
  );
  const segment = /^[A-Za-z0-9._~-]+$/.test(workspaceId)
    ? workspaceId
    : `b64_${Buffer.from(workspaceId).toString("base64url")}`;
  const route = `paseo://app/h/${encodeURIComponent(before.serverId)}/workspace/${segment}`;
  await page.goto(route);
  assert.ok(await allowPluginIfAsked(), "Paseo asks before running the installed plugin");
  await page.getByTestId("workspace-new-tab-button").filter({ visible: true }).first().click();
  await page.getByTestId("workspace-new-tab-menu-agent").filter({ visible: true }).first().click();
  const draft = "Draft saved before replacing Paseo";
  await composer().fill(draft);
  if ((await composer().getAttribute("contenteditable")) === "true") {
    await expect(composer()).toHaveText(draft);
  } else {
    await expect(composer()).toHaveValue(draft);
  }
  await composer().blur();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("paseo-drafts") ?? ""))
    .toContain(draft);

  await stopClient();
  assert.equal((await cli("daemon", "status")).pid, before.pid);
  await rename(liveApp, path.join(fixture, "official.app"));
  await rename(replacementApp, liveApp);
  await startClient();
  await expect.poll(status, { timeout: 30_000 }).toMatchObject({
    home: daemonHome,
    status: "running",
    serverId: before.serverId,
  });
  const after = await cli("daemon", "status");
  for (const key of ["pid", "startedAt", "serverId", "home", "listen"]) {
    assert.equal(after[key], before[key], key);
  }
  assert.equal((await cli("plugin", "ls", pluginId))[0]?.status, "running");
  assert.ok(
    (await cli("workspace", "ls")).some((workspace) => workspace.workspaceId === workspaceId),
  );
  await page.goto(route);
  await allowPluginIfAsked();
  await expect(composer()).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  await expect(composer()).toHaveText(draft);
  await page.screenshot({ path: path.join(artifacts, "paseo-daily-restored-draft.png") });
  await cli(
    "daemon",
    "config",
    "set",
    "daemon.agentProfiles",
    JSON.stringify([
      {
        id: "daily-investigator",
        name: "代码调查员",
        provider: "codex",
        icon: "search",
        color: "blue",
      },
      { id: "daily-reviewer", name: "审核员", provider: "codex", icon: "code", color: "red" },
    ]),
  );
  const menu = page.getByTestId("composer-autocomplete-popover");
  await composer().focus();
  await composer().press("Meta+ArrowRight");
  await page.keyboard.insertText(" @代码");
  await menu.getByText("代码调查员", { exact: true }).click();
  await page.keyboard.insertText("调查， @审核");
  await menu.getByText("审核员", { exact: true }).click();
  await page.keyboard.insertText("检查。");
  const references = composer().locator("[data-inline-agent]");
  await expect(references).toHaveText(["代码调查员", "审核员"]);
  await expect(references.nth(0).locator("svg")).toBeVisible();
  await expect(references.nth(1).locator("svg")).toBeVisible();
  await expect(composer()).toContainText(draft);
  await page.screenshot({ path: path.join(artifacts, "paseo-daily-agent-references.png") });
  await page.goto(
    `paseo://app/settings/hosts/${encodeURIComponent(before.serverId)}/plugins/${pluginId}`,
  );
  const agentSwitch = page.getByTestId("composer-enhancement-inline-agents").getByRole("switch");
  await expect(agentSwitch).toBeChecked();
  await agentSwitch.click();
  await expect(agentSwitch).not.toBeChecked();
  await expect(
    page.getByTestId("composer-enhancement-inline-skills").getByRole("switch"),
  ).toBeChecked();
  await expect(
    page.getByTestId("composer-enhancement-inline-images").getByRole("switch"),
  ).toBeChecked();
  await page.reload();
  await expect(agentSwitch).not.toBeChecked();
  await page.goto(route);
  await expect(references).toHaveCount(0);
  await expect(composer()).toHaveText(draft + " 代码调查员 调查， 审核员 检查。");
  assert.equal((await cli("daemon", "status")).pid, before.pid);
  await page.screenshot({ path: path.join(artifacts, "paseo-daily-agent-display-disabled.png") });
  const update = await page.evaluate(() =>
    window.paseoDesktop.invoke("check_app_update", { intent: "manual" }),
  );
  assert.equal(update.hasUpdate, false);
  assert.equal(update.readyToInstall, false);
  await stopClient();
  console.log(
    "Existing daemon, workspace, plugin and unsent draft survived the daily app replacement.",
  );
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, "paseo-daily-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await Promise.race([exited, delay(20_000, null, { ref: false })]).catch(() => {});
  }
  if ((await cli("daemon", "status").catch(() => null))?.pid) await cli("daemon", "stop");
  await rm(fixture, { recursive: true, force: true });
}
