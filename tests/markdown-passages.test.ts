import { test } from "node:test";
import assert from "node:assert/strict";
import { segmentPassages } from "../plugins/composer-enhancement/shared/passage-comments.ts";

const read = (md: string) => segmentPassages(md, "complete");
test("standalone Markdown rows carry the original ordered start and reference definitions (not in the quote)", () => {
  const rows = read("9. A\n1. B\n1. [manual][m]\n\n[m]: https://example.com/manual");
  assert.deepEqual(
    rows.map((row) => row.quote),
    ["A", "B", "[manual][m]"]
  );
  assert.deepEqual(
    rows.map((row) => row.source.split("\n").at(-1)),
    ["9. A", "10. B", "11. [manual][m]"]
  );
  assert.match(rows[2].source, /\[m\]: https:\/\/example.com\/manual/);
});
test("a container ends an open fence; following items and paragraphs never leak into the quote", () => {
  const rows = read("- A\n  ~~~\n  x\n- B\n\nAfter");
  assert.deepEqual(
    rows.map((row) => [row.kind, row.quote]),
    [
      ["listItem", "A\n~~~\nx"],
      ["code", "~~~\nx"],
      ["listItem", "B"],
      ["paragraph", "After"],
    ]
  );
  assert.equal(read("> x\n# B\n正文").at(-1)?.quote, "正文");
});
test("child items are individually addressable; nested and top-level code keep their real ordinals", () => {
  const rows = read("- A\n  - x\n  - y\n\n  ```ts\n  \t  f()\n  ```\n- B\n\n```ts\nlast\n```");
  const y = rows.find((row) => row.quote === "y");
  assert.deepEqual(y?.location.list, { index: 2, item: 2, items: 2 });
  assert.deepEqual(rows.find((row) => row.quote === "B")?.location.list, {
    index: 1,
    item: 2,
    items: 2,
  });
  assert.deepEqual(
    rows.filter((row) => row.kind === "code").map((row) => [row.location.ordinal, row.quote]),
    [
      [1, "```ts\n\t  f()\n```"],
      [2, "```ts\nlast\n```"],
    ]
  );
});
test("top-level tab-indented code is one intact source snapshot", () => {
  const code = "\tf()\n\n\t  g()";
  const [block] = read(code);
  assert.equal(block.kind, "code");
  assert.equal(block.quote, code);
});
