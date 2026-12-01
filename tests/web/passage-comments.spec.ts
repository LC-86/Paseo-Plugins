// Composer Enhancement passage comments (#21), run against the prepared host's Web e2e harness.
// prepare-host.sh copies this file into packages/app/e2e/browser/.
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { installLocalDesktopHost } from "../support/helpers/local-desktop-host";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { connectNewWorkspaceDaemonClient } from "../support/helpers/new-workspace";

const PLUGIN_ID = "composer-enhancement";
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
const SECOND_ITEM = "发送失败时保留草稿";
const COMMENT = "关闭应用后还在吗？";
const BEFORE = "前文。";
const AFTER = "后文。";
const SAVED = `${BEFORE}\n<passage-comment>\n<quote>\n${SECOND_ITEM}\n</quote>\n<comment>\n${COMMENT}\n</comment>\n</passage-comment>\n${AFTER}`;

function trackSends(page: Page): string[] {
  const sent: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      try {
        const frame = JSON.parse(payload);
        const message = frame?.type === "session" ? frame.message : null;
        if (message?.type === "send_agent_message_request") sent.push(String(message.text));
      } catch {
        // Not JSON.
      }
    });
  });
  return sent;
}

async function draftText(input: Locator): Promise<string> {
  return input.evaluate((element) =>
    element instanceof HTMLTextAreaElement
      ? element.value
      : Array.from(element.querySelectorAll(".cm-line"))
          .map((line) => line.textContent ?? "")
          .join("\n") ||
        (element.textContent ?? ""),
  );
}

async function opacity(locator: Locator): Promise<number> {
  return Number(await locator.evaluate((element) => getComputedStyle(element).opacity));
}

test("quotes the second list item of a streaming reply into one sent message", async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1100, height: 900 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const pluginPath = path.resolve(__dirname, "../../../../composer-enhancement-plugin");
  await installLocalDesktopHost(page, pluginPath, "darwin");
  const sends = trackSends(page);
  const shot = async (name: string) =>
    info.attach(name, {
      body: await page.screenshot({ path: info.outputPath(`${name}.png`) }),
      contentType: "image/png",
    });

  const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
  const previous = await client.getDaemonConfig();
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "passage-comments-",
    title: "Passage comments",
    model: "ten-second-stream",
    featureValues: {
      mockStreamingAssistantResponse: REPLY,
      mockStreamingAssistantIntervalMs: 200,
    },
  });
  try {
    await client.patchDaemonConfig({ pluginsEnabled: true });
    await client.installDirectoryPlugin(pluginPath);
    await openAgentRoute(page, agent);
    const input = page.getByRole("textbox", { name: "Message agent..." }).first();
    await expect(input).toBeVisible();

    await agent.client.sendAgentMessage(agent.agentId, "Explain draft handling.");
    const reply = page.getByTestId("passage-reply").first();
    const second = page.getByRole("button", { name: `Quote: ${SECOND_ITEM}` });
    const first = page.getByRole("button", { name: "Quote: Save the draft before sending" });
    await expect(second).toHaveCount(1, { timeout: 30_000 });

    // The reply is still growing: its last paragraph has not arrived in full.
    await expect(reply.getByText(TAIL)).toHaveCount(0);
    await expect(page.getByTestId("assistant-message")).toHaveCount(0);
    await expect(reply.getByText(SECOND_ITEM, { exact: true })).toHaveCount(1);
    await expect(reply.getByRole("listitem")).toHaveCount(3);
    expect(await opacity(second)).toBe(0);
    await reply.getByText(SECOND_ITEM, { exact: true }).hover();
    await expect.poll(() => opacity(second)).toBe(1);
    expect(await opacity(first)).toBe(0);
    await shot("streaming-hover-second-item");

    // Keyboard: Tab moves from the first item's Quote to the second item's Quote.
    await first.focus();
    await page.keyboard.press("Tab");
    await expect(second).toBeFocused();
    await expect.poll(() => opacity(second)).toBe(1);

    // The code block's own Copy still copies the code while the reply grows: the fence is closed
    // once the last paragraph starts arriving.
    await expect(reply.getByText("These steps keep")).toHaveCount(1, { timeout: 30_000 });
    const code = reply.getByText("return send();").first();
    await code.hover();
    await reply.getByRole("button", { name: "Copy code" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(CODE);

    await agent.client.waitForFinish(agent.agentId, 60_000);
    await expect(reply.getByText(TAIL)).toHaveCount(1);
    await expect(reply.getByText(SECOND_ITEM, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: `Quote: ${SECOND_ITEM}` })).toHaveCount(1);
    await expect(page.getByTestId("passage-reply")).toHaveCount(1);
    await shot("complete-reply");

    // The turn's Copy still copies the reply as the agent wrote it, once.
    await page.getByTestId("turn-footer").last().getByRole("button", { name: "Copy turn" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(REPLY);

    // A draft with the cursor between its two sentences.
    await input.click();
    await page.keyboard.type(`${BEFORE}${AFTER}`);
    for (let index = 0; index < AFTER.length; index += 1) await page.keyboard.press("ArrowLeft");
    await expect.poll(() => draftText(input)).toBe(`${BEFORE}${AFTER}`);

    // Cancel leaves the draft alone.
    await reply.getByText(SECOND_ITEM, { exact: true }).hover();
    await second.click();
    const editor = page.getByTestId("passage-comment-editor");
    await expect(editor).toHaveCount(1);
    const preview = editor.getByTestId("passage-comment-preview");
    await expect(preview).toContainText(SECOND_ITEM);
    await expect(preview).not.toContainText("Save the draft before sending");
    await expect(preview).not.toContainText("Clear the draft");
    await editor.getByRole("textbox", { name: "Comment" }).fill("discard me");
    await shot("comment-editor");
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(() => draftText(input)).toBe(`${BEFORE}${AFTER}`);

    // Save inserts the quote and the comment at the cursor, and sends nothing.
    await reply.getByText(SECOND_ITEM, { exact: true }).hover();
    await second.click();
    await editor.getByRole("textbox", { name: "Comment" }).fill(COMMENT);
    await editor.getByRole("button", { name: "Save to draft" }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(() => draftText(input)).toBe(SAVED);
    await shot("draft-with-comment");
    expect(sends).toEqual([]);

    // The user sends with the composer's own key.
    await input.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0]).toBe(SAVED);

    // What the agent received: the mock provider records the prompt it was given as the turn's
    // user message.
    await expect
      .poll(
        async () => {
          const timeline = await agent.client.fetchAgentTimeline(agent.agentId, {
            direction: "tail",
            limit: 100,
          });
          return timeline.entries
            .map(({ item }) => item)
            .filter(
              (item) => item.type === "user_message" && item.text.includes("<passage-comment>"),
            )
            .map((item) => (item as { text: string }).text);
        },
        { timeout: 30_000 },
      )
      .toEqual([SAVED]);
    expect(SAVED).not.toContain("Save the draft before sending");
    expect(SAVED).not.toContain("Clear the draft after a successful send");

    // One sent message, shown with a compact card that opens its own quote.
    const sent = page.getByTestId("passage-message");
    await expect(sent).toHaveCount(1, { timeout: 30_000 });
    await expect(sent).toContainText(BEFORE);
    await expect(sent).toContainText(AFTER);
    await expect(sent.getByTestId("passage-comment-card")).toHaveCount(1);
    await expect(sent).toContainText(COMMENT);
    await expect(sent.getByTestId("passage-comment-quote")).toHaveCount(0);
    await expect(sent).not.toContainText("<passage-comment>");
    await sent.getByRole("button", { name: "View quoted passage" }).click();
    await expect(sent.getByTestId("passage-comment-quote")).toHaveText(SECOND_ITEM);
    await shot("sent-card-expanded");

    await page.reload({ waitUntil: "domcontentloaded" });
    const reloaded = page.getByTestId("passage-message");
    await expect(reloaded).toHaveCount(1, { timeout: 60_000 });
    await reloaded.getByRole("button", { name: "View quoted passage" }).click();
    await expect(reloaded.getByTestId("passage-comment-quote")).toHaveText(SECOND_ITEM);
    await shot("sent-card-after-reload");
    expect(sends).toEqual([SAVED]);
  } finally {
    await client.removePlugin(PLUGIN_ID).catch(() => undefined);
    await client
      .patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled ?? false })
      .catch(() => undefined);
    await client.close().catch(() => undefined);
    await agent.cleanup();
  }
});
