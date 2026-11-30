import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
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
const child = spawn(
  path.resolve(appPath, "Contents/MacOS", appName),
  [`--remote-debugging-port=${port}`],
  { env, stdio: "inherit" },
);
const exited = once(child, "exit");
let browser;
let page;

try {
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

  await page.goto(gallery);
  await installedTab.click();
  const toggle = row.getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => (await cli("plugin", "ls", pluginId))[0]?.status).toBe("disabled");
  assert.equal(await readFile(otherConfig, "utf8"), sentinel);
  await assert.rejects(readFile(path.join(otherHome, "paseo.pid")), { code: "ENOENT" });
  console.log("Trial daemon, bundled plugin installation, and display settings verified.");
} catch (error) {
  await page
    ?.screenshot({ path: path.join(artifacts, "composer-trial-failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await Promise.race([exited, delay(15_000, null, { ref: false })]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
  if ((await cli("daemon", "status").catch(() => null))?.localDaemon === "running") {
    await cli("daemon", "stop");
  }
  await assert.rejects(lstat(path.join(daemonHome, "paseo.pid")), { code: "ENOENT" });
  await rm(profile, { recursive: true, force: true });
  await rm(otherConfig);
  await rmdir(otherHome);
}
