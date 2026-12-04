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
const testPointerClose = process.env.PASEO_TEST_LIGHTBOX_CLOSE === "1";
const testSentReferences = testPointerClose || process.env.PASEO_TEST_SENT_REFERENCES === "1";
const fixtureAgentProfiles = [
  {
    id: "trial-investigator",
    name: "代码调查员",
    provider: "codex",
    icon: "search",
    color: "blue",
  },
  { id: "trial-reviewer", name: "审核员", provider: "codex", icon: "code", color: "red" },
];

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

async function startReferenceFixtureDaemon() {
  const asset = (...parts) => path.join(resources, ...parts);
  const server = (...parts) => asset("app.asar", "node_modules", "@getpaseo", "server", ...parts);
  const helper = path.resolve(
    appPath,
    "Contents/Frameworks",
    appName + " Helper.app",
    "Contents/MacOS",
    appName + " Helper",
  );
  const launch = path.join(otherHome, "launch-fixture.cjs");
  const invocation = {
    home: daemonHome,
    command: helper,
    args: [
      asset("app.asar.unpacked", "dist", "daemon", "node-entrypoint-runner.js"),
      "node-script",
      server("dist", "scripts", "supervisor-entrypoint.js"),
    ],
    mode: "managed",
    desktopManaged: true,
    timeoutMs: 30_000,
  };
  await writeFile(
    launch,
    [
      'const { pathToFileURL } = require("node:url");',
      "import(pathToFileURL(" +
        JSON.stringify(server("dist", "server", "server", "daemon-instance.js")) +
        ").href)",
      "  .then(({ startDaemonInstance }) => startDaemonInstance({",
      "    ..." + JSON.stringify(invocation) + ", env: process.env,",
      "  }))",
      "  .catch((err) => { console.error(err); process.exitCode = 1; });",
    ].join("\n"),
  );
  await run(helper, [launch], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PASEO_NODE_ENV: "development",
      PASEO_HOME: daemonHome,
      PASEO_CLI: bundledCli,
    },
  });
}

async function expectLoadedThumbnail(chip) {
  await expect
    .poll(() => chip.locator("img").evaluate((image) => image.complete && image.naturalWidth > 0))
    .toBe(true);
}

try {
  const coldStart = await cli("daemon", "start", "--timeout", "30");
  assert.equal(coldStart.action, "started");
  assert.equal(coldStart.home, daemonHome);
  assert.match(coldStart.listen, /^127\.0\.0\.1:[1-9]\d*$/);
  assert.notEqual(coldStart.listen, "127.0.0.1:6767");
  assert.notEqual(coldStart.listen, "127.0.0.1:6768");
  assert.equal((await cli("daemon", "config", "get", "daemon.relay.enabled")).value, false);
  await cli("daemon", "stop");
  if (testSentReferences) {
    await startReferenceFixtureDaemon();
    const saved = await cli(
      "daemon",
      "config",
      "set",
      "daemon.agentProfiles",
      JSON.stringify(fixtureAgentProfiles),
      "--home",
      daemonHome,
    );
    assert.notEqual(saved.applied, false, JSON.stringify(saved));
    const stored = await cli(
      "daemon",
      "config",
      "get",
      "daemon.agentProfiles",
      "--home",
      daemonHome,
    );
    assert.equal(stored.value?.length, 2);
    assert.equal(stored.value[0].name, "代码调查员");
    assert.equal(stored.value[1].name, "审核员");
  }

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
  await page.emulateMedia({ colorScheme: "light" });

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
  const approval = page.getByTestId("plugin-execution-approval");
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await approval.getByRole("button", { name: /^(Allow|允许)$/ }).click();
  await expect(approval).toHaveCount(0);
  const installedTab = page.getByRole("button", { name: /^(Installed|已安装)/ });
  await installedTab.click();
  const row = page.getByTestId(`plugin-row-${pluginId}`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await cli("plugin", "ls", pluginId))[0]?.status).toBe("running");
  await page.screenshot({ path: path.join(artifacts, "composer-trial-plugin-installed.png") });

  await row.click();
  const skills = page.getByTestId("composer-enhancement-inline-skills").getByRole("switch");
  const images = page.getByTestId("composer-enhancement-inline-images").getByRole("switch");
  const agents = page.getByTestId("composer-enhancement-inline-agents").getByRole("switch");
  await expect(agents).toBeChecked();
  await agents.click();
  await expect(agents).not.toBeChecked();
  await expect(skills).toBeChecked();
  await expect(images).toBeChecked();
  await page.reload();
  await expect(agents).not.toBeChecked();
  await agents.click();
  await expect(agents).toBeChecked();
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

  const pluginSettingsRoute = page.url();
  const project = path.join(otherHome, "composer-fixture");
  await mkdir(project);
  await writeFile(path.join(project, "README.md"), "fixture\n");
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
  const workspaceUrl = `paseo://app/h/${encodeURIComponent(serverId)}/workspace/${workspaceSegment}`;
  if (testSentReferences) {
    // Advertise one fixture skill while keeping sends and timeline history on the mock daemon.
    await page.routeWebSocket(
      (url) => url.pathname === "/ws",
      (socket) => {
        const server = socket.connectToServer();
        server.onMessage((frame) => {
          if (typeof frame === "string") {
            try {
              const envelope = JSON.parse(frame);
              const response = envelope.message;
              if (response?.type === "list_commands_response" && !response.payload.error) {
                response.payload.commands.push({
                  name: "ask-matt",
                  description: "Fixture skill",
                  argumentHint: "",
                  kind: "skill",
                });
                socket.send(JSON.stringify(envelope));
                return;
              }
            } catch {
              // Forward all unrelated transport frames unchanged.
            }
          }
          socket.send(frame);
        });
      },
    );
    const { agentId } = await cli(
      "run",
      "Seed the preview conversation",
      "--provider",
      "mock/e2e-fast-stream",
      "--workspace",
      workspaceId,
      "--title",
      "Composer preview",
    );
    await page.goto(`${workspaceUrl}?open=${encodeURIComponent("agent:" + agentId)}`);
  } else {
    await page.goto(workspaceUrl);
    await page.getByTestId("workspace-new-tab-button").filter({ visible: true }).first().click();
    await page
      .getByTestId("workspace-new-tab-menu-agent")
      .filter({ visible: true })
      .first()
      .click();
  }
  const composer = page.locator("[data-composer-input]:visible").first();
  await expect(composer).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  if (testSentReferences) {
    const composerRoute = page.url();
    await page.goto(
      `paseo://app/settings/hosts/${encodeURIComponent(serverId)}/agent-profiles`,
    );
    await expect(page.getByTestId("agent-profiles-section")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("代码调查员", { exact: true })).toBeVisible();
    await expect(page.getByText("审核员", { exact: true })).toBeVisible();
    await page.goto(composerRoute);
    await composer.click();
    await composer.fill("");
    await page.keyboard.type("@");
    const menu = page.getByTestId("composer-autocomplete-popover");
    await expect(menu).toBeVisible({ timeout: 15_000 });
    await expect(menu.getByText("README.md", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(
      menu.getByText("代码调查员", { exact: true }),
      await menu.innerText(),
    ).toBeVisible();
    await page.keyboard.type("代码");
    await menu.getByText("代码调查员", { exact: true }).click();
    await expect(composer.locator("[data-inline-agent]")).toHaveText("代码调查员");
    await composer.press("Backspace");
    await composer.press("Backspace");
    await expect(composer.locator("[data-inline-agent]")).toHaveCount(0);
    await composer.press("Meta+z");
    await expect(composer.locator("[data-inline-agent]")).toHaveText("代码调查员");
    await composer.press("Meta+Shift+z");
    await expect(composer.locator("[data-inline-agent]")).toHaveCount(0);
    await composer.press("Meta+z");
    await expect(composer.locator("[data-inline-agent]")).toHaveText("代码调查员");
    await page.screenshot({ path: path.join(artifacts, "agent-only-last-reference-undo.png") });
    await composer.fill("");
  }
  const prefix = testSentReferences ? "/ask-matt 请查看两张图" : "before ";
  const suffix = testSentReferences ? "；再比较差异" : "after";
  if (testSentReferences) {
    const menu = page.getByTestId("composer-autocomplete-popover");
    await composer.click();
    await composer.fill("");
    await page.keyboard.type("@代码");
    await menu.getByText("代码调查员", { exact: true }).click();
    await page.keyboard.insertText("调查， @审核");
    await menu.getByText("审核员", { exact: true }).click();
    await page.keyboard.insertText("检查； " + prefix + suffix);
    await expect(composer.locator("[data-inline-agent]")).toHaveText(["代码调查员", "审核员"]);
  } else {
    await composer.fill(prefix + suffix);
  }
  if (testSentReferences) {
    await expect(composer.locator("[data-inline-skill]")).toHaveText("ask-matt");
  }
  for (const _ of suffix) await composer.press("ArrowLeft");

  const samplePng = {
    preview:
      "iVBORw0KGgoAAAANSUhEUgAAADAAAAAkCAIAAABAJy5dAAAAyklEQVR4nO3OsQ0CQQxE0W2HCijg+qABckR8nZASXUNUAQVwEhJCp8P2zNreDVb64Yz0yvJ4dlVpLhig3kCv+/G3xqCNxmIKBO1qVFMUSNDIpgEaoF5Bskl48aBpXjiTfCFBq+YTalL3DOirMZqgYNBG427CQLsaXxMAEjSOJitI1XiZTCCjxsWkgyBNvUkBEZpKkwSiNTWmcrmdiQ7XU1AMKE7DgEI1MChag4ESNAAoR2MFpWlMoEyNDkrWKKB8jQRqovkLaqVZewNvUwxIMCl60wAAAABJRU5ErkJggg==",
    detail:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  };
  const pasteImage = async (fileName, thumbnailData) => {
    const handled = await composer.evaluate(
      (element, { thumbnailData, fileName }) => {
        const bytes = Uint8Array.from(atob(thumbnailData), (character) => character.charCodeAt(0));
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File([bytes], fileName, { type: "image/png" }));
        const event = new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      },
      { thumbnailData, fileName },
    );
    assert.ok(handled);
  };
  await pasteImage("image.png", samplePng.preview);
  if (testSentReferences) {
    await composer.press("ArrowRight");
    await pasteImage("detail.png", samplePng.detail);
  }
  const labels = composer.getByTestId("composer-inline-image");
  const image = labels.first();
  await expect(labels).toHaveCount(testSentReferences ? 2 : 1);
  await expect(composer).toHaveText(
    testSentReferences
      ? /请查看两张图.*image[.]png.*；.*detail[.]png.*再比较差异/
      : /before .*image[.]png.*after/,
  );
  await expect(image).toContainText(/image[.]png · \d+(?:\.\d+)? (?:KB|B)/);
  if (testSentReferences) {
    await expectLoadedThumbnail(image);
    await expectLoadedThumbnail(labels.nth(1));
    await expect(labels.first()).toBeInViewport();
    await expect(labels.nth(1)).toBeInViewport();
    const skillStyle = await composer.locator("[data-inline-skill]").evaluate((element) => {
      const { fontSize, fontWeight } = getComputedStyle(element);
      return { fontSize: Number.parseFloat(fontSize), fontWeight };
    });
    const imageTypography = await image.evaluate((chip) =>
      [".cm-composer-image-filename", ".cm-composer-image-size"].map((className) => {
        const element = chip.querySelector(className);
        if (!element) throw new Error("Missing inline image label");
        const { fontSize, fontWeight } = getComputedStyle(element);
        return { fontSize: Number.parseFloat(fontSize), fontWeight };
      }),
    );
    assert.equal(imageTypography[0].fontWeight, skillStyle.fontWeight);
    assert.ok(imageTypography[0].fontSize < skillStyle.fontSize);
    assert.ok(imageTypography[1].fontSize < imageTypography[0].fontSize);
    await expect(image).toHaveCSS("color", "rgb(0, 87, 229)");
    await expect(image).toHaveCSS("background-color", "rgb(237, 245, 255)");
  }
  const captureAgentReferences = async (stage, surface, references) => {
    for (const [variant, colorScheme, width] of [
      ["light", "light", 1100],
      ["dark", "dark", 1100],
      ["narrow", "light", 430],
    ]) {
      await page.setViewportSize({ width, height: 820 });
      await page.emulateMedia({ colorScheme });
      await expect(references).toHaveText(["代码调查员", "审核员"]);
      await expect(references.nth(0).locator("svg")).toBeVisible();
      await expect(references.nth(1).locator("svg")).toBeVisible();
      // A theme switch rebuilds the editor decorations, so read colors from the settled DOM.
      await expect
        .poll(
          async () => {
            const [first, second] = await references.evaluateAll((nodes) =>
              nodes.map((node) => (node.isConnected ? getComputedStyle(node).color : "")),
            );
            return Boolean(first && second && first !== second);
          },
          { message: "Profiles retain independent colors" },
        )
        .toBe(true);
      const pictureRefs = surface.getByTestId(
        stage === "draft" ? "composer-inline-image" : "sent-inline-image",
      );
      await expect(pictureRefs).toHaveCount(2);
      await expectLoadedThumbnail(pictureRefs.nth(0));
      await expectLoadedThumbnail(pictureRefs.nth(1));
      await surface.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(references.nth(0)).toBeInViewport();
      await expect(references.nth(1)).toBeInViewport();
      await expect(pictureRefs.nth(0)).toBeInViewport();
      await expect(pictureRefs.nth(1)).toBeInViewport();
      await page.screenshot({
        path: path.join(artifacts, `agent-references-${stage}-${variant}.png`),
      });
    }
    await page.setViewportSize({ width: 1100, height: 820 });
    await page.emulateMedia({ colorScheme: "light" });
  };
  const thumbnail = page.getByRole("button", { name: /^(Open image attachment|打开图片附件)$/ });
  await expect(thumbnail).toHaveCount(testSentReferences ? 2 : 1);
  await page.screenshot({ path: path.join(artifacts, "composer-trial-inline-image.png") });
  if (testSentReferences) {
    await captureAgentReferences("draft", composer, composer.locator("[data-inline-agent]"));
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(image).toHaveCSS("color", "rgb(121, 180, 255)");
    await expect(image).toHaveCSS("background-color", "rgb(25, 43, 68)");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(image).toHaveCSS("color", "rgb(0, 87, 229)");
    await composer.press("Enter");
    const row = page.getByTestId("user-message").filter({ hasText: "请查看两张图" });
    const skill = row.getByTestId("sent-inline-skill");
    const sentLabels = row.getByTestId("sent-inline-image");
    const sentImage = sentLabels.first();
    const assertSentReferences = async () => {
      await expect(row).toHaveText(
        /ask-matt 请查看两张图.*image[.]png.*；.*detail[.]png.*再比较差异/,
      );
      await expect(sentLabels).toHaveCount(2);
      await expectLoadedThumbnail(sentLabels.nth(1));
      await expect(row).toHaveAttribute("aria-busy", "false");
      await expect(skill).toHaveText("ask-matt");
      await expect(skill.locator("svg")).toBeVisible();
      await expect(skill).toHaveCSS("color", "rgb(146, 81, 171)");
      await expect(sentImage).toHaveCSS("background-color", "rgb(237, 245, 255)");
      await expect(sentImage).toHaveCSS("color", "rgb(0, 87, 229)");
      await expectLoadedThumbnail(sentImage);
      const alignment = await sentImage.evaluate((chip) => {
        const name = chip.querySelector("span");
        if (!name) throw new Error("Missing file name");
        const probe = document.createElement("span");
        probe.style.display = "inline-block";
        probe.style.width = "0";
        probe.style.height = "0";
        const nameProbe = probe.cloneNode();
        name.append(nameProbe);
        chip.after(probe);
        const { marginInlineStart, marginInlineEnd } = getComputedStyle(chip);
        const baselineDelta = Math.abs(
          nameProbe.getBoundingClientRect().y - probe.getBoundingClientRect().y,
        );
        probe.remove();
        nameProbe.remove();
        return {
          baselineDelta,
          startGap: Number.parseFloat(marginInlineStart),
          endGap: Number.parseFloat(marginInlineEnd),
        };
      });
      assert.ok(alignment.startGap >= 2 && alignment.endGap >= 2);
      assert.ok(alignment.baselineDelta <= 1, JSON.stringify(alignment));
      const bounds = await sentImage.locator("img").boundingBox();
      assert.ok(bounds && bounds.width >= 10 && bounds.width < 22);
      await expect(
        row.getByRole("button", { name: /^(Open image attachment|打开图片附件)$/ }),
      ).toHaveCount(0);
    };
    await assertSentReferences();
    await captureAgentReferences("sent", row, row.getByTestId("sent-inline-agent"));
    await page.reload();
    await assertSentReferences();
    await captureAgentReferences("restored", row, row.getByTestId("sent-inline-agent"));
    const messageBody = row.locator("[data-message-text]");
    await expect
      .poll(async () => {
        await messageBody.evaluate((element) => element.scrollIntoView({ block: "center" }));
        return messageBody.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          return element.contains(hit);
        });
      })
      .toBe(true);
    const body = await messageBody.boundingBox();
    assert.ok(body && body.y > 24);
    await page.screenshot({
      path: path.join(artifacts, "composer-trial-sent-references.png"),
      clip: { x: body.x - 26, y: body.y - 26, width: body.width + 52, height: body.height + 52 },
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(sentImage).toHaveCSS("color", "rgb(121, 180, 255)");
    await expect(sentImage).toHaveCSS("background-color", "rgb(25, 43, 68)");
    await sentImage.click();
    await expect(page.getByTestId("attachment-lightbox")).toBeVisible();
    if (testPointerClose) {
      await page.getByTestId("attachment-lightbox-close").click({ timeout: 5_000 });
    } else {
      await page.keyboard.press("Escape");
    }
    await expect(page.getByTestId("attachment-lightbox")).toHaveCount(0);
    await composer.fill("before after");
  } else {
    await image.getByRole("button").click();
  }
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

  if (testSentReferences && !testPointerClose) {
    // The first message of a new workspace goes through its own creation flow; its images stay inline.
    await page.goto(workspaceUrl);
    await page.locator('[data-testid="sidebar-global-new-workspace"]:visible').first().click();
    await expect(page).toHaveURL(/\/new(?:\?.*)?$/, { timeout: 30_000 });
    await page.getByTestId("workspace-create-isolation-trigger").click();
    await page.getByTestId("workspace-create-isolation-worktree").click();
    await page.getByTestId("combined-model-selector").filter({ visible: true }).first().click();
    const picker = page.getByTestId("combobox-desktop-container");
    const mockModel = picker.getByText("Ten second stream", { exact: true });
    await expect(picker).toBeVisible();
    if (!(await mockModel.isVisible())) await picker.getByTestId("model-provider-mock").click();
    await mockModel.click();
    await expect(picker).toHaveCount(0);
    await expect(composer).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
    await composer.click();
    await page.keyboard.insertText("新建工作区先看");
    await pasteImage("image.png", samplePng.preview);
    await composer.press("Meta+ArrowRight");
    await page.keyboard.insertText("再看");
    await pasteImage("detail.png", samplePng.detail);
    await composer.press("Meta+ArrowRight");
    await page.keyboard.insertText("比较差异。");
    await expect(labels).toHaveCount(2);
    await expect(composer).toHaveText(/新建工作区先看.*image[.]png.*再看.*detail[.]png.*比较差异。/);
    await page.getByTestId("workspace-create-submit").click();
    const created = page.getByTestId("user-message").filter({ hasText: "新建工作区先看" });
    const createdImages = created.getByTestId("sent-inline-image");
    const assertCreatedInline = async (name) => {
      await expect(created).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
      await created.scrollIntoViewIfNeeded();
      await expect(createdImages).toHaveCount(2, { timeout: 30_000 });
      await expectLoadedThumbnail(createdImages.nth(0));
      await expectLoadedThumbnail(createdImages.nth(1));
      await expect(created).toHaveText(/新建工作区先看.*image[.]png.*再看.*detail[.]png.*比较差异。/);
      await expect(
        created.getByRole("button", { name: /^(Open image attachment|打开图片附件)$/ }),
      ).toHaveCount(0);
      await page.screenshot({ path: path.join(artifacts, `new-workspace-inline-images-${name}.png`) });
    };
    await assertCreatedInline("sent");
    await page.reload();
    await assertCreatedInline("restored");
  }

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
