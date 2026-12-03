// Passage comments (#21) in the Mac trial app: quote the second list item of a streaming reply,
// save a comment into a draft, send it, and read what the agent received.
// Runs inside the ai-test macOS VM: node smoke-macos-passages.mjs <app> <dir with @playwright/test> <plugin dir>
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const [, , appPath, hostCheckout, pluginSource] = process.argv;
const artifacts = process.env.AI_TEST_ARTIFACTS;
assert.ok(
  appPath && hostCheckout && pluginSource && artifacts,
  "Run through ai-test with the app, the Playwright directory, and the plugin directory",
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
const helper = path.resolve(
  appPath,
  "Contents/Frameworks",
  appName + " Helper.app",
  "Contents/MacOS",
  appName + " Helper",
);
const asarModule = (...parts) =>
  path.join(resources, "app.asar", "node_modules", "@getpaseo", ...parts);

const CODE = "function retry() {\n  return send();\n}";
const TAIL =
  "These steps keep the draft safe while the network is unreliable and the user keeps typing new words into the composer during the turn.";
const REPLY = [
  "Draft handling works like this:",
  "",
  "- Save the draft before sending",
  "- 发送失败时保留草稿",
  "- Clear the draft after a successful send",
  "",
  "```ts",
  CODE,
  "```",
  "",
  TAIL,
].join("\n");
const FIRST_ITEM = "Save the draft before sending";
const SECOND_ITEM = "发送失败时保留草稿";
const COMMENT = "关闭应用后还在吗？";
const BEFORE = "前文。";
const AFTER = "后文。";
// Mirrors formatPassageComment in plugins/composer-enhancement/shared/passage-comments.ts.
const SAVED = `${BEFORE}\nComment on item 2 of 3 in list 1 of the assistant's reply. Quoted text:\n> ${SECOND_ITEM}\n\nMy comment: ${COMMENT}\n${AFTER}`;

const quoteName = (passage) => new RegExp(`^(Quote|引用)[:：] ?${passage}$`);

async function getLocalPort() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

await assert.rejects(lstat(profile), { code: "ENOENT" }, "The test needs a fresh trial profile");
const otherHome = await mkdtemp(path.join(tmpdir(), "paseo-passages-"));
const port = await getLocalPort();
const endpoint = `http://127.0.0.1:${port}`;
const env = { ...process.env, PASEO_HOME: otherHome, PASEO_HOST: "127.0.0.1:1" };
const cli = async (...args) =>
  JSON.parse((await run(bundledCli, [...args, "--json"], { env })).stdout);
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
let child;
let exited;
let browser;
let page;

// The development daemon is the one that offers the mock provider; it is the app's own daemon code.
async function startFixtureDaemon() {
  const server = (...parts) => asarModule("server", ...parts);
  const launch = path.join(otherHome, "launch-fixture.cjs");
  const invocation = {
    home: daemonHome,
    command: helper,
    args: [
      path.join(resources, "app.asar.unpacked", "dist", "daemon", "node-entrypoint-runner.js"),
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
      ...nodeEnv,
      PASEO_NODE_ENV: "development",
      PASEO_HOME: daemonHome,
      PASEO_CLI: bundledCli,
    },
  });
}

// Drives the agent and reads what it received through the app's own daemon client.
const agentScript = path.join(otherHome, "agent-fixture.cjs");
await writeFile(
  agentScript,
  [
    'const { pathToFileURL } = require("node:url");',
    'const path = require("node:path");',
    "const [packages, home, command, json] = process.argv.slice(2);",
    "(async () => {",
    // Paseo 0.19 bundles the CLI; connect the way it does, from the packages the app ships.
    "  const load = (file) => import(pathToFileURL(path.join(packages, file)).href);",
    '  const daemonFiles = await load("server/dist/server/server/daemon-files.js");',
    '  const { createLeanHostClient } = await load("client/dist/node/lean.js");',
    "  const { listen } = await daemonFiles.waitForDaemonReady(home, { timeoutMs: 30000 });",
    "  const client = createLeanHostClient(listen, {",
    '    clientId: "passages-smoke",',
    '    clientType: "cli",',
    "    localCredential: () => daemonFiles.readLocalCredentialForTarget(home, listen) ?? undefined,",
    "    connectTimeoutMs: 30000,",
    "    reconnect: { enabled: false },",
    "  });",
    "  await client.connect();",
    "  const input = JSON.parse(json);",
    "  try {",
    "    let out = null;",
    '    if (command === "create") out = { agentId: (await client.createAgent(input)).id };',
    '    else if (command === "send") await client.sendAgentMessage(input.agentId, input.text);',
    '    else if (command === "wait") await client.waitForFinish(input.agentId, 60000);',
    '    else if (command === "received") {',
    '      const timeline = await client.fetchAgentTimeline(input.agentId, { direction: "tail", limit: 200 });',
    '      out = timeline.entries.map((entry) => entry.item).filter((item) => item.type === "user_message").map((item) => item.text);',
    '    } else throw new Error("Unknown command " + command);',
    "    process.stdout.write(JSON.stringify(out));",
    "  } finally {",
    "    await client.close();",
    "  }",
    "})().catch((error) => { console.error(error); process.exitCode = 1; });",
  ].join("\n"),
);
const agentFixture = async (command, input) =>
  JSON.parse(
    (
      await run(
        helper,
        [
          agentScript,
          asarModule(),
          daemonHome,
          command,
          JSON.stringify(input),
        ],
        { env: { ...nodeEnv, PASEO_HOME: daemonHome } },
      )
    ).stdout,
  );

async function draftText(composer) {
  return composer.evaluate((element) =>
    Array.from(element.querySelectorAll(".cm-line"))
      .map((line) => line.textContent ?? "")
      .join("\n"),
  );
}

async function opacity(locator) {
  return Number(await locator.evaluate((element) => getComputedStyle(element).opacity));
}

async function clipboard() {
  // pbpaste writes in the locale's encoding; the VM shell has none.
  return (
    await run("pbpaste", [], {
      env: { ...process.env, LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" },
    })
  ).stdout;
}

const shot = (name) => page.screenshot({ path: path.join(artifacts, `passages-${name}.png`) });

try {
  const coldStart = await cli("daemon", "start", "--timeout", "30");
  assert.equal(coldStart.home, daemonHome);
  await cli("daemon", "stop");
  await startFixtureDaemon();
  child = spawn(
    path.resolve(appPath, "Contents/MacOS", appName),
    [`--remote-debugging-port=${port}`],
    {
      env,
      stdio: "inherit",
    },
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
  await expect
    .poll(status, { timeout: 60_000 })
    .toMatchObject({ home: daemonHome, status: "running" });
  const { serverId } = await status();

  const onboarding = page.getByTestId("onboarding-modal").getByRole("dialog");
  await onboarding.getByRole("button", { name: /^(Skip setup|跳过设置)$/ }).click();
  await expect(onboarding).toHaveCount(0);

  // Install the plugin under test the way a user does: Settings → Plugins → Install from source.
  await page.goto(`paseo://app/settings/hosts/${encodeURIComponent(serverId)}/plugins`);
  await page.getByTestId("plugin-gallery-menu").click();
  await page.getByText(/^(Install from source|从来源安装)$/).click();
  await page.getByTestId("plugin-source-input").fill(path.resolve(pluginSource));
  await page.getByTestId("plugin-install-confirm").click();
  // Paseo 0.19 asks each app to allow a plugin's unsandboxed code once.
  const approval = page.getByTestId("plugin-execution-approval");
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await approval.getByRole("button", { name: /^(Allow|允许)$/ }).click();
  await expect(approval).toHaveCount(0);
  await page.getByRole("button", { name: /^(Installed|已安装)/ }).click();
  await expect(page.getByTestId(`plugin-row-${pluginId}`)).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await cli("plugin", "ls", pluginId))[0]?.status).toBe("running");

  const project = path.join(otherHome, "passages-fixture");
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
    "Seed passages fixture",
  ]);
  const { workspaceId } = await cli(
    "workspace",
    "create",
    "--isolation",
    "local",
    "--path",
    project,
  );
  const { agentId } = await agentFixture("create", {
    provider: "mock",
    cwd: project,
    workspaceId,
    title: "Passage comments",
    modeId: "load-test",
    model: "ten-second-stream",
    featureValues: { mockStreamingAssistantResponse: REPLY, mockStreamingAssistantIntervalMs: 250 },
  });
  const workspaceSegment = /^[A-Za-z0-9._~-]+$/.test(workspaceId)
    ? workspaceId
    : `b64_${Buffer.from(workspaceId).toString("base64url")}`;
  await page.goto(
    `paseo://app/h/${encodeURIComponent(serverId)}/workspace/${workspaceSegment}?open=${encodeURIComponent("agent:" + agentId)}`,
  );
  await page.setViewportSize({ width: 1100, height: 820 });
  const composer = page.locator("[data-composer-input]:visible").first();
  await expect(composer).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });

  await agentFixture("send", { agentId, text: "Explain draft handling." });
  const reply = page.getByTestId("passage-reply").first();
  const second = page.getByRole("button", { name: quoteName(SECOND_ITEM) });
  const first = page.getByRole("button", { name: quoteName(FIRST_ITEM) });
  await expect(second).toHaveCount(1, { timeout: 30_000 });

  // Still streaming: the last paragraph has not arrived.
  await expect(reply.getByText(TAIL)).toHaveCount(0);
  await expect(reply.getByText(SECOND_ITEM, { exact: true })).toHaveCount(1);
  await expect(reply.getByRole("listitem")).toHaveCount(3);
  expect(await opacity(second)).toBe(0);
  await reply.getByText(SECOND_ITEM, { exact: true }).hover();
  await expect.poll(() => opacity(second)).toBe(1);
  expect(await opacity(first)).toBe(0);
  await shot("streaming-hover");

  await first.focus();
  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await expect.poll(() => opacity(second)).toBe(1);
  await shot("streaming-keyboard-focus");

  // The code block is complete once the closing paragraph starts; the reply is still growing.
  await expect(reply.getByText("These steps keep")).toHaveCount(1, { timeout: 30_000 });
  await expect(reply.getByText(TAIL)).toHaveCount(0);
  await reply.getByText("return send();").first().hover();
  await reply.getByRole("button", { name: /^(Copy code|复制代码)$/ }).click();
  await expect.poll(clipboard).toBe(CODE);

  await agentFixture("wait", { agentId });
  await expect(reply.getByText(TAIL)).toHaveCount(1, { timeout: 30_000 });
  await expect(reply.getByText(SECOND_ITEM, { exact: true })).toHaveCount(1);
  await expect(second).toHaveCount(1);
  await expect(page.getByTestId("passage-reply")).toHaveCount(1);
  await page
    .getByTestId("turn-footer")
    .last()
    .getByRole("button", { name: /^(Copy turn|复制回合)$/ })
    .click();
  await expect.poll(clipboard).toBe(REPLY);
  await shot("complete-reply");

  await composer.click();
  await page.keyboard.insertText(`${BEFORE}${AFTER}`);
  for (const _ of AFTER) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => draftText(composer)).toBe(`${BEFORE}${AFTER}`);

  const editor = page.getByTestId("passage-comment-editor");
  const commentBox = editor.getByRole("textbox", { name: /^(Comment|批注)$/ });
  await reply.getByText(SECOND_ITEM, { exact: true }).hover();
  await second.click();
  const preview = editor.getByTestId("passage-comment-preview");
  await expect(preview).toContainText(SECOND_ITEM);
  await expect(preview).not.toContainText(FIRST_ITEM);
  await expect(preview).not.toContainText("Clear the draft");
  await commentBox.fill("discard me");
  await shot("comment-editor");
  await editor.getByRole("button", { name: /^(Cancel|取消)$/ }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => draftText(composer)).toBe(`${BEFORE}${AFTER}`);

  await reply.getByText(SECOND_ITEM, { exact: true }).hover();
  await second.click();
  await commentBox.fill(COMMENT);
  await editor.getByRole("button", { name: /^(Save to draft|保存到草稿)$/ }).click();
  await expect(editor).toHaveCount(0);
  await expect.poll(() => draftText(composer)).toBe(SAVED);
  await shot("draft-with-comment");
  assert.deepEqual(await agentFixture("received", { agentId }), ["Explain draft handling."]);

  await composer.focus();
  await page.keyboard.press("Enter");
  // The mock provider echoes the prompt it received as the turn's user message.
  await expect
    .poll(() => agentFixture("received", { agentId }), { timeout: 30_000 })
    .toEqual(["Explain draft handling.", SAVED]);
  assert.ok(!SAVED.includes(FIRST_ITEM) && !SAVED.includes("Clear the draft"));

  const assertSentCard = async (stage) => {
    const sent = page.getByTestId("user-message").filter({ hasText: COMMENT });
    await expect(sent).toHaveCount(1, { timeout: 60_000 });
    await expect(sent).toContainText(BEFORE);
    await expect(sent).toContainText(AFTER);
    await expect(sent).toContainText(SECOND_ITEM);
    await expect(sent).not.toContainText("<passage-comment>");
    await expect(page.getByTestId("passage-message")).toHaveCount(0);
    await sent.scrollIntoViewIfNeeded();
    await shot(`sent-card-${stage}`);
  };
  await assertSentCard("sent");
  await page.reload();
  await assertSentCard("reloaded");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot("sent-card-dark");
  assert.equal((await agentFixture("received", { agentId })).length, 2);
  console.log("Passage comment quoted, saved into the draft, sent once, and received as written.");
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, "passages-failure.png") }).catch(() => {});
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
  await rm(profile, { recursive: true, force: true });
  await rm(otherHome, { recursive: true });
}
