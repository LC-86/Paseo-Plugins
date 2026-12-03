// Composer Enhancement passage comments (#23): a mixed text/image/skill/agent draft that gets a
// passage comment, survives reopening, a definite failed send, and a manual retry.
// prepare-host.sh copies this file into packages/app/e2e/browser/ and the recorder provider fixture
// next to the plugin. The fixture is a test-only provider plugin (published plugin API) that records
// the exact prompt parts the provider boundary receives; it does not touch the host.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { seedAgentProfiles } from "../support/helpers/agent-profiles";
import { gateNextAgentMessage } from "../support/helpers/agent-message-gate";
import { composerLocator, expectComposerVisible, openAttachmentMenu } from "../support/helpers/composer";
import { installLocalDesktopHost } from "../support/helpers/local-desktop-host";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { seedWorkspace } from "../support/helpers/seed-client";
import { connectNewWorkspaceDaemonClient } from "../support/helpers/new-workspace";
import { createAgentTabFromMenu, selectWorkspaceTab } from "../support/helpers/workspace-tabs";

const PLUGIN_ID = "composer-enhancement";
// Two distinguishable 1x1 PNGs: before.png is red, after.png is blue.
const RED = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const BLUE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC";
const sha = (base64: string) => createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
const PROMPT_LOG = path.join(tmpdir(), "t23-prompts.jsonl");
const ITEM = "发送失败时保留草稿";
const COMMENT = "关闭应用后还在吗？";
const BEFORE = "前文。";
const AFTER = "后文。";
const SEGMENT = `Comment on item 2 of 3 in list 1 of the assistant's reply. Quoted text:\n> ${ITEM}\n\nMy comment: ${COMMENT}`;
const FAILURE = "Rejected by the isolated receiver";

interface Scenario {
  page: Page;
  input: Locator;
  gate: Awaited<ReturnType<typeof gateNextAgentMessage>>;
  agent: { agentId: string; workspaceId: string; cwd: string; client: Awaited<ReturnType<typeof seedWorkspace>>["client"] };
  route: string;
  profileId: string;
}

async function draftText(input: Locator): Promise<string> {
  return input.evaluate((element) =>
    element instanceof HTMLTextAreaElement
      ? element.value
      : Array.from(element.querySelectorAll(".cm-line"))
          .map((line) => line.textContent ?? "")
          .join("\n") || (element.textContent ?? ""),
  );
}

async function referenceOrder(root: Locator, sent: boolean): Promise<string[]> {
  const selector = sent
    ? '[data-testid="sent-inline-agent"], [data-testid="sent-inline-skill"], [data-testid="sent-inline-image"]'
    : '[data-inline-agent], [data-inline-skill], [data-testid="composer-inline-image"]';
  return root.locator(selector).evaluateAll((nodes) =>
    nodes.map(
      (node) =>
        node.getAttribute("data-inline-agent") ??
        node.getAttribute("data-profile-id") ??
        (node.hasAttribute("data-inline-skill") ||
        node.getAttribute("data-testid") === "sent-inline-skill"
          ? `skill:${(node.textContent ?? "").replace(/\s+/g, "")}`
          : `image:${/[\w.-]+\.png/.exec(node.textContent ?? "")?.[0] ?? node.textContent}`),
    ),
  );
}

/** Everything the user can see or edit in the draft, in order. */
async function snapshot({ page, input }: Scenario) {
  return {
    text: await draftText(input),
    order: await referenceOrder(input, false),
    agents: await input.locator("[data-inline-agent]").allTextContents(),
    skills: await input.locator("[data-inline-skill]").allTextContents(),
    images: await input.getByTestId("composer-inline-image").allTextContents(),
    previews: await page
      .getByTestId("composer-image-attachment-pill")
      .filter({ visible: true })
      .count(),
  };
}

function expectedOrder(profileId: string): string[] {
  return [
    profileId,
    "image:before.png",
    "skill:review",
    "skill:summarize",
    "image:after.png",
  ];
}

async function timelineUserTexts(scenario: Scenario): Promise<string[]> {
  const timeline = await scenario.agent.client.fetchAgentTimeline(scenario.agent.agentId, {
    direction: "tail",
    limit: 100,
  });
  return timeline.entries
    .map(({ item }) => item)
    .filter((item) => item.type === "user_message")
    .map((item) => (item as { text: string }).text);
}

interface RecordedPrompt {
  parts: Array<{ type: string; text?: string; mimeType?: string; bytes?: number; sha256?: string }>;
}

/** Every prompt the recorder provider was actually given, oldest first. */
function recordedPrompts(): RecordedPrompt[] {
  if (!existsSync(PROMPT_LOG)) return [];
  return readFileSync(PROMPT_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RecordedPrompt);
}

const promptText = (prompt: RecordedPrompt) =>
  prompt.parts.flatMap((part) => (part.type === "text" ? [part.text ?? ""] : [])).join("\n");
const promptImages = (prompt: RecordedPrompt) =>
  prompt.parts.filter((part) => part.type === "image").map((part) => part.sha256);

async function setUp(page: Page): Promise<{ scenario: Scenario; cleanup: () => Promise<void> }> {
  await page.setViewportSize({ width: 1100, height: 900 });
  const pluginPath = path.resolve(__dirname, "../../../../composer-enhancement-plugin");
  await installLocalDesktopHost(page, pluginPath, "darwin");
  // Native attachment storage is the test boundary. It lives in localStorage so a reload keeps it.
  await page.addInitScript((fixtures) => {
    const desktop = window.paseoDesktop;
    const invoke = desktop?.invoke;
    if (!desktop || !invoke) throw new Error("Desktop bridge is unavailable");
    const files = (): Record<string, string> =>
      JSON.parse(localStorage.getItem("t23-files") ?? "{}");
    const save = (next: Record<string, string>) =>
      localStorage.setItem("t23-files", JSON.stringify(next));
    desktop.dialog = {
      open: async () => {
        const picked = Number(sessionStorage.getItem("t23-picked") ?? "0") + 1;
        sessionStorage.setItem("t23-picked", String(picked));
        return `/fixture/${picked === 1 ? "before" : "after"}.png`;
      },
    };
    desktop.invoke = async (command, args = {}) => {
      if (command === "copy_attachment_file" || command === "write_attachment_base64") {
        const base64 =
          command === "copy_attachment_file"
            ? String(args.sourcePath).includes("before")
              ? fixtures.red
              : fixtures.blue
            : String(args.base64);
        const stored = `/fixture/attachments/${String(args.attachmentId)}`;
        save({ ...files(), [stored]: base64 });
        return { path: stored, byteSize: atob(base64).length };
      }
      if (command === "read_file_base64") return files()[String(args.path)] ?? "";
      if (command === "delete_attachment_file") {
        const next = files();
        const had = String(args.path) in next;
        delete next[String(args.path)];
        save(next);
        return had;
      }
      if (command === "garbage_collect_attachment_files") return 0;
      return invoke(command, args);
    };
  }, { red: RED, blue: BLUE });
  const gate = await gateNextAgentMessage(page, [
    { name: "review", description: "Review", argumentHint: "", kind: "skill" },
    { name: "summarize", description: "Summarize", argumentHint: "", kind: "skill" },
  ]);
  const profileId = "p23-investigator";
  const profiles = await seedAgentProfiles([
    { id: profileId, name: "调查员", provider: "codex", icon: "search", color: "blue" },
  ]);
  const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
  const previous = await client.getDaemonConfig();
  await client.patchDaemonConfig({ pluginsEnabled: true });
  await client.installDirectoryPlugin(pluginPath);
  // Test-only provider that records what it is actually given, at the provider boundary.
  await client.installDirectoryPlugin(
    path.resolve(__dirname, "../../../../prompt-recorder-provider-plugin"),
  );
  rmSync(PROMPT_LOG, { force: true });
  const workspace = await seedWorkspace({ repoPrefix: "passage-draft-retry-" });
  const created = await workspace.client.createAgent({
    provider: "t23-recorder",
    cwd: workspace.repoPath,
    workspaceId: workspace.workspaceId,
    title: "Passage draft retry",
    modeId: "build",
    model: "example-1",
  });
  const agent = {
    agentId: created.id,
    workspaceId: workspace.workspaceId,
    cwd: workspace.repoPath,
    client: workspace.client,
  };
  const cleanup = async () => {
    await client.removePlugin(PLUGIN_ID).catch(() => undefined);
    await client.removePlugin("t23-prompt-recorder").catch(() => undefined);
    await client
      .patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled ?? false })
      .catch(() => undefined);
    await client.close().catch(() => undefined);
    await workspace.cleanup();
    await profiles.restore();
  };
  try {
    await openAgentRoute(page, agent);
    await expectComposerVisible(page);
    await agent.client.sendAgentMessage(agent.agentId, "Explain draft handling.");
    await agent.client.waitForFinish(agent.agentId, 60_000);
    await expect(page.getByRole("button", { name: `Quote: ${ITEM}` })).toHaveCount(1, {
      timeout: 30_000,
    });
    return {
      scenario: { page, input: composerLocator(page), gate, agent, route: page.url(), profileId },
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/** Text, an agent, two skills and two images, with the cursor between two sentences. */
async function buildDraft({ page, input }: Scenario): Promise<void> {
  const menu = page.getByTestId("composer-autocomplete-popover");
  const attachImage = async () => {
    await openAttachmentMenu(page);
    await page.getByTestId("message-input-attachment-menu-item-image").click();
    await input.focus();
    await input.press("Control+End");
  };
  await input.fill("@调查");
  await menu.getByText("调查员", { exact: true }).click();
  await page.keyboard.insertText(" 看图");
  await attachImage();
  await page.keyboard.insertText(" 然后 /rev");
  await menu.getByText("/review", { exact: true }).click();
  await page.keyboard.insertText("first ");
  await page.keyboard.type("$sum");
  await menu.getByText("$summarize", { exact: true }).click();
  await page.keyboard.insertText("second ");
  await attachImage();
  await page.keyboard.insertText(`${BEFORE}${AFTER}`);
  for (let index = 0; index < AFTER.length; index += 1) await input.press("ArrowLeft");
}

async function openQuote(page: Page): Promise<Locator> {
  const reply = page.getByTestId("passage-reply").first();
  await reply.getByText(ITEM, { exact: true }).hover();
  await page.getByRole("button", { name: `Quote: ${ITEM}` }).click();
  const editor = page.getByTestId("passage-comment-editor");
  await expect(editor).toHaveCount(1);
  return editor;
}

async function attachShot(page: Page, name: string): Promise<void> {
  const info = test.info();
  await info.attach(name, {
    body: await page.screenshot({ path: info.outputPath(`${name}.png`) }),
    contentType: "image/png",
  });
}

test("keeps a mixed draft with a passage comment through reopen, a failed send and a manual retry", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { scenario, cleanup } = await setUp(page);
  const { input, gate, agent, route, profileId } = scenario;
  try {
    await buildDraft(scenario);
    const base = await snapshot(scenario);
    expect(base.order).toEqual(expectedOrder(profileId));
    expect(base.previews).toBe(2);
    expect(base.text).toContain(`${BEFORE}${AFTER}`);

    // Cancel leaves the draft and its attachments exactly as they were.
    const editor = await openQuote(page);
    await editor.getByRole("textbox", { name: "Comment" }).fill("discard me");
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toHaveCount(0);
    expect(await snapshot(scenario)).toEqual(base);
    expect(gate.requestCount()).toBe(0);

    // Save inserts one quote and comment at the original cursor and nothing else changes.
    const saving = await openQuote(page);
    await saving.getByRole("textbox", { name: "Comment" }).fill(COMMENT);
    await saving.getByRole("button", { name: "Save to draft" }).click();
    await expect(saving).toHaveCount(0);
    await expect.poll(async () => (await snapshot(scenario)).text).toContain(SEGMENT);
    const saved = await snapshot(scenario);
    expect(saved.text.split("Comment on ")).toHaveLength(2);
    expect(saved.text.replace(`${BEFORE}\n${SEGMENT}\n${AFTER}`, `${BEFORE}${AFTER}`)).toBe(
      base.text,
    );
    expect({ ...saved, text: "" }).toEqual({ ...base, text: "" });
    expect(gate.requestCount()).toBe(0);
    await attachShot(page, "draft-with-comment");

    // Leaving the conversation and coming back, then a full reload on the same device.
    const originalTab = page
      .getByTestId(`workspace-tab-agent_${agent.agentId}`)
      .filter({ visible: true });
    await createAgentTabFromMenu(page);
    await expect(originalTab).toHaveAttribute("aria-selected", "false");
    await selectWorkspaceTab(originalTab);
    await expect.poll(() => snapshot(scenario)).toEqual(saved);
    await page.goto(route);
    await expectComposerVisible(page);
    await expect.poll(() => snapshot(scenario), { timeout: 30_000 }).toEqual(saved);
    await attachShot(page, "draft-after-reload");

    // Existing editing still works: typing then deleting leaves the draft as it was.
    await input.focus();
    await input.press("Control+End");
    await page.keyboard.insertText("!");
    await input.press("Backspace");
    expect(await snapshot(scenario)).toEqual(saved);

    // A definite failure: the receiver does not admit the message.
    await input.focus();
    await input.press("Enter");
    await expect.poll(gate.requestCount).toBe(1);
    const first = await gate.waitForRequest();
    expect(first.attachments).toEqual([]);
    expect(first.images).toEqual([
      { data: RED, mimeType: "image/png" },
      { data: BLUE, mimeType: "image/png" },
    ]);
    const wireText = String(first.text);
    expect(wireText.split("Comment on ")).toHaveLength(2);
    expect(wireText).toContain(`${BEFORE}\n${SEGMENT}\n${AFTER}`);
    const positions = ["调查员", "/review", "/summarize", BEFORE].map((part) =>
      wireText.indexOf(part),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    gate.reject(FAILURE);
    await expect(page.getByRole("alert").filter({ hasText: FAILURE })).toBeVisible();
    await expect.poll(() => snapshot(scenario)).toEqual(saved);
    await attachShot(page, "restored-after-failure");

    // Not admitted, not resent on its own, not shown as sent.
    await page.waitForTimeout(3_000);
    expect(gate.requestCount()).toBe(1);
    expect(await timelineUserTexts(scenario)).toEqual(["Explain draft handling."]);
    // The provider was never given the failed message.
    expect(recordedPrompts().map(promptText)).toEqual(["Explain draft handling."]);
    await expect(page.getByTestId("passage-message")).toHaveCount(0);
    await expect(page.getByTestId("user-message").filter({ hasText: COMMENT })).toHaveCount(0);
    expect(await snapshot(scenario)).toEqual(saved);

    // The user retries by hand and the receiver admits it.
    await input.focus();
    await input.press("Enter");
    await expect.poll(gate.requestCount).toBe(2);
    const second = await gate.waitForRequest(2);
    expect(second.text).toBe(first.text);
    expect(second.images).toEqual(first.images);
    expect(second.attachments).toEqual(first.attachments);
    gate.accept(1);

    // What the receiver actually recorded, not a model reply.
    await expect
      .poll(async () => (await timelineUserTexts(scenario)).filter((t) => t.includes(SEGMENT)), {
        timeout: 30_000,
      })
      .toEqual([wireText]);
    await page.waitForTimeout(2_000);
    expect(gate.requestCount()).toBe(2);
    expect(await timelineUserTexts(scenario)).toEqual(["Explain draft handling.", wireText]);

    // The provider boundary: exactly one admission of the message, the same text, and the two
    // distinguishable images in draft order with their exact bytes.
    await expect.poll(() => recordedPrompts().length).toBe(2);
    const prompts = recordedPrompts();
    expect(promptText(prompts[1])).toBe(wireText);
    expect(promptImages(prompts[1])).toEqual([sha(RED), sha(BLUE)]);
    expect(prompts[1].parts.filter((part) => part.type === "image")).toEqual([
      { type: "image", mimeType: "image/png", bytes: Buffer.from(RED, "base64").length, sha256: sha(RED) },
      { type: "image", mimeType: "image/png", bytes: Buffer.from(BLUE, "base64").length, sha256: sha(BLUE) },
    ]);
    expect(prompts[1].parts.map((part) => part.type).filter((t) => t !== "image")).toEqual(["text"]);

    // One history entry, shown by the host's own row: quote, comment, both images, references.
    // Reloaded: the Web harness keeps sent images and references only in the page, so after a reload
    // only the text row is asserted here; the daemon timeline carries text alone in v0.18.1. The
    // reloaded images and references are verified on the Mac bundle (issue-23-mac.md), and the
    // control test records what the host row shows after a reload without any comment.
    const expectRow = async (reloaded = false) => {
      const row = page.getByTestId("user-message").filter({ hasText: COMMENT });
      await expect(row).toHaveCount(1, { timeout: 30_000 });
      await expect(row).toContainText(ITEM);
      await expect(row).toContainText("Comment on item 2 of 3 in list 1 of the assistant's reply");
      await expect(row).not.toContainText("<passage-comment>");
      await expect(page.getByTestId("passage-message")).toHaveCount(0);
      if (!reloaded) {
        expect(await referenceOrder(row, true)).toEqual(expectedOrder(profileId));
        await expect(row.getByTestId("sent-inline-image")).toHaveCount(2);
      }
      return row;
    };
    await expectRow();
    await expect.poll(async () => (await snapshot(scenario)).previews).toBe(0);
    await attachShot(page, "sent-row");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expectRow(true);
    expect(await timelineUserTexts(scenario)).toEqual(["Explain draft handling.", wireText]);
    await attachShot(page, "sent-row-after-reload");
    expect(gate.requestCount()).toBe(2);
  } finally {
    await cleanup();
  }
});

// Control: the same draft without a comment, through the same failure-free send, is shown by the
// host's own message row with every reference in draft order and both images.
test("host row control: the same mixed draft without a comment keeps images and references", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { scenario, cleanup } = await setUp(page);
  const { gate, profileId, input } = scenario;
  try {
    await buildDraft(scenario);
    await input.focus();
    await input.press("Enter");
    const request = await gate.waitForRequest();
    expect(String(request.text)).not.toContain("Comment on ");
    gate.accept(0);
    const sent = page.getByTestId("user-message").filter({ hasText: BEFORE });
    await expect(sent).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId("passage-message")).toHaveCount(0);
    expect(await referenceOrder(sent, true)).toEqual(expectedOrder(profileId));
    await expect(sent.getByTestId("sent-inline-image")).toHaveCount(2);
    await attachShot(page, "host-row-control");
    // Record, without asserting, what the host row itself shows after a reload in this harness.
    await page.reload({ waitUntil: "domcontentloaded" });
    const reloadedRow = page.getByTestId("user-message").filter({ hasText: BEFORE });
    await expect(reloadedRow).toHaveCount(1, { timeout: 60_000 });
    test.info().annotations.push({
      type: "control-after-reload",
      description: JSON.stringify({
        references: await referenceOrder(reloadedRow, true),
        images: await reloadedRow.getByTestId("sent-inline-image").count(),
      }),
    });
    await attachShot(page, "host-row-control-after-reload");
    await expect.poll(() => recordedPrompts().length).toBe(2);
    expect(promptImages(recordedPrompts()[1])).toEqual([sha(RED), sha(BLUE)]);
  } finally {
    await cleanup();
  }
});
