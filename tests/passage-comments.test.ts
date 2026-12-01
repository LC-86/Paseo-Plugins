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

test("two comments in one draft come back in order, each with its own quote", () => {
  const message =
    "请看两处：" +
    formatPassageComment({ quote: "发送失败时保留草稿", comment: "关闭应用后还在吗？" }) +
    "另外，" +
    formatPassageComment({ quote: MIXED_CODE, comment: "空行之后为什么从 0 开始？" }) +
    "谢谢。";
  assert.deepEqual(parsePassageComments(message), [
    { type: "text", text: "请看两处：" },
    { type: "comment", quote: "发送失败时保留草稿", comment: "关闭应用后还在吗？" },
    { type: "text", text: "另外，" },
    { type: "comment", quote: MIXED_CODE, comment: "空行之后为什么从 0 开始？" },
    { type: "text", text: "谢谢。" },
  ]);
});

test("comments saved back to back stay two comments with nothing between them", () => {
  const message =
    "前文" +
    formatPassageComment({ quote: "A", comment: "一" }) +
    formatPassageComment({ quote: "B", comment: "二" }) +
    "后文";
  assert.deepEqual(parsePassageComments(message), [
    { type: "text", text: "前文" },
    { type: "comment", quote: "A", comment: "一" },
    { type: "comment", quote: "B", comment: "二" },
    { type: "text", text: "后文" },
  ]);
});

test("the same quote commented twice stays two comments, each with its own comment", () => {
  const quote = "重试只在请求失败时发生。";
  const message =
    formatPassageComment({ quote, comment: "这里指正文" }) +
    formatPassageComment({ quote, comment: "这里指列表" });
  assert.deepEqual(parsePassageComments(message), [
    { type: "comment", quote, comment: "这里指正文" },
    { type: "comment", quote, comment: "这里指列表" },
  ]);
});

test("a comment group the user broke stays as text and does not swallow the next group", () => {
  const broken = formatPassageComment({ quote: "A", comment: "一" }).replace("</comment>\n", "");
  const message = `前文${broken}中间${formatPassageComment({ quote: "B", comment: "二" })}后文`;
  assert.deepEqual(parsePassageComments(message), [
    { type: "text", text: `前文${broken}中间` },
    { type: "comment", quote: "B", comment: "二" },
    { type: "text", text: "后文" },
  ]);
});

test("a group that opens but never closes stays as text with everything after it", () => {
  const message = "前文\n<passage-comment>\n<quote>\nA\n</quote>\n<comment>\n一\n后文";
  assert.equal(parsePassageComments(message), null);
});

test("a quote whose own lines look like the closing tags is kept as text, not cut short", () => {
  const quote = "```xml\n</quote>\n<comment>\nx\n```";
  const message = `前文${formatPassageComment({ quote, comment: "这是什么？" })}后文`;
  assert.equal(parsePassageComments(message), null);
});

test("tags that do not sit on their own lines are ordinary text", () => {
  assert.equal(
    parsePassageComments(
      "前文<passage-comment>\n<quote>\nA\n</quote>\n<comment>\n一\n</comment>\n</passage-comment>",
    ),
    null,
  );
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

test("a group at the very end still parses after the host trims the trailing newline", () => {
  const message = `前文${formatPassageComment({ quote: "A", comment: "一" })}`.trimEnd();
  assert.deepEqual(parsePassageComments(message), [
    { type: "text", text: "前文" },
    { type: "comment", quote: "A", comment: "一" },
  ]);
});
