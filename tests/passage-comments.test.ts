import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatPassageComment,
  parsePassageComments,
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

test("a saved comment is readable text that parses back to the quote and the comment", () => {
  const block = formatPassageComment({
    quote: "发送失败时保留草稿",
    comment: "关闭应用后还在吗？",
  });
  assert.match(block, /发送失败时保留草稿/);
  assert.match(block, /关闭应用后还在吗？/);
  const message = `前文${block}后文`;
  assert.deepEqual(parsePassageComments(message), [
    { type: "text", text: "前文" },
    { type: "comment", quote: "发送失败时保留草稿", comment: "关闭应用后还在吗？" },
    { type: "text", text: "后文" },
  ]);
});

test("code keeps newlines and indentation through format and parse", () => {
  const quote = "```ts\nfunction retry() {\n  return send();\n}\n```";
  const parsed = parsePassageComments(formatPassageComment({ quote, comment: "为什么重试？" }));
  assert.deepEqual(parsed, [{ type: "comment", quote, comment: "为什么重试？" }]);
});

test("hand-written labels are not passage comments", () => {
  assert.equal(parsePassageComments("引文：发送失败时保留草稿\n批注：关闭应用后还在吗？"), null);
  assert.equal(parsePassageComments("<quote>\nx\n</quote>"), null);
  assert.equal(parsePassageComments("plain message"), null);
});
