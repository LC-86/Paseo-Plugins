// Composer Enhancement passage comments (#23): a mixed text/image/skill/agent draft that gets a
// passage comment, survives reopening, a definite failed send, and a manual retry.
// prepare-host.sh copies this file into packages/app/e2e/browser/.
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { seedAgentProfiles } from "../support/helpers/agent-profiles";
import { gateNextAgentMessage } from "../support/helpers/agent-message-gate";
import { composerLocator, expectComposerVisible, openAttachmentMenu } from "../support/helpers/composer";
import { installLocalDesktopHost } from "../support/helpers/local-desktop-host";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { connectNewWorkspaceDaemonClient } from "../support/helpers/new-workspace";
import { createAgentTabFromMenu, selectWorkspaceTab } from "../support/helpers/workspace-tabs";

const PLUGIN_ID = "composer-enhancement";
const IMAGE_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1r0AAAAASUVORK5CYII=";
const ITEM = "发送失败时保留草稿";
const REPLY = [
  "Draft handling works like this:",
  "",
  "- Save the draft before sending",
  `- ${ITEM}`,
  "- Clear the draft after a successful send",
].join("\n");
const COMMENT = "关闭应用后还在吗？";
const BEFORE = "前文。";
const AFTER = "后文。";
const SEGMENT = `<passage-comment>\n<quote>\n${ITEM}\n</quote>\n<comment>\n${COMMENT}\n</comment>\n</passage-comment>`;
const FAILURE = "Rejected by the isolated receiver";

interface Scenario {
  page: Page;
  input: Locator;
  gate: Awaited<ReturnType<typeof gateNextAgentMessage>>;
  agent: Awaited<ReturnType<typeof seedMockAgentWorkspace>>;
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
          ? `skill:${node.textContent}`
          : `image:${(node.textContent ?? "").split(" · ")[0]}`),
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

async function setUp(page: Page): Promise<{ scenario: Scenario; cleanup: () => Promise<void> }> {
  await page.setViewportSize({ width: 1100, height: 900 });
  const pluginPath = path.resolve(__dirname, "../../../../composer-enhancement-plugin");
  await installLocalDesktopHost(page, pluginPath, "darwin");
  // Native attachment storage is the test boundary. It lives in localStorage so a reload keeps it.
  await page.addInitScript((fixture) => {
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
        const base64 = command === "copy_attachment_file" ? fixture : String(args.base64);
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
  }, IMAGE_BASE64);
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
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "passage-draft-retry-",
    title: "Passage draft retry",
    model: "ten-second-stream",
    featureValues: { mockStreamingAssistantResponse: REPLY, mockStreamingAssistantIntervalMs: 50 },
  });
  const cleanup = async () => {
    await client.removePlugin(PLUGIN_ID).catch(() => undefined);
    await client
      .patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled ?? false })
      .catch(() => undefined);
    await client.close().catch(() => undefined);
    await agent.cleanup();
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
    expect(saved.text.split("<passage-comment>")).toHaveLength(2);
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
      { data: IMAGE_BASE64, mimeType: "image/png" },
      { data: IMAGE_BASE64, mimeType: "image/png" },
    ]);
    const wireText = String(first.text);
    expect(wireText.split("<passage-comment>")).toHaveLength(2);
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

    // One message with one card.
    const sent = page.getByTestId("passage-message");
    await expect(sent).toHaveCount(1, { timeout: 30_000 });
    await expect(sent.getByTestId("passage-comment-card")).toHaveCount(1);
    await expect(sent).toContainText(COMMENT);
    await expect(sent).not.toContainText("<passage-comment>");
    await sent.getByRole("button", { name: "View quoted passage" }).click();
    await expect(sent.getByTestId("passage-comment-quote")).toHaveText(ITEM);
    await expect.poll(async () => (await snapshot(scenario)).previews).toBe(0);
    await attachShot(page, "sent-card");

    await page.reload({ waitUntil: "domcontentloaded" });
    const reloaded = page.getByTestId("passage-message");
    await expect(reloaded).toHaveCount(1, { timeout: 60_000 });
    await expect(reloaded.getByTestId("passage-comment-card")).toHaveCount(1);
    await reloaded.getByRole("button", { name: "View quoted passage" }).click();
    await expect(reloaded.getByTestId("passage-comment-quote")).toHaveText(ITEM);
    await attachShot(page, "sent-card-after-reload");
    expect(gate.requestCount()).toBe(2);
  } finally {
    await cleanup();
  }
});

// The same message must still show the original images and the agent and skill references.
// The user_message transformer replaces the whole row with a plugin item, and the published
// transformer contract exposes only the text, so this is a known gap, not a pass.
test.fail("shows the original images and inline references next to the card", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { scenario, cleanup } = await setUp(page);
  const { gate, profileId } = scenario;
  try {
    await buildDraft(scenario);
    const editor = await openQuote(page);
    await editor.getByRole("textbox", { name: "Comment" }).fill(COMMENT);
    await editor.getByRole("button", { name: "Save to draft" }).click();
    await scenario.input.focus();
    await scenario.input.press("Enter");
    await gate.waitForRequest();
    gate.accept(0);
    const sent = page.getByTestId("passage-message");
    await expect(sent).toHaveCount(1, { timeout: 30_000 });
    await expect(sent.getByTestId("passage-comment-card")).toHaveCount(1);
    await attachShot(page, "sent-message-fidelity");
    expect(await referenceOrder(sent, true)).toEqual(expectedOrder(profileId));
    await expect(sent.getByTestId("sent-inline-image")).toHaveCount(2);
  } finally {
    await cleanup();
  }
});
