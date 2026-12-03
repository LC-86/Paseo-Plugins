// Passage comments integration (#20/#21/#22/#23) in an installed Paseo.app on the ai-test macOS VM.
// Runs: node smoke-macos-passages-integration.mjs <Paseo.app> <dir with @playwright/test> <plugin dir> <recorder dir>
// The app is the unmodified package; a throwaway daemon home and profile are created. A test-only
// provider plugin (the recorder) records exactly what the provider boundary receives.
// Phase A: plain draft, two comments (list item + indented code block), one send, refresh.
// Phase B: mixed draft (agent, skills, two images) + comment: cancel/save/restore/refused send/retry.
// Phase C: control, the same mixed draft without a comment keeps the host's own message row.
// Every phase runs even if an earlier one failed; results are written to integration-results.json.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { retryAdmission, historyVerdict, followupAdmission, retryReport } from './retry-verdicts.mjs';

const [, , appPath, hostCheckout, pluginSource, recorderSource, focus] = process.argv;
const reverseMixed = "G-reverse-identical-mixed";
const mixedCode = "H-list-code-mixed";
const markdownEdges = "I-markdown-boundaries";
const retryPhase = "B-retry-admission";
const initialHistoryPhase = 'B-history-before-reload';
const viewportPhase = "B-retry-viewport";
const historyPhase = "B-retry-history";
const followupPhase = "J-followup-after-retry";
const focusPhases = new Map([["--reverse-mixed-only", [reverseMixed]], ["--mixed-code-only", [mixedCode]], ["--markdown-only", [markdownEdges]], ["--retry-followup", [retryPhase, initialHistoryPhase, viewportPhase, historyPhase, followupPhase]]]);
assert.ok(!focus || focusPhases.has(focus));
const artifacts = process.env.AI_TEST_ARTIFACTS;
assert.ok(appPath && hostCheckout && pluginSource && recorderSource && artifacts);
const { chromium, expect } = createRequire(path.join(path.resolve(hostCheckout), "package.json"))(
  "@playwright/test",
);
const run = promisify(execFile);
const app = path.resolve(appPath);
const appName = path.basename(app, ".app");
const resources = path.join(app, "Contents/Resources");
const helper = path.join(
  app,
  "Contents/Frameworks",
  `${appName} Helper.app/Contents/MacOS`,
  `${appName} Helper`,
);
const fixture = await mkdtemp(path.join(tmpdir(), "paseo-passages-integration-"));
const daemonHome = path.join(fixture, "daemon");
const profile = path.join(fixture, "profile");
const env = { ...process.env, PASEO_HOME: daemonHome, PASEO_ELECTRON_USER_DATA_DIR: profile };
delete env.PASEO_HOST;
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
const PROMPT_LOG = path.join(tmpdir(), "t23-prompts.jsonl");
const REPLY_FILE = path.join(tmpdir(), "t23-reply.txt");
const REJECT_FILE = path.join(tmpdir(), "t23-reject");
for (const file of [PROMPT_LOG, REPLY_FILE, REJECT_FILE]) await rm(file, { force: true });

const RED =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const BLUE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC";
const sha = (base64) => createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");

const ITEM = "发送失败时保留草稿";
const CODE = [
  "function retry(send: () => boolean) {",
  "  const attempts = 3;",
  "",
  "  for (let i = 0; i < attempts; i++) {",
  "    if (send()) return true;",
  "  }",
  "  return false;",
  "}",
].join("\n");
const FENCE = ["```ts", CODE, "```"].join("\n");
const CLOSING = "That is all for now.";
// Two lists under different headings carry the same item text: only the position tells them apart.
const LIST = ["- Save the draft before sending", `- ${ITEM}`, "- Clear the draft after a successful send"];
const REPLY = [
  "Draft handling works like this:",
  "",
  "## Retry rules",
  "",
  ...LIST,
  "",
  "## Cleanup rules",
  "",
  ...LIST,
  "",
  FENCE,
  "",
  CLOSING,
].join("\n");
const BEFORE = "前文。";
const AFTER = "后文。";
const ON_ITEM = "关闭应用后还在吗？";
const ON_CODE = "空行之后为什么从 0 开始？";
// Mirrors formatPassageComment in plugins/composer-enhancement/shared/passage-comments.ts.
const LOC1 = 'item 2 of 3 in list 1, under "Retry rules"';
const LOC2 = 'item 2 of 3 in list 2, under "Cleanup rules"';
const LOC_CODE = 'code block 1, under "Cleanup rules"';
const group = (where, quote, comment) =>
  `\nComment on ${where} of the assistant's reply. Quoted text:\n${quote.split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n")}\n\nMy comment: ${comment}\n`;

const cli = async (...args) =>
  JSON.parse(
    (
      await run(path.join(resources, "bin/paseo"), [...args, "--home", daemonHome, "--json"], {
        env,
        timeout: 60_000,
      })
    ).stdout,
  );

const asarModule = (...parts) =>
  path.join(resources, "app.asar", "node_modules", "@getpaseo", ...parts);
const agentScript = path.join(fixture, "agent-fixture.cjs");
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
    '    else if (command === "userRows") {',
    '      const { entries } = await client.fetchAgentTimeline(input.agentId, { direction: "tail", limit: 200 });',
    '      out = entries.filter(e => e.item.type === "user_message").map(({item}) => ({ messageId: item.messageId, clientMessageId: item.clientMessageId, text: item.text }));',
    '    } else if (command === "assistantTexts") {',
    '      const {entries} = await client.fetchAgentTimeline(input.agentId, {direction:"tail", limit:200});',
    '      out = entries.map(e => e.item).filter(i => i.type === "assistant_message").map(i => i.text);',
    '    } else if (command === "received") {',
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
        [agentScript, asarModule(), daemonHome, command, JSON.stringify(input)],
        { env: { ...nodeEnv, PASEO_HOME: daemonHome } },
      )
    ).stdout,
  );

/** The recorder log spans all three test conversations. Never erase earlier evidence. */
let phaseStart = 0;
function recordedPrompts() {
  if (!existsSync(PROMPT_LOG)) return [];
  return readFileSync(PROMPT_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
const prompts = () => recordedPrompts().slice(phaseStart);
const admitted = () => prompts().filter((entry) => !entry.rejected);
const text = (entry) =>
  entry.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
const images = (entry) => entry.parts.filter((part) => part.type === "image").map((part) => part.sha256);

let child;
let exited;
let browser;
let page;
let serverId;
const results = [];
const shot = (name) => page.screenshot({ path: path.join(artifacts, `${name}.png`) });
const composer = () => page.locator("[data-composer-input]:visible").first();

const draftText = () =>
  composer().evaluate((element) =>
    Array.from(element.querySelectorAll(".cm-line"))
      .map((line) => line.textContent ?? "")
      .join("\n"),
  );
async function referenceOrder(root, sent) {
  const selector = sent
    ? '[data-testid="sent-inline-agent"], [data-testid="sent-inline-skill"], [data-testid="sent-inline-image"]'
    : '[data-inline-agent], [data-inline-skill], [data-testid="composer-inline-image"]';
  return root.locator(selector).evaluateAll((nodes) =>
    nodes.map(
      (node) =>
        node.getAttribute("data-inline-agent") ??
        node.getAttribute("data-profile-id") ??
        (node.hasAttribute("data-inline-skill") || node.getAttribute("data-testid") === "sent-inline-skill"
          ? `skill:${(node.textContent ?? "").replace(/\s+/g, "")}`
          : `image:${/[\w.-]+\.png/.exec(node.textContent ?? "")?.[0] ?? node.textContent}`),
    ),
  );
}

// The sent row's inline images in order: file name, whether the thumbnail decoded, and its colour
// (the two test images are a red and a blue pixel), so a placeholder icon or a wrong image fails.
async function sentImages(root) {
  return root.getByTestId("sent-inline-image").evaluateAll((nodes) =>
    nodes.map((node) => {
      const img = node.querySelector("img");
      let colour = null;
      if (img && img.complete && img.naturalWidth > 0) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        context.drawImage(img, 0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        colour = r > 150 && g < 100 && b < 100 ? "red" : b > 150 && r < 100 && g < 100 ? "blue" : `rgb(${r},${g},${b})`;
      }
      return { name: /[\w.-]+\.png/.exec(node.textContent ?? "")?.[0] ?? null, hasThumbnail: Boolean(img), colour };
    }),
  );
}

async function snapshot() {
  return {
    text: await draftText(),
    order: await referenceOrder(composer(), false),
    previews: await page
      .getByTestId("composer-image-attachment-pill")
      .filter({ visible: true })
      .count(),
  };
}

async function startClient() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  const endpoint = `http://127.0.0.1:${port}`;
  child = spawn(path.join(app, "Contents/MacOS", appName), [`--remote-debugging-port=${port}`], {
    env,
    stdio: "inherit",
  });
  exited = once(child, "exit");
  await expect
    .poll(
      async () =>
        (await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(1000) }).catch(() => null))
          ?.ok ?? false,
      { timeout: 30_000 },
    )
    .toBe(true);
  browser = await chromium.connectOverCDP(endpoint);
  const [context] = browser.contexts();
  page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.waitForFunction(() => window.paseoDesktop?.platform === "darwin");
  await page.setViewportSize({ width: 1100, height: 820 });
}

// Paseo 0.19 keeps the timeline pinned to the newest reply, so scroll until the row stays put.
async function bringIntoView(row) {
  await expect(async () => {
    await row.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(row).toBeInViewport({ ratio: 1, timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

// Paseo 0.19 asks each app once to allow every installed plugin with client code.
let pluginsAllowed = false;
async function allowPlugins() {
  if (pluginsAllowed) return;
  const approval = page.getByTestId("plugin-execution-approval");
  await approval.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  while (await approval.isVisible()) {
    // The prompt re-renders for each plugin; retry until the shown one is gone or replaced.
    await page.getByTestId("plugin-execution-approval-allow").click({ timeout: 5_000 }).catch(() => {});
    await approval.waitFor({ state: "visible", timeout: 3_000 }).catch(() => {});
  }
  pluginsAllowed = true;
}

let projectCount = 0;
async function makeAgent(title) {
  const project = path.join(fixture, `project-${(projectCount += 1)}`);
  await run("git", ["init", "-q", project]);
  await run("git", ["-C", project, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "--allow-empty", "-qm", "seed"]);
  const { workspaceId } = await cli("workspace", "create", "--isolation", "local", "--path", project);
  let agentId;
  await expect
    .poll(
      async () => {
        try {
          ({ agentId } = await agentFixture("create", {
            provider: "t23-recorder",
            cwd: project,
            workspaceId,
            title,
            modeId: "build",
            model: "example-1",
          }));
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  const segment = /^[A-Za-z0-9._~-]+$/.test(workspaceId)
    ? workspaceId
    : `b64_${Buffer.from(workspaceId).toString("base64url")}`;
  const route = `paseo://app/h/${encodeURIComponent(serverId)}/workspace/${segment}?open=${encodeURIComponent("agent:" + agentId)}`;
  await page.goto(route);
  await allowPlugins();
  await expect(composer()).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  const url = page.url();
  await agentFixture("send", { agentId, text: "Explain draft handling." });
  await agentFixture("wait", { agentId });
  await expect(page.getByTestId("passage-reply")).toHaveCount(1, { timeout: 30_000 });
  return { agentId, url };
}

const quoteButton = (name, nth = 0) =>
  page.getByTestId("passage-reply").first().getByRole("button", { name: new RegExp(`^(Quote|引用)[:：] ?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).nth(nth);

async function comment(button, label, textValue, { cancelFirst = false, previewText } = {}) {
  const editor = page.getByTestId("passage-comment-editor");
  await button.hover();
  const draftBefore = cancelFirst ? await snapshot() : null;
  await button.click();
  await expect(editor).toHaveCount(1);
  const box = editor.getByRole("textbox", { name: /^(Comment|批注)$/ });
  if (cancelFirst) {
    // The preview is exactly the clicked passage, not the whole reply.
    if (previewText !== undefined) await expect(editor.getByTestId("passage-comment-preview")).toHaveText(previewText);
    await box.fill("discard me");
    await editor.getByRole("button", { name: /^(Cancel|取消)$/ }).click();
    await expect(editor).toHaveCount(0);
    // Independent comparison: draft text, inline-reference order and image previews as before.
    const draftAfterCancel = await snapshot();
    await writeFile(path.join(artifacts, `cancel-compare-${label}-${Date.now()}.json`), JSON.stringify({ draftBefore, draftAfterCancel }, null, 2));
    assert.deepEqual(draftAfterCancel, draftBefore, "cancel leaves the draft and attachments untouched");
    assert.ok(!(await draftText()).includes("discard me"));
    await button.hover();
    await button.click();
  }
  await page
    .getByTestId("passage-comment-editor")
    .getByRole("textbox", { name: /^(Comment|批注)$/ })
    .fill(textValue);
  await editor.getByRole("button", { name: /^(Save to draft|保存到草稿)$/ }).click();
  await expect(editor).toHaveCount(0);
}

async function pasteImage(base64, name) {
  const handled = await composer().evaluate(
    (input, [data, fileName]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([bytes], fileName, { type: "image/png" }));
      const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    },
    [base64, name],
  );
  assert.equal(handled, true, "the app did not take the pasted image");
}

/** Agent, skills and two distinguishable images; cursor between two sentences. */
async function buildMixedDraft() {
  const menu = page.getByTestId("composer-autocomplete-popover");
  await composer().click();
  await composer().fill("@调查");
  await menu.getByText("调查员", { exact: true }).click();
  await page.keyboard.insertText(" 看图");
  await pasteImage(RED, "red.png");
  await expect(composer().getByTestId("composer-inline-image")).toHaveCount(1);
  await page.keyboard.insertText(" 然后 /rev");
  await menu.getByText("/review", { exact: true }).click();
  await page.keyboard.insertText("first ");
  await page.keyboard.type("$sum");
  await menu.getByText("$summarize", { exact: true }).click();
  await page.keyboard.insertText("second ");
  await pasteImage(BLUE, "blue.png");
  await expect(composer().getByTestId("composer-inline-image")).toHaveCount(2);
  await page.keyboard.insertText(`${BEFORE}${AFTER}`);
  for (const _ of AFTER) await page.keyboard.press("ArrowLeft");
}
const MIXED_ORDER = ["mac-investigator", "image:red.png", "skill:review", "skill:summarize", "image:blue.png"];

async function phase(name, body, missingPrerequisite) {
  if (focus && !focusPhases.get(focus).includes(name)) return;
  if (missingPrerequisite) {
    results.push({ phase: name, status: 'UNVERIFIED', reason: missingPrerequisite });
    return;
  }
  phaseStart = recordedPrompts().length;
  const started = Date.now();
  try {
    const detail = await body();
    results.push({ phase: name, status: detail?.verdict ?? "PASS", detail, seconds: (Date.now() - started) / 1000 });
  } catch (error) {
    await shot(`failure-${name}`).catch(() => {});
    results.push({ phase: name, status: "FAIL", error: String(error?.message ?? error).slice(0, 3000) });
  } finally {
    await rm(REJECT_FILE, { force: true });
    await writeFile(path.join(artifacts, `${name}-receipts.json`), JSON.stringify(prompts(), null, 2));
  }
}

try {
  await mkdir(daemonHome);
  await mkdir(profile);
  await writeFile(
    path.join(daemonHome, "config.json"),
    JSON.stringify({ pluginsEnabled: true, daemon: { listen: "127.0.0.1:0", relay: { enabled: false } } }),
  );
  await writeFile(
    path.join(profile, "desktop-settings.json"),
    JSON.stringify({
      version: 1,
      settings: { daemon: { manageBuiltInDaemon: true, keepRunningAfterQuit: true }, updates: { mode: "off" } },
      migrations: { daemonStopOnQuitDefaultApplied: true },
    }),
  );
  await startClient();
  await expect
    .poll(() => page.evaluate(() => window.paseoDesktop.invoke("desktop_daemon_status")), { timeout: 60_000 })
    .toMatchObject({ home: daemonHome, status: "running", desktopManaged: true });
  const status = await cli("daemon", "status");
  serverId = status.serverId;
  const onboarding = page.getByTestId("onboarding-modal").getByRole("dialog");
  await onboarding.getByRole("button", { name: /^(Skip setup|跳过设置)$/ }).click();
  const installed = await cli("plugin", "install", path.resolve(pluginSource));
  const recorder = await cli("plugin", "install", path.resolve(recorderSource));
  const listed = await cli("plugin", "ls");
  await writeFile(path.join(artifacts, "plugins.json"), JSON.stringify({ installed, recorder, listed, daemon: status }, null, 2));
  assert.equal(installed.status, "running");
  await cli(
    "daemon",
    "config",
    "set",
    "daemon.agentProfiles",
    JSON.stringify([{ id: "mac-investigator", name: "调查员", provider: "codex", icon: "search", color: "blue" }]),
  );
  await writeFile(REPLY_FILE, REPLY);

  await phase("A-plain-two-comments", async () => {
    const { agentId } = await makeAgent("Plain two comments");
    await shot("A-reply");
    const reply = page.getByTestId("passage-reply").first();
    await expect(reply.getByRole("listitem")).toHaveCount(6);
    await composer().click();
    await page.keyboard.insertText(`${BEFORE}${AFTER}`);
    for (const _ of AFTER) await page.keyboard.press("ArrowLeft");
    await expect.poll(draftText).toBe(`${BEFORE}${AFTER}`);
    await comment(quoteButton(ITEM, 0), "item", ON_ITEM, { cancelFirst: true, previewText: ITEM });
    await comment(quoteButton("function retry(send: () => boolean) {"), "code", ON_CODE);
    const saved = BEFORE + group(LOC1, ITEM, ON_ITEM) + group(LOC_CODE, FENCE, ON_CODE) + AFTER;
    await expect.poll(draftText).toBe(saved);
    await shot("A-draft-two-comments");
    assert.deepEqual(admitted().map(text), ["Explain draft handling."]);
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => admitted().map(text), { timeout: 30_000 }).toEqual(["Explain draft handling.", saved]);
    assert.deepEqual(await agentFixture("received", { agentId }), ["Explain draft handling.", saved]);
    await agentFixture("wait", { agentId });
    const check = async (stage) => {
      const sent = page.getByTestId("user-message").filter({ hasText: ON_ITEM });
      await expect(sent).toHaveCount(1, { timeout: 60_000 });
      await expect(sent).toContainText(ON_CODE);
      await expect(sent).toContainText(ITEM);
      await expect(sent).toContainText(`Comment on ${LOC1} of the assistant's reply`);
      await expect(sent).toContainText(`Comment on ${LOC_CODE} of the assistant's reply`);
      await expect(sent).not.toContainText("list 2, under");
      await expect(sent).not.toContainText("<passage-comment>");
      await expect(page.getByTestId("passage-message")).toHaveCount(0);
      await sent.scrollIntoViewIfNeeded();
      await shot(`A-sent-${stage}`);
    };
    await check("sent");
    await page.reload();
    await expect(composer()).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
    await check("reloaded");
    assert.equal(admitted().length, 2);
    return { receivedAtProvider: admitted().map(text).length };
  });

  // Same mixed draft and send boundary; only the second quote differs between these cases.
  const twoMixedComments = async ({ prefix, title, second }) => {
    const { agentId } = await makeAgent(title);
    const cleanup = "这一步也会保留图片吗？";
    const firstSaved = group(LOC2, ITEM, cleanup);
    const both = firstSaved + group(second.where, second.quote, second.question);
    const seed = "Explain draft handling.";
    const expected = `调查员  看图 然后 /review first /summarize second ${BEFORE}${both}${AFTER}`;
    const reply = page.getByTestId("passage-reply").first();
    const matched = reply.getByRole("listitem").filter({ hasText: ITEM });
    await expect(matched).toHaveCount(2);
    await buildMixedDraft();
    const base = await snapshot();
    assert.deepEqual(base.order, MIXED_ORDER);
    assert.equal(base.previews, 2);
    const withGroups = groups => ({ ...base, text: base.text.replace(`${BEFORE}${AFTER}`, `${BEFORE}${groups}${AFTER}`) });
    assert.ok(base.text.endsWith(`${BEFORE}${AFTER}`));
    await comment(quoteButton(ITEM, 1), "cleanup", cleanup);
    await expect.poll(snapshot).toEqual(withGroups(firstSaved));
    await comment(quoteButton(second.button), "second", second.question);
    await expect.poll(snapshot).toEqual(withGroups(both));
    assert.deepEqual(prompts().map(text), [seed], "saving both comments did not send");
    await shot(`${prefix}-draft`);
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => admitted().map(text), { timeout: 30_000 }).toEqual([seed, expected]);
    await agentFixture("wait", { agentId });
    const [, received] = admitted();
    assert.deepEqual(images(received), [sha(RED), sha(BLUE)]);
    const history = await agentFixture("userRows", { agentId });
    assert.deepEqual(history.map(row => row.text), [seed, expected]);
    const ids = [history[1].messageId, history[1].clientMessageId].filter(Boolean);
    assert.ok(ids.length);
    const selector = await page.evaluate(ids => [...new Set(ids)].map(id => `[data-message-id="${CSS.escape(id)}"]`).join(","), ids);
    const view = async (stage) => {
      const row = page.locator(selector).getByTestId("user-message");
      await expect(row).toHaveCount(1, { timeout: 30_000 });
      // The host may collapse a long message. Read the full code and second question as a user would.
      if (second.quote === FENCE) {
        const more = row.getByText(/^(Show more|展开|显示更多)$/);
        if (await more.isVisible()) await more.click();
      }
      await bringIntoView(row);
      const rowText = await row.innerText();
      const normalize = s => s.replace(/\s+/g, " ").trim();
      assert.ok(normalize(rowText).includes(normalize(`${BEFORE}${both}${AFTER}`)), "both visible source/quote/question groups remain paired in draft order");
      assert.equal(rowText.split(ITEM).length - 1, second.quote === ITEM ? 2 : 1);
      if (second.quote === FENCE) {
        assert.ok(rowText.includes(group(LOC_CODE, FENCE, ON_CODE).trim()), "visible code retains its blank line and indentation");
        await expect(row.getByText(/^(Show more|展开|显示更多)$/)).toHaveCount(0);
      }
      const order = await referenceOrder(row, true);
      assert.deepEqual(order, MIXED_ORDER);
      const thumbs = row.getByTestId("sent-inline-image").locator("img");
      await expect(thumbs).toHaveCount(2);
      for (const img of await thumbs.all()) await expect(img).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => (await sentImages(row)).map(i => i.colour)).toEqual(["red", "blue"]);
      const centers = await thumbs.evaluateAll(imgs => imgs.map(img => {
        const r = img.getBoundingClientRect();
        return [Math.floor(r.x + r.width / 2), Math.floor(r.y + r.height / 2)];
      }));
      const file = `${prefix}-${stage}.png`;
      const screen = await page.screenshot({ path: path.join(artifacts, file), scale: "css" });
      return { stage, file, sha256: createHash("sha256").update(screen).digest("hex"), centers, order, rowText,
        messageId: await row.evaluate(el => el.closest("[data-message-id]").dataset.messageId),
        documentTimeOrigin: await page.evaluate(() => performance.timeOrigin) };
    };
    const sent = await view("sent");
    await page.reload();
    const reloaded = await view("reloaded");
    assert.ok(reloaded.documentTimeOrigin > sent.documentTimeOrigin);
    assert.equal(reloaded.messageId, sent.messageId);
    assert.deepEqual(await agentFixture("received", { agentId }), [seed, expected]);
    assert.equal(prompts().length, 2, "one seed and one user send in total");
    await writeFile(path.join(artifacts, `${prefix}-evidence.json`), JSON.stringify({ expected, history, sent, reloaded }, null, 2));
    return { annotatedMessagesAccepted: 1, pairedLocations: [LOC2, second.where], messageId: sent.messageId };
  };
  await phase(reverseMixed, () => twoMixedComments({ prefix: "G", title: "Reverse-order passage comments",
    second: { button: ITEM, where: LOC1, quote: ITEM, question: "可以隔多久再试？" } }));
  await phase(mixedCode, () => twoMixedComments({ prefix: "H", title: "List and code in a mixed draft",
    second: { button: CODE.split("\n")[0], where: LOC_CODE, quote: FENCE, question: ON_CODE } }));

  const retryExpected = { seed: 'Explain draft handling.', message: `调查员  看图 然后 /review first /summarize second ${BEFORE}${group(LOC2, ITEM, ON_ITEM)}${AFTER}`, imageHashes: [sha(RED), sha(BLUE)] };
  const question = 'Continue this session: follow-up J only.';
  let retried, initialHistory, history, retryStart, nextSendStart;
  let retryAttempted = false;
  await phase(retryPhase, async () => {
    retryStart = phaseStart;
    const { agentId, url } = await makeAgent("Mixed retry");
    await buildMixedDraft();
    const base = await snapshot();
    assert.deepEqual(base.order, MIXED_ORDER);
    assert.equal(base.previews, 2);
    // The SECOND list's item: same words as the first list's, a different place.
    await comment(quoteButton(ITEM, 1), "item", ON_ITEM, { cancelFirst: true, previewText: ITEM });
    const saved = await snapshot();
    await expect.poll(draftText).toContain(group(LOC2, ITEM, ON_ITEM));
    assert.ok(!saved.text.includes("list 1, under"), "position is the clicked list, not the first match");
    assert.equal(saved.text.replace(`${BEFORE}${group(LOC2, ITEM, ON_ITEM)}${AFTER}`, `${BEFORE}${AFTER}`), base.text);
    assert.deepEqual({ ...saved, text: "" }, { ...base, text: "" });
    await shot("B-draft-with-comment");
    // Reopen on the same device.
    await page.goto(url);
    await expect(composer()).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
    await expect.poll(snapshot, { timeout: 30_000 }).toEqual(saved);
    await shot("B-draft-after-reload");
    // AC2: the reopened draft is really editable and deletable, then back to the pending state.
    await composer().click();
    await page.keyboard.press("Meta+ArrowDown");
    await page.keyboard.insertText("!");
    await expect.poll(draftText).toBe(`${saved.text}!`);
    await page.keyboard.press("Backspace");
    assert.deepEqual(await snapshot(), saved, "editing then undoing the edit leaves the draft as saved");
    // Delete the whole comment group (its four lines and the newline that opens it).
    await page.keyboard.press("Home");
    for (let line = 0; line < 4; line += 1) await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Backspace");
    await expect.poll(snapshot).toEqual(base);
    await shot("B-draft-comment-deleted");
    // Restore the pending state by saving the same comment again at the same cursor.
    await comment(quoteButton(ITEM, 1), "item", ON_ITEM);
    assert.deepEqual(await snapshot(), saved, "re-saving restores the exact pending draft");
    await shot("B-draft-restored-after-edit");
    await writeFile(path.join(artifacts, "B-ac2-draft-edit.json"), JSON.stringify({ reopened: saved, afterDeletingComment: base, restored: await snapshot() }, null, 2));

    await writeFile(REJECT_FILE, "1");
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Rejected by the isolated receiver" })).toBeVisible({ timeout: 30_000 });
    await expect.poll(snapshot, { timeout: 15_000 }).toEqual(saved);
    await shot("B-restored-after-refusal");
    await delay(3000);
    assert.equal(prompts().filter((entry) => entry.rejected).length, 1, "refused exactly once, no automatic resend");
    assert.deepEqual(admitted().map(text), ["Explain draft handling."], "provider admitted nothing new");
    // The daemon timeline and the provider's admission log are independent boundaries.
    // Preserve discrepancies but still exercise the actual retry and observe the sent row.
    const afterRefusal = {
      timelineTexts: await agentFixture("received", { agentId }),
      cardsInTimeline: await page.getByTestId("passage-message").count(),
    };
    const beforeRetry = await agentFixture("userRows", { agentId });
    await writeFile(path.join(artifacts, "B-refusal.json"), JSON.stringify(afterRefusal, null, 2));
    assert.deepEqual(await snapshot(), saved);

    await rm(REJECT_FILE, { force: true });
    await composer().focus();
    await page.keyboard.press("Enter");
    retryAttempted = true;
    await expect.poll(() => admitted().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    const [, last] = admitted();
    retried = { agentId, last, beforeRetry, afterRefusal };
    await agentFixture("wait", { agentId });
    await delay(3000);
    return retryAdmission(prompts(), retryExpected);
  });

  const noRetry = !retried && 'No confirmed retry receipt or session';
  const readHistory = async () => {
    const timeline = await agentFixture('received', {agentId: retried.agentId});
    const rows = page.getByTestId('user-message').filter({hasText: ON_ITEM});
    await expect(rows.first()).toBeAttached({timeout:30_000});
    return { timeline, visibleCopies: await rows.count() };
  };
  await phase(initialHistoryPhase, async () => {
    initialHistory = await readHistory();
    return initialHistory;
  }, noRetry);

  await phase(viewportPhase, async () => {
    const { agentId, last, beforeRetry } = retried;
    const afterRetry = await agentFixture("userRows", { agentId });
    const ids = (row) => [row.messageId, row.clientMessageId].filter(Boolean);
    const priorIds = new Set(beforeRetry.flatMap(ids));
    const newRows = afterRetry.filter(row => row.text === text(last) && ids(row).length && ids(row).every(id => !priorIds.has(id)));
    await writeFile(path.join(artifacts, "B-retry-identity.json"), JSON.stringify({ beforeRetry, afterRetry, newRows }, null, 2));
    assert.ok(beforeRetry.every(row => ids(row).length), "each pre-retry row must be identifiable");
    assert.equal(newRows.length, 1, "one new persisted user row after the one admitted retry");
    const retryIds = [...new Set(ids(newRows[0]))];
    const observe = async (stage) => {
      const selector = await page.evaluate(ids => ids.map(id => `[data-message-id="${CSS.escape(id)}"]`).join(", "), retryIds);
      const sent = page.locator(selector).getByTestId("user-message").filter({ hasText: ON_ITEM });
      await expect(sent).toHaveCount(1, { timeout: 15_000 });
      await sent.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect(sent).toBeInViewport({ ratio: 1 });
      await expect(sent).toContainText(ITEM);
      await expect(sent).toContainText(`Comment on ${LOC2} of the assistant's reply`);
      await expect(sent).not.toContainText("list 1, under");
      const thumbs = sent.getByTestId("sent-inline-image").locator("img");
      await expect(thumbs).toHaveCount(2);
      // A late timeline layout can move the row after the first scroll. Reacquire the very
      // same persisted row; the screenshot pixel and message-ID checks below still apply.
      await expect(async () => {
        await sent.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
        for (const img of await thumbs.all()) await expect(img).toBeInViewport({ ratio: 1, timeout: 700 });
      }).toPass({ timeout: 6000 });
      await expect.poll(async () => (await sentImages(sent)).map(img => img.colour)).toEqual(["red", "blue"]);
      const centers = await thumbs.evaluateAll(imgs => imgs.map(img => {
        const r = img.getBoundingClientRect();
        return { x: Math.floor(r.left + r.width / 2), y: Math.floor(r.top + r.height / 2) };
      }));
      const messageId = await sent.evaluate(el => el.closest("[data-message-id]").dataset.messageId);
      // Read the full composited viewport screenshot, NOT the img source. This also catches occlusion.
      const file = `B-sent-${stage}.png`;
      const png = await page.screenshot({ path: path.join(artifacts, file), scale: "css" });
      const pixels = await page.evaluate(async ({ png64, centers }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png64}`)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        ctx.drawImage(bitmap, 0, 0); bitmap.close();
        return centers.map(({x, y}) => Array.from(ctx.getImageData(x, y, 1, 1).data));
      }, { png64: png.toString("base64"), centers });
      const evidence = { stage, messageId, documentTimeOrigin: await page.evaluate(() => performance.timeOrigin), file,
        sha256: createHash("sha256").update(png).digest("hex"), centers, pixels, rowText: await sent.innerText(), inline: await referenceOrder(sent, true) };
      await writeFile(path.join(artifacts, `B-viewport-${stage}.json`), JSON.stringify(evidence, null, 2));
      const [[r1,g1,b1,a1],[r2,g2,b2,a2]] = pixels;
      assert.ok(r1 > 150 && g1 < 100 && b1 < 100 && a1 === 255 && b2 > 150 && r2 < 100 && g2 < 100 && a2 === 255, "retry row must paint red, then blue, on screen");
      return {
        visible: true,
        quoted: (await sent.innerText()).includes(ITEM),
        position: (await sent.innerText()).match(/Comment on (.*?) of the assistant's reply/)?.[1],
        cards: await page.getByTestId("passage-message").count(),
        inlineReferences: await referenceOrder(sent, true),
        inlineImages: await sent.getByTestId("sent-inline-image").count(),
        images: await sentImages(sent),
      };
    };
    const sentView = await observe("sent");
    await page.reload();
    await expect(composer()).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
    const reloadedView = await observe("reloaded");
    const expectedView = { visible: true, quoted: true, position: LOC2, cards: 0, inlineReferences: MIXED_ORDER, inlineImages: 2, images: [{ name: "red.png", hasThumbnail: true, colour: "red" }, { name: "blue.png", hasThumbnail: true, colour: "blue" }] };
    assert.equal(retried.afterRefusal.cardsInTimeline, 0);
    assert.deepEqual(sentView, expectedView);
    assert.deepEqual(reloadedView, expectedView);
    return { sentView, reloadedView };
  }, noRetry);

  await phase(historyPhase, async () => {
    const {afterRefusal} = retried;
    await page.reload();
    await expect(composer()).toHaveAttribute('contenteditable', 'true', {timeout:30_000});
    const reloaded = await readHistory();
    const observed = {afterRefusal: afterRefusal.timelineTexts, afterRetry: initialHistory.timeline, afterReload: reloaded.timeline,
      visibleBefore: initialHistory.visibleCopies, visibleAfter: reloaded.visibleCopies};
    await writeFile(path.join(artifacts, 'B-history.json'), JSON.stringify(observed, null, 2));
    history = observed;
    return historyVerdict(history, retryExpected);
  }, noRetry || (!initialHistory && 'Missing pre-reload history observation'));

  // Preserve the original B verdict independently of J, including a strict red history check.
  if (retryStart !== undefined) {
    const statuses = [retryPhase, initialHistoryPhase, viewportPhase, historyPhase].map(name => results.find(r => r.phase === name)?.status);
    results.push({ phase: 'B-mixed-retry', status: statuses.includes('FAIL') ? 'FAIL' : statuses.every(s => s === 'PASS') ? 'PASS' : 'UNVERIFIED' });
  }

  // This independent verdict is about the *next*
  // turn of that very same conversation, after the UI has refreshed and still shows the history.
  await phase(followupPhase, async () => {
    const { agentId, last } = retried;
    // Own this refresh: neither a screenshot failure nor a history assertion gates J.
    await page.reload();
    await expect(composer()).toHaveAttribute('contenteditable', 'true', {timeout:30_000});
    const rows = await agentFixture('received', {agentId});
    const answer = "Follow-up J completed by the isolated receiver.";
    const checkReplies = () => agentFixture("assistantTexts", { agentId });
    const before = await checkReplies();
    const refusalNotice = "[System Error] Rejected by the isolated receiver";
    assert.deepEqual(before, [REPLY, refusalNotice, REPLY], "two provider replies and the host's explicit rejection notice");
    await writeFile(REPLY_FILE, answer);
    try {
      await composer().click();
      await page.keyboard.insertText(question);
      // The empty editor includes a visible placeholder. Check the actual draft after typing.
      assert.deepEqual(await snapshot(), { text: question, order: [], previews: 0 });
      nextSendStart = recordedPrompts().length;
      await page.keyboard.press("Enter");
      await expect.poll(() => recordedPrompts().slice(nextSendStart).filter(r => !r.rejected).length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
      await agentFixture("wait", { agentId });
      const response = page.getByTestId("passage-reply").getByText(answer, { exact: true });
      await expect(response).toBeVisible();
      await page.reload();
      await expect(response).toBeVisible({ timeout: 30_000 });
      const after = await checkReplies();
      assert.deepEqual(after, [...before, answer]);
      assert.deepEqual(await agentFixture("received", { agentId }), [...rows, question]);
      const next = followupAdmission(recordedPrompts().slice(nextSendStart), last, question);
      return { verdict: next.verdict, retryCopiesInHistory: rows.filter(t => t === retryExpected.message).length, refusalNotice,
        providerRepliesBefore: before.filter(t => t === REPLY).length, providerRepliesAfter: after.filter(t => t !== refusalNotice).length,
        acceptedFollowups: next.accepted, input: question, answer };
    } finally {
      await writeFile(REPLY_FILE, REPLY);
    }
  }, noRetry);

  if (retryStart !== undefined) {
    const status = name => results.find(r => r.phase === name)?.status ?? 'UNVERIFIED';
    const log = recordedPrompts();
    // Continuous receiver window: catch an automatic replay even between two GUI phases.
    const historyReadFailed = [status(initialHistoryPhase), status(historyPhase)].includes('FAIL') && !history;
    const evidence = {
      expected: { ...retryExpected, question },
      retryReceipts: retryAttempted ? log.slice(retryStart, nextSendStart) : null,
      nextReceipts: nextSendStart === undefined ? null : log.slice(nextSendStart),
      history: history ?? null,
      observations: {
        draftAndRetry: status(retryPhase),
        historyRead: historyReadFailed ? 'FAIL' : history ? 'PASS' : 'UNVERIFIED',
        viewport: status(viewportPhase),
        continuation: nextSendStart === undefined ? 'UNVERIFIED' : status(followupPhase),
      },
    };
    await writeFile(path.join(artifacts, 'retry-evidence.json'), JSON.stringify(evidence, null, 2));
    const report = retryReport(evidence);
    const { disposition } = report;
    await writeFile(path.join(artifacts, 'retry-verdicts.json'), JSON.stringify(report, null, 2));
    results.push({phase:'retry-summary', status: disposition === 'PASS' ? 'PASS' : disposition === 'UNVERIFIED' ? 'UNVERIFIED' : 'FAIL', detail: report});
  }

  await phase("C-control-host-row", async () => {
    const { agentId } = await makeAgent("Control");
    const before = admitted().length;
    await buildMixedDraft();
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => admitted().length, { timeout: 30_000 }).toBe(before + 1);
    await agentFixture("wait", { agentId });
    const row = page.getByTestId("user-message").filter({ hasText: BEFORE });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId("passage-message")).toHaveCount(0);
    const order = await referenceOrder(row, true);
    await shot("C-host-row");
    assert.deepEqual(order, MIXED_ORDER);
    await expect(row.getByTestId("sent-inline-image")).toHaveCount(2);
    assert.deepEqual(images(admitted().at(-1)), [sha(RED), sha(BLUE)]);
    return { order };
  });

  // Isolate mixed-row rendering from any refusal/retry reconciliation in B.
  await phase("D-mixed-first-send", async () => {
    const { agentId } = await makeAgent("Mixed first send");
    await buildMixedDraft();
    await comment(quoteButton(ITEM, 1), "item", ON_ITEM);
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => admitted().length).toBe(2);
    assert.deepEqual(images(admitted().at(-1)), [sha(RED), sha(BLUE)]);
    await agentFixture("wait", { agentId });
    await page.reload();
    const row = page.getByTestId("user-message").filter({ hasText: ON_ITEM });
    await expect(row).toHaveCount(1, { timeout: 30_000 });
    await expect(row).toContainText(ITEM);
    await expect(row).toContainText(`Comment on ${LOC2} of the assistant's reply`);
    await bringIntoView(row);
    const view = { cards: await page.getByTestId("passage-message").count(), inline: await referenceOrder(row, true), images: await sentImages(row) };
    await shot("D-mixed-first-send-reloaded");
    await writeFile(path.join(artifacts, "D-view.json"), JSON.stringify(view, null, 2));
    assert.deepEqual(view, { cards: 0, inline: MIXED_ORDER, images: [{ name: "red.png", hasThumbnail: true, colour: "red" }, { name: "blue.png", hasThumbnail: true, colour: "blue" }] });
  });

  // Test the Markdown *as rendered* and the independent provider input; do not follow the link.
  await phase(markdownEdges, async () => {
    const tabCode = "\tf()\n\n\t  g()";
    const pythonFence = '  ```py\n  if True:\n  \t  print("a")\n      print("b")\n  ```';
    const pythonCode = 'if True:\n    print("a")\n    print("b")';
    const source = ["1. First", "1. Second", "1. Read [manual][m]", "", "- A", "  ~~~", "  x", "- B", "", "After", "",
      "> quote", "# Section", "Body", "", "- Parent", "  - left", "  - right", "", "List finished.", "", tabCode, "", "- Example", "", pythonFence, "", "[m]: https://example.com/manual", '  "first title line', '  second title line"', 'Keep this paragraph.'].join("\n");
    await writeFile(REPLY_FILE, source);
    try {
      const { agentId } = await makeAgent("Markdown source boundaries");
      const reply = page.getByTestId("passage-reply").first();
      const numbers = await reply.locator('ol > li').evaluateAll(items => items.map(li => {
        const ol = li.parentElement;
        return ol.start + Array.from(ol.children).indexOf(li);
      }));
      assert.deepEqual(numbers, [1, 2, 3]);
      const link = reply.getByRole('link', { name: 'manual', exact: true });
      await expect(link).toHaveAttribute('href', 'https://example.com/manual');
      await expect(link).toHaveAttribute('title', 'first title line\nsecond title line');
      await expect(reply).not.toContainText('first title line');
      await expect(quoteButton('Keep this paragraph.')).toHaveCount(1);
      await expect(reply.getByText('right', {exact:true})).toHaveCount(1);
      await expect(quoteButton('Body')).toHaveCount(1);
      // Keyboard and hover reveal the button on the actual passage, not a detached picker.
      await quoteButton('First').focus();
      await page.keyboard.press('Tab');
      await expect(quoteButton('Second')).toBeFocused();
      await reply.getByText('right', { exact: true }).hover();
      await expect.poll(() => quoteButton('right').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
      await shot('I-targets');
      const clipboard = async () => (await run('pbpaste', [], { env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } })).stdout;
      await reply.getByText('x', { exact: true }).hover();
      await reply.getByRole('button', { name: /^(Copy code|复制代码)$/ }).first().click();
      await expect.poll(clipboard).toBe('x');
      await reply.getByText('True', { exact: true }).hover(); // one visible Python syntax token
      await reply.getByRole('button', { name: /^(Copy code|复制代码)$/ }).last().click();
      await expect.poll(clipboard).toBe(pythonCode);
      await page.getByTestId('turn-footer').last().getByRole('button', {name: /^(Copy turn|复制回合)$/}).click();
      await expect.poll(clipboard).toBe(source);
      await quoteButton('if True:').hover();
      await quoteButton('if True:').click();
      const editor = page.getByTestId('passage-comment-editor');
      const preview = editor.getByTestId('passage-comment-preview');
      await preview.getByText('True', { exact: true }).hover();
      await preview.getByRole('button', { name: /^(Copy code|复制代码)$/ }).click();
      await expect.poll(clipboard).toBe(pythonCode);
      await shot('I-python-preview');
      await editor.getByRole('button', { name: /^(Cancel|取消)$/ }).click();
      const chosen = [
        ['A', 'item 1 of 2 in list 2', 'A\n~~~\nx', 'Only this item?'],
        ['x', 'code block 1', '~~~\nx', 'Where does this fence end?'],
        ['right', 'item 2 of 2 in list 4, under "Section"', 'right', 'Only this child?'],
        ['f()', 'code block 2, under "Section"', tabCode, 'Are both tabs preserved?'],
        ['if True:', 'code block 3, under "Section"', pythonFence, 'Are both print calls at the same indentation?'],
      ];
      await composer().click();
      await page.keyboard.insertText(BEFORE + AFTER);
      for (const _ of AFTER) await page.keyboard.press('ArrowLeft');
      let expected = BEFORE;
      for (const [label, location, quote, question] of chosen) {
        await comment(quoteButton(label), label, question);
        expected += group(location, quote, question);
      }
      expected += AFTER;
      await expect.poll(draftText).toBe(expected);
      assert.equal(admitted().length, 1);
      await composer().focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => admitted().map(text), {timeout:30_000}).toEqual(['Explain draft handling.', expected]);
      await agentFixture('wait', { agentId });
      assert.deepEqual(await agentFixture('received', {agentId}), ['Explain draft handling.', expected]);
      return { numbers, copiedCode: 'x', pythonCopiedFromReplyAndPreview: pythonCode, linkTitle: await link.getAttribute('title'), copiedTurnExactly: true, annotatedAdmissions: 1, selections: chosen.length };
    } finally {
      await writeFile(REPLY_FILE, REPLY);
    }
  });

  // Controls for the duplicate-history question: no comment, same refusal then manual retry.
  // They show whether history duplication depends on the comment text or is the host's own
  // handling of a provider refusal. Both assert the same single-entry expectation as B.
  const refusalControl = async (name, title, build) => {
    const { agentId } = await makeAgent(title);
    await build();
    await writeFile(REJECT_FILE, "1");
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Rejected by the isolated receiver" })).toBeVisible({ timeout: 30_000 });
    await delay(3000);
    assert.equal(prompts().filter((entry) => entry.rejected).length, 1);
    const afterRefusal = await agentFixture("received", { agentId });
    await rm(REJECT_FILE, { force: true });
    await composer().focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => admitted().length, { timeout: 30_000 }).toBe(2);
    await delay(3000);
    await agentFixture("wait", { agentId });
    const retryTimeline = await agentFixture("received", { agentId });
    const sentText = text(admitted().at(-1));
    const actual = { admittedByProvider: admitted().length, afterRefusal, retryTimeline };
    await writeFile(path.join(artifacts, `${name}.json`), JSON.stringify(actual, null, 2));
    assert.deepEqual(actual, {
      admittedByProvider: 2,
      afterRefusal: ["Explain draft handling."],
      retryTimeline: ["Explain draft handling.", sentText],
    });
  };
  await phase("E-control-mixed-no-comment", () => refusalControl("E-control", "Control mixed refusal", buildMixedDraft));
  await phase("F-control-plain-text", () =>
    refusalControl("F-control", "Control plain refusal", async () => {
      await composer().click();
      await page.keyboard.insertText("plain retry control");
    }),
  );
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, "setup-failure.png") }).catch(() => {});
  results.push({ phase: "setup", status: "FAIL", error: String(error?.stack ?? error).slice(0, 3000) });
} finally {
  await writeFile(path.join(artifacts, "integration-results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  await browser?.close().catch(() => {});
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await Promise.race([exited, delay(20_000, null, { ref: false })]).catch(() => {});
  }
  if ((await cli("daemon", "status").catch(() => null))?.pid) await cli("daemon", "stop").catch(() => {});
  await rm(fixture, { recursive: true, force: true });
  for (const file of [REPLY_FILE, REJECT_FILE]) await rm(file, { force: true });
}
process.exitCode = results.length > 0 && results.every((entry) => entry.status === "PASS") ? 0 : 1;
