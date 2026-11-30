import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const [, , appPath, hostCheckout] = process.argv;
const artifacts = process.env.AI_TEST_ARTIFACTS;
assert.ok(
  appPath && hostCheckout && artifacts,
  "Run through ai-test with the app and host checkout paths",
);

const requireFromHost = createRequire(path.join(path.resolve(hostCheckout), "package.json"));
const { chromium, expect } = requireFromHost("@playwright/test");
const run = promisify(execFile);

const appName = "Paseo Composer Trial";
const resources = path.resolve(appPath, "Contents/Resources");
const profile = path.join(homedir(), "Library/Application Support", appName);
const daemonHome = path.join(profile, "paseo-home");
const bundledCli = path.join(resources, "bin/paseo");
const pluginId = "composer-enhancement";
const pluginSource = path.join(resources, "composer-enhancement-plugin");

async function getLocalPort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

await assert.rejects(lstat(profile), { code: "ENOENT" }, "The test needs a fresh trial profile");
const otherHome = await mkdtemp(path.join(tmpdir(), "paseo-trial-sentinel-"));
const otherConfig = path.join(otherHome, "config.json");
const sentinel = '{"pluginsEnabled":false}\n';
await writeFile(otherConfig, sentinel);

const port = await getLocalPort();
const endpoint = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PASEO_HOME: otherHome,
  PASEO_HOST: "127.0.0.1:1",
};
const cli = async (...args) =>
  JSON.parse((await run(bundledCli, [...args, "--json"], { env })).stdout);
let child;
let exited;
let browser;
let page;

try {
  const coldStart = await cli("daemon", "start", "--timeout", "30");
  assert.equal(coldStart.action, "started");
  assert.equal(coldStart.home, daemonHome);
  assert.match(coldStart.listen, /^127\.0\.0\.1:[1-9]\d*$/);
  assert.notEqual(coldStart.listen, "127.0.0.1:6767");
  assert.notEqual(coldStart.listen, "127.0.0.1:6768");
  assert.equal((await cli("daemon", "config", "get", "daemon.relay.enabled")).value, false);
  await cli("daemon", "stop");

  child = spawn(
    path.resolve(appPath, "Contents/MacOS", appName),
    [`--remote-debugging-port=${port}`],
    { env, stdio: "inherit" },
  );
  exited = once(child, "exit");
  await expect
    .poll(
      async () => {
        const response = await fetch(`${endpoint}/json/version`, {
          signal: AbortSignal.timeout(1000),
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

  const status = () => page.evaluate(() => window.paseoDesktop.invoke("desktop_daemon_status"));
  await expect.poll(status, { timeout: 60_000 }).toMatchObject({
    home: daemonHome,
    status: "running",
    desktopManaged: true,
    listen: /^127\.0\.0\.1:[1-9]\d*$/,
  });
  const { listen, serverId } = await status();
  assert.notEqual(listen, "127.0.0.1:6767");
  assert.notEqual(listen, "127.0.0.1:6768");
  assert.equal((await cli("daemon", "config", "get", "daemon.relay.enabled")).value, false);
  assert.deepEqual(
    await page.evaluate(() => window.paseoDesktop.invoke("get_cli_install_status")),
    { available: false, installed: false },
  );

  const onboarding = page.getByTestId("onboarding-modal").getByRole("dialog");
  await onboarding.getByRole("button", { name: /^(Skip setup|跳过设置)$/ }).click();
  await expect(onboarding).toHaveCount(0);

  const gallery = `paseo://app/settings/hosts/${encodeURIComponent(serverId)}/plugins`;
  await page.goto(gallery);
  await page.getByTestId("plugin-gallery-menu").click();
  await page.getByText(/^(Install from source|从来源安装)$/).click();
  await page.getByTestId("plugin-source-input").fill(pluginSource);
  await page.getByTestId("plugin-install-confirm").click();
  const installedTab = page.getByRole("button", { name: /^(Installed|已安装)/ });
  await installedTab.click();
  const row = page.getByTestId(`plugin-row-${pluginId}`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await cli("plugin", "ls", pluginId))[0]?.status).toBe("running");
  await page.screenshot({ path: path.join(artifacts, "composer-trial-plugin-installed.png") });

  await row.click();
  const skills = page.getByTestId("composer-enhancement-inline-skills").getByRole("switch");
  const images = page.getByTestId("composer-enhancement-inline-images").getByRole("switch");
  await expect(skills).toBeChecked();
  await expect(images).toBeChecked();
  await skills.click();
  await expect(skills).not.toBeChecked();
  await expect(images).toBeChecked();
  await skills.click();
  await expect(skills).toBeChecked();
  await images.click();
  await expect(images).not.toBeChecked();
  await expect(skills).toBeChecked();
  await page.reload();
  await expect(images).not.toBeChecked();
  await expect(skills).toBeChecked();
  await page.screenshot({ path: path.join(artifacts, "composer-trial-plugin-settings.png") });
  await images.click();
  await expect(images).toBeChecked();

  const project = path.join(otherHome, "composer-fixture");
  await mkdir(project);
  await run("git", ["init", "-q", project]);
  await run("git", [
    "-C",
    project,
    "-c",
    "user.name=Trial Check",
    "-c",
    "user.email=trial@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "Seed composer fixture",
  ]);
  const { workspaceId } = await cli(
    "workspace",
    "create",
    "--isolation",
    "local",
    "--path",
    project,
  );
  const workspaceSegment = /^[A-Za-z0-9._~-]+$/.test(workspaceId)
    ? workspaceId
    : `b64_${Buffer.from(workspaceId).toString("base64url")}`;
  await page.goto(`paseo://app/h/${encodeURIComponent(serverId)}/workspace/${workspaceSegment}`);
  await page.getByTestId("workspace-new-tab-button").filter({ visible: true }).first().click();
  await page.getByTestId("workspace-new-tab-menu-agent").filter({ visible: true }).first().click();
  const composer = page.locator("[data-composer-input]:visible").first();
  await expect(composer).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  await composer.fill("before after");
  for (const _ of "after") await composer.press("ArrowLeft");

  const handled = await composer.evaluate((element) => {
    const bytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      ),
      (character) => character.charCodeAt(0),
    );
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], "trial.png", { type: "image/png" }));
    const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.ok(handled);
  const image = composer.getByTestId("composer-inline-image");
  await expect(composer).toHaveText(/before .*trial\.png.*after/);
  await expect(image).toContainText(/trial\.png · \d+ B/);
  const thumbnail = page.getByRole("button", { name: /^(Open image attachment|打开图片附件)$/ });
  await expect(thumbnail).toHaveCount(1);
  await page.screenshot({ path: path.join(artifacts, "composer-trial-inline-image.png") });
  await image.getByRole("button").click();
  await expect(thumbnail).toHaveCount(0);
  await expect(composer).toHaveText("before after");
  await composer.press("Meta+ArrowRight");
  const inputSession = await context.newCDPSession(page);
  await inputSession.send("Input.imeSetComposition", {
    text: "中文",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await inputSession.send("Input.insertText", { text: "中文" });
  await expect(composer).toHaveText("before after中文");
  await composer.press("Meta+z");
  await expect(composer).toHaveText("before after");
  await inputSession.detach();

  await page.goto(gallery);
  await installedTab.click();
  const toggle = row.getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => (await cli("plugin", "ls", pluginId))[0]?.status).toBe("disabled");
  assert.equal(await readFile(otherConfig, "utf8"), sentinel);
  await assert.rejects(readFile(path.join(otherHome, "paseo.pid")), { code: "ENOENT" });
  console.log("Trial daemon, installed plugin, display settings, and composer verified.");
} catch (error) {
  await page
    ?.screenshot({ path: path.join(artifacts, "composer-trial-failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await browser?.close().catch(() => {});
  if (child?.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await Promise.race([exited, delay(15_000, null, { ref: false })]);
  }
  if (child?.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
  if ((await cli("daemon", "status").catch(() => null))?.localDaemon === "running") {
    await cli("daemon", "stop");
  }
  await assert.rejects(lstat(path.join(daemonHome, "paseo.pid")), { code: "ENOENT" });
  await rm(profile, { recursive: true, force: true });
  await rm(otherHome, { recursive: true });
}
