// Composer Enhancement passage comments (#21, #22), run against the prepared host's Web e2e harness.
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

/**
 * Clicks a code block's own Copy button the way a pointer reaches it. The button takes clicks only
 * while the pointer is over its block, and Playwright checks what is under the button before it
 * moves the pointer: if the block has moved out from under the pointer by then, every retry is
 * blocked. So scroll first, point at a line of the code, and click once the button shows.
 */
async function copyCode(block: Locator, line: string): Promise<void> {
  const button = block.getByRole("button", { name: "Copy code" });
  await button.scrollIntoViewIfNeeded();
  await block.getByText(line).hover();
  await expect.poll(() => opacity(button)).toBe(1);
  await button.click();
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

// #22: several comments in one draft, on a paragraph, a list item and a code block.

const MULTI_CODE = [
  "function retry(send: () => boolean) {",
  "  const attempts = 3;",
  "",
  "  for (let i = 0; i < attempts; i++) {",
  "    if (send()) return true;",
  "  }",
  "  return false;",
  "}",
].join("\n");
const MULTI_CODE_FENCE = ["```ts", MULTI_CODE, "```"].join("\n");
// The paragraph and the last list item read the same.
const SAME = "Retry only after a failed request.";
const CLOSING = "That is all for now.";
const MULTI_REPLY = [
  SAME,
  "",
  "- Save the draft before sending",
  `- ${SECOND_ITEM}`,
  "- Clear the draft after a successful send",
  `- ${SAME}`,
  "",
  MULTI_CODE_FENCE,
  "",
  CLOSING,
].join("\n");

function group(quote: string, comment: string): string {
  return `\n<passage-comment>\n<quote>\n${quote}\n</quote>\n<comment>\n${comment}\n</comment>\n</passage-comment>\n`;
}

const ON_ITEM = "关闭应用后还在吗？";
const ON_CODE = "空行之后为什么从 0 开始？";
const ON_PARAGRAPH = "这里指的是开头这一句";
const ON_SAME_ITEM = "这里指的是列表最后一项";
const DROPPED = "这一组稍后删掉";
const MORE = "补充一句。";

test("comments on a list item, a code block and two identical passages travel in one message", async ({
  page,
  context,
}, info) => {
  test.setTimeout(240_000);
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
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

  const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
  const previous = await client.getDaemonConfig();
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "passage-comments-multi-",
    title: "Passage comments (several)",
    model: "ten-second-stream",
    featureValues: {
      mockStreamingAssistantResponse: MULTI_REPLY,
      mockStreamingAssistantIntervalMs: 10,
    },
  });
  // What the agent received: the mock provider records each prompt as the turn's user message.
  const received = async () => {
    const timeline = await agent.client.fetchAgentTimeline(agent.agentId, {
      direction: "tail",
      limit: 200,
    });
    return timeline.entries
      .map(({ item }) => item)
      .filter((item) => item.type === "user_message")
      .map((item) => (item as { text: string }).text);
  };
  try {
    await client.patchDaemonConfig({ pluginsEnabled: true });
    await client.installDirectoryPlugin(pluginPath);
    await openAgentRoute(page, agent);
    const input = page.getByRole("textbox", { name: "Message agent..." }).first();
    await expect(input).toBeVisible();

    await agent.client.sendAgentMessage(agent.agentId, "Explain draft handling.");
    await expect(page.getByTestId("passage-reply")).toHaveCount(1, { timeout: 30_000 });
    await agent.client.waitForFinish(agent.agentId, 60_000);
    const reply = page.getByTestId("passage-reply").first();
    await expect(reply.getByText(CLOSING)).toHaveCount(1);
    // A message without comments keeps the host's own rendering.
    await expect(page.getByText("Explain draft handling.")).toBeVisible();
    await expect(page.getByTestId("passage-message")).toHaveCount(0);

    const editor = page.getByTestId("passage-comment-editor");
    const preview = editor.getByTestId("passage-comment-preview");
    const items = reply.getByRole("listitem");
    const top = async (locator: Locator) => (await locator.boundingBox())!.y;
    const quoteButton = (passage: string, nth = 0) =>
      reply.getByRole("button", { name: `Quote: ${passage}` }).nth(nth);
    const comment = async (button: Locator, text: string) => {
      await button.hover();
      await button.click();
      await expect(editor).toHaveCount(1);
      await editor.getByRole("textbox", { name: "Comment" }).fill(text);
      await editor.getByRole("button", { name: "Save to draft" }).click();
      await expect(editor).toHaveCount(0);
    };

    // A draft with the cursor between its two sentences.
    await input.click();
    await page.keyboard.type(`${BEFORE}${AFTER}`);
    for (let index = 0; index < AFTER.length; index += 1) await page.keyboard.press("ArrowLeft");
    await expect.poll(() => draftText(input)).toBe(`${BEFORE}${AFTER}`);

    // Each preview holds only the passage that was clicked.
    await quoteButton(SECOND_ITEM).hover();
    await quoteButton(SECOND_ITEM).click();
    await expect(preview).toHaveText(SECOND_ITEM);
    await editor.getByRole("button", { name: "Cancel" }).click();
    await comment(quoteButton(SECOND_ITEM), ON_ITEM);

    const codeButton = quoteButton("function retry(send: () => boolean) {");
    await codeButton.hover();
    await codeButton.click();
    await expect(preview).not.toContainText(SECOND_ITEM);
    await expect(preview).not.toContainText(CLOSING);
    await copyCode(preview, "const attempts = 3;");
    await expect.poll(clipboard).toBe(MULTI_CODE);
    await shot("code-comment-editor");
    await editor.getByRole("button", { name: "Cancel" }).click();
    await comment(codeButton, ON_CODE);

    // Two passages with the same words: each Quote opens beside the passage it belongs to.
    await expect(reply.getByRole("button", { name: `Quote: ${SAME}` })).toHaveCount(2);
    await quoteButton(SAME, 0).hover();
    await quoteButton(SAME, 0).click();
    expect(await top(editor)).toBeLessThan(await top(items.first()));
    await editor.getByRole("button", { name: "Cancel" }).click();
    await quoteButton(SAME, 1).hover();
    await quoteButton(SAME, 1).click();
    expect(await top(editor)).toBeGreaterThan(await top(items.nth(3)));
    expect(await top(editor)).toBeLessThan(await top(reply.getByText("const attempts = 3;")));
    await editor.getByRole("button", { name: "Cancel" }).click();
    await comment(quoteButton(SAME, 0), ON_PARAGRAPH);
    await comment(quoteButton(SAME, 1), ON_SAME_ITEM);
    await comment(quoteButton(CLOSING), DROPPED);

    const saved =
      BEFORE +
      group(SECOND_ITEM, ON_ITEM) +
      group(MULTI_CODE_FENCE, ON_CODE) +
      group(SAME, ON_PARAGRAPH) +
      group(SAME, ON_SAME_ITEM) +
      group(CLOSING, DROPPED) +
      AFTER;
    await expect.poll(() => draftText(input)).toBe(saved);
    expect(sends).toEqual([]);
    await shot("draft-with-five-comments");

    // Keep editing the draft, then delete one whole comment group: the eight lines above the
    // cursor's line, from its opening line to its closing line.
    await page.keyboard.press("End");
    await page.keyboard.type(MORE);
    await page.keyboard.press("Home");
    for (let line = 0; line < 8; line += 1) await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("Backspace");
    const message =
      BEFORE +
      group(SECOND_ITEM, ON_ITEM) +
      group(MULTI_CODE_FENCE, ON_CODE) +
      group(SAME, ON_PARAGRAPH) +
      group(SAME, ON_SAME_ITEM) +
      `\n${AFTER}${MORE}`;
    await expect.poll(() => draftText(input)).toBe(message);
    await shot("draft-after-edit-and-delete");

    await input.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => sends.length).toBe(1);
    expect(sends[0]).toBe(message);
    await expect.poll(received, { timeout: 30_000 }).toEqual(["Explain draft handling.", message]);
    // The reply to this message streams in below the cards; let it finish so the cards hold still.
    await agent.client.waitForFinish(agent.agentId, 60_000);
    for (const left of [
      "Save the draft before sending",
      "Clear the draft after a successful send",
    ]) {
      expect(message).not.toContain(left);
    }
    expect(message).not.toContain(DROPPED);

    // One sent message: its text, and one card per kept group in draft order, each opening alone.
    const sent = page.getByTestId("passage-message");
    await expect(sent).toHaveCount(1, { timeout: 30_000 });
    const cardsOf = (scope: Locator) => scope.getByTestId("passage-comment-card");
    const expectCards = async (scope: Locator) => {
      await expect(cardsOf(scope)).toHaveCount(4);
      for (const [index, text] of [ON_ITEM, ON_CODE, ON_PARAGRAPH, ON_SAME_ITEM].entries()) {
        await expect(cardsOf(scope).nth(index)).toContainText(text);
      }
      await expect(scope).toContainText(BEFORE);
      await expect(scope).toContainText(`${AFTER}${MORE}`);
      await expect(scope).not.toContainText(DROPPED);
      await expect(scope).not.toContainText("<passage-comment>");
      await expect(scope.getByTestId("passage-comment-quote")).toHaveCount(0);
    };
    const open = async (scope: Locator, index: number) => {
      await cardsOf(scope).nth(index).getByRole("button", { name: "View quoted passage" }).click();
      return cardsOf(scope).nth(index).getByTestId("passage-comment-quote");
    };
    await expectCards(sent);

    const codeQuote = await open(sent, 1);
    await expect(sent.getByTestId("passage-comment-quote")).toHaveCount(1);
    await copyCode(codeQuote, "const attempts = 3;");
    await expect.poll(clipboard).toBe(MULTI_CODE);
    await expect(await open(sent, 3)).toHaveText(SAME);
    await expect(sent.getByTestId("passage-comment-quote")).toHaveCount(2);
    await expect(cardsOf(sent).nth(2).getByTestId("passage-comment-quote")).toHaveCount(0);
    await expect(await open(sent, 0)).toHaveText(SECOND_ITEM);
    await shot("sent-cards-expanded");

    await page.reload({ waitUntil: "domcontentloaded" });
    const reloaded = page.getByTestId("passage-message");
    await expect(reloaded).toHaveCount(1, { timeout: 60_000 });
    await expectCards(reloaded);
    await expect(await open(reloaded, 2)).toHaveText(SAME);
    await expect(reloaded.getByTestId("passage-comment-quote")).toHaveCount(1);
    await expect(cardsOf(reloaded).nth(2)).toContainText(ON_PARAGRAPH);
    await shot("sent-cards-after-reload");

    // Hand-written look-alikes and a broken group stay text; the real group beside them is a card.
    await agent.client.waitForFinish(agent.agentId, 60_000);
    await expect(page.getByTestId("passage-reply")).toHaveCount(2, { timeout: 30_000 });
    const handwritten = [
      "引文：发送失败时保留草稿",
      "批注：这是手写的，不是卡片",
      "<passage-comment>",
      "<quote>",
      "半截引文",
      "</quote>",
      "这一组没有批注，也没有结尾",
      "收尾正文。",
    ];
    const input2 = page.getByRole("textbox", { name: "Message agent..." }).first();
    await input2.click();
    for (const [index, line] of handwritten.entries()) {
      if (index > 0) await page.keyboard.press("Shift+Enter");
      await page.keyboard.type(line);
    }
    const firstReply = page.getByTestId("passage-reply").first();
    const itemButton = firstReply.getByRole("button", { name: `Quote: ${SECOND_ITEM}` });
    await itemButton.hover();
    await itemButton.click();
    await editor.getByRole("textbox", { name: "Comment" }).fill("手写之后的真批注");
    await editor.getByRole("button", { name: "Save to draft" }).click();
    const mixed = handwritten.join("\n") + group(SECOND_ITEM, "手写之后的真批注");
    await expect.poll(() => draftText(input2)).toBe(mixed);
    await input2.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => sends.length).toBe(2);
    // The host drops the draft's trailing newline when it sends.
    const mixedSent = mixed.trimEnd();
    expect(sends[1]).toBe(mixedSent);
    await expect
      .poll(received, { timeout: 30_000 })
      .toEqual(["Explain draft handling.", message, mixedSent]);
    const last = page.getByTestId("passage-message").nth(1);
    await expect(page.getByTestId("passage-message")).toHaveCount(2, { timeout: 30_000 });
    await expect(cardsOf(last)).toHaveCount(1);
    await expect(cardsOf(last)).toContainText("手写之后的真批注");
    for (const line of handwritten) {
      await expect(last).toContainText(line);
    }
    await expect(await open(last, 0)).toHaveText(SECOND_ITEM);
    await shot("handwritten-and-broken-stay-text");
  } finally {
    await client.removePlugin(PLUGIN_ID).catch(() => undefined);
    await client
      .patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled ?? false })
      .catch(() => undefined);
    await client.close().catch(() => undefined);
    await agent.cleanup();
  }
});
