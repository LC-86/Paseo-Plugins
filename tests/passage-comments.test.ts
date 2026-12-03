import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPassageComment,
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

test("a saved comment is readable text with a source cue, the quote snapshot and the comment", () => {
  const block = formatPassageComment({
    kind: "listItem",
    quote: "发送失败时保留草稿",
    comment: " 关闭应用后还在吗？ ",
  });
  assert.equal(
    block,
    "\nComment on a list item of the assistant's reply. Quoted text:\n> 发送失败时保留草稿\n\nMy comment: 关闭应用后还在吗？\n",
  );
});

test("code keeps newlines, indentation and blank lines inside the block quote", () => {
  const quote = "```ts\nfunction retry() {\n\n  return send();\n}\n```";
  const block = formatPassageComment({ kind: "code", quote, comment: "为什么重试？" });
  assert.match(block, /of the assistant's reply\. Quoted text:\n> ```ts\n> function retry\(\) \{\n>\n>   return send\(\);\n> \}\n> ```\n\nMy comment: 为什么重试？\n$/);
  assert.match(block, /code block/);
});

test("no markup tags are sent, so the host keeps rendering the message row", () => {
  assert.doesNotMatch(
    formatPassageComment({ kind: "paragraph", quote: "A", comment: "一" }),
    /<\/?(passage-comment|quote|comment)>/,
  );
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
    formatPassageComment({ kind: "listItem", quote: "发送失败时保留草稿", comment: "关闭应用后还在吗？" }) +
    "另外，" +
    formatPassageComment({ kind: "code", quote: MIXED_CODE, comment: "空行之后为什么从 0 开始？" }) +
    "谢谢。";
  const first = message.indexOf("> 发送失败时保留草稿");
  const firstComment = message.indexOf("My comment: 关闭应用后还在吗？");
  const second = message.indexOf("> ```ts");
  const secondComment = message.indexOf("My comment: 空行之后为什么从 0 开始？");
  assert.ok(0 < first && first < firstComment && firstComment < second && second < secondComment);
});
