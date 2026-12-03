import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPassageComment,
  type PassageBlock,
  segmentPassages,
} from "../plugins/composer-enhancement/shared/passage-comments.ts";

const REPLY = [
  "草稿的处理方式如下：",
  "",
  "- 发送前自动保存草稿",
  "- 发送失败时保留草稿",
  "- 发送成功后清空草稿",
  "",
  "```ts",
  "function retry() {",
  "  return send();",
  "}",
  "```",
].join("\n");

function quotable(text: string, phase: "streaming" | "complete" = "complete") {
  return segmentPassages(text, phase).filter((block) => block.quote !== null);
}

test("each list item is its own passage, so the second item quotes only itself", () => {
  const blocks = quotable(REPLY);
  assert.deepEqual(
    blocks.map((block) => [block.kind, block.quote]),
    [
      ["paragraph", "草稿的处理方式如下："],
      ["listItem", "发送前自动保存草稿"],
      ["listItem", "发送失败时保留草稿"],
      ["listItem", "发送成功后清空草稿"],
      ["code", "```ts\nfunction retry() {\n  return send();\n}\n```"],
    ],
  );
});

test("rendering every block's source reproduces the whole reply", () => {
  const blocks = segmentPassages(REPLY, "complete");
  assert.deepEqual(
    blocks.map((block) => block.source),
    [
      "草稿的处理方式如下：",
      "- 发送前自动保存草稿",
      "- 发送失败时保留草稿",
      "- 发送成功后清空草稿",
      "```ts\nfunction retry() {\n  return send();\n}\n```",
    ],
  );
  assert.deepEqual(
    blocks.map((block) => block.listContinues),
    [false, false, true, true, false],
  );
});

test("an ordered item keeps its number and multi-line content", () => {
  const blocks = segmentPassages("1. 第一项\n2. 第二项\n   接着第二项\n3. 第三项", "complete");
  assert.deepEqual(
    blocks.map((block) => [block.source, block.quote]),
    [
      ["1. 第一项", "第一项"],
      ["2. 第二项\n   接着第二项", "第二项\n接着第二项"],
      ["3. 第三项", "第三项"],
    ],
  );
});

test("a code fence containing blank lines and list markers stays one block", () => {
  const text = "```py\ndef a():\n\n    - not a list\n```\n\nafter";
  const blocks = segmentPassages(text, "complete");
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ["code", "paragraph"],
  );
  assert.equal(blocks[0].quote, "```py\ndef a():\n\n    - not a list\n```");
});

test("while streaming, only blocks that something else follows can be quoted", () => {
  const partial = "开头\n\n- 第一项\n- 第二项\n- 第三";
  const blocks = segmentPassages(partial, "streaming");
  assert.deepEqual(
    blocks.map((block) => block.quote),
    ["开头", "第一项", "第二项", null],
  );
  assert.equal(segmentPassages(partial, "complete").at(-1)?.quote, "第三");
});

test("headings and rules render but are not quotable", () => {
  const blocks = segmentPassages("# 标题\n\n---\n\n正文", "complete");
  assert.deepEqual(
    blocks.map((block) => [block.kind, block.quote]),
    [
      ["other", null],
      ["other", null],
      ["paragraph", "正文"],
    ],
  );
});

const LOC = { heading: null, ordinal: 1, list: { index: 1, item: 2, items: 3 } };

test("a saved comment is readable text with a concrete position, the quote snapshot and the comment", () => {
  const block = formatPassageComment({
    kind: "listItem",
    location: { heading: "Retry rules", ordinal: 2, list: { index: 1, item: 2, items: 3 } },
    quote: "发送失败时保留草稿",
    comment: " 关闭应用后还在吗？ ",
  });
  assert.equal(
    block,
    "\nComment on item 2 of 3 in list 1, under \"Retry rules\" of the assistant's reply. Quoted text:\n> 发送失败时保留草稿\n\nMy comment: 关闭应用后还在吗？\n",
  );
});

test("code keeps newlines, indentation and blank lines inside the block quote", () => {
  const quote = "```ts\nfunction retry() {\n\n  return send();\n}\n```";
  const block = formatPassageComment({
    kind: "code",
    location: { heading: null, ordinal: 1, list: null },
    quote,
    comment: "为什么重试？",
  });
  assert.match(block, /^\nComment on code block 1 of the assistant's reply\. Quoted text:\n> ```ts\n> function retry\(\) \{\n>\n>   return send\(\);\n> \}\n> ```\n\nMy comment: 为什么重试？\n$/);
});

test("no markup tags are sent, so the host keeps rendering the message row", () => {
  assert.doesNotMatch(
    formatPassageComment({ kind: "paragraph", location: LOC, quote: "A", comment: "一" }),
    /<\/?(passage-comment|quote|comment)>/,
  );
});

function saved(block: PassageBlock): string {
  return formatPassageComment({ kind: block.kind, location: block.location, quote: block.quote!, comment: "c" });
}

const TWO_LISTS = [
  "## Retry rules",
  "",
  "- Save first",
  "- Keep the draft",
  "- Send once",
  "",
  "## Cleanup rules",
  "",
  "- Save first",
  "- Keep the draft",
  "- Send once",
].join("\n");

test("the same item text under two headings is told apart by heading, list and item position", () => {
  const same = quotable(TWO_LISTS).filter((block) => block.quote === "Keep the draft");
  assert.equal(same.length, 2);
  const [first, second] = same.map(saved);
  assert.notEqual(first, second);
  assert.match(first, /item 2 of 3 in list 1, under "Retry rules"/);
  assert.match(second, /item 2 of 3 in list 2, under "Cleanup rules"/);
});

test("without headings, identical items in two lists still differ by list number", () => {
  const text = "- same\n- other\n\nBetween the lists.\n\n- same\n- other";
  const [first, second] = quotable(text).filter((block) => block.quote === "same").map(saved);
  assert.notEqual(first, second);
  assert.match(first, /item 1 of 2 in list 1 of the/);
  assert.match(second, /item 1 of 2 in list 2 of the/);
});

test("the same item text twice in one list differs by item position, not by content or order added", () => {
  const [a, b] = quotable("- x\n- x\n- y").filter((block) => block.quote === "x").map(saved);
  assert.match(a, /item 1 of 3 in list 1/);
  assert.match(b, /item 2 of 3 in list 1/);
});

test("two identical paragraphs and code blocks are told apart by ordinal and heading", () => {
  const text = "# A\n\nsame\n\n# B\n\nsame\n\n```\nx\n```\n\n```\nx\n```";
  const blocks = quotable(text);
  const paragraphs = blocks.filter((block) => block.kind === "paragraph").map(saved);
  assert.match(paragraphs[0], /paragraph 1, under "A"/);
  assert.match(paragraphs[1], /paragraph 2, under "B"/);
  const code = blocks.filter((block) => block.kind === "code").map(saved);
  assert.match(code[0], /code block 1, under "B"/);
  assert.match(code[1], /code block 2, under "B"/);
});

test("the quoted text itself is never altered by the position clue", () => {
  const block = quotable(TWO_LISTS)[1];
  assert.ok(saved(block).includes("\n> Keep the draft\n"));
});

// #22: several comments in one message.

const MIXED = [
  "先说结论：重试只在请求失败时发生。",
  "",
  "- 发送前自动保存草稿",
  "- 发送失败时保留草稿",
  "- 发送成功后清空草稿",
  "",
  "```ts",
  "function retry() {",
  "  const attempts = 3;",
  "",
  "  for (let i = 0; i < attempts; i++) {",
  "    if (send()) return true;",
  "  }",
  "  return false;",
  "}",
  "```",
].join("\n");

const MIXED_CODE = [
  "```ts",
  "function retry() {",
  "  const attempts = 3;",
  "",
  "  for (let i = 0; i < attempts; i++) {",
  "    if (send()) return true;",
  "  }",
  "  return false;",
  "}",
  "```",
].join("\n");

test("a paragraph, the second list item and a multi-line code block each quote only themselves", () => {
  const quotes = quotable(MIXED).map((block) => [block.kind, block.quote]);
  assert.deepEqual(quotes, [
    ["paragraph", "先说结论：重试只在请求失败时发生。"],
    ["listItem", "发送前自动保存草稿"],
    ["listItem", "发送失败时保留草稿"],
    ["listItem", "发送成功后清空草稿"],
    ["code", MIXED_CODE],
  ]);
});

test("two passages with the same words are two quotable blocks in reply order", () => {
  const blocks = quotable("重试只在请求失败时发生。\n\n- 先保存\n- 重试只在请求失败时发生。");
  assert.deepEqual(
    blocks.map((block) => [block.kind, block.quote]),
    [
      ["paragraph", "重试只在请求失败时发生。"],
      ["listItem", "先保存"],
      ["listItem", "重试只在请求失败时发生。"],
    ],
  );
});


test("two comments saved in one draft stay in order, each paired with its own quote", () => {
  const message =
    "请看两处：" +
    formatPassageComment({ kind: "listItem", location: LOC, quote: "发送失败时保留草稿", comment: "关闭应用后还在吗？" }) +
    "另外，" +
    formatPassageComment({ kind: "code", location: { heading: null, ordinal: 1, list: null }, quote: MIXED_CODE, comment: "空行之后为什么从 0 开始？" }) +
    "谢谢。";
  const first = message.indexOf("> 发送失败时保留草稿");
  const firstComment = message.indexOf("My comment: 关闭应用后还在吗？");
  const second = message.indexOf("> ```ts");
  const secondComment = message.indexOf("My comment: 空行之后为什么从 0 开始？");
  assert.ok(0 < first && first < firstComment && firstComment < second && second < secondComment);
});

test("a setext heading names the section, and a changed list marker starts a new list", () => {
  const text = "Old\n===\n\n- a\n- b\n\n1. one\n2. two\n\nNew title\n---------\n\n* a\n* b";
  const blocks = quotable(text);
  const [a, b, one, two, starA] = blocks.map(saved);
  assert.match(a, /item 1 of 2 in list 1, under "Old"/);
  assert.match(b, /item 2 of 2 in list 1, under "Old"/);
  assert.match(one, /item 1 of 2 in list 2, under "Old"/);
  assert.match(two, /item 2 of 2 in list 2, under "Old"/);
  assert.match(starA, /item 1 of 2 in list 3, under "New title"/);
});
