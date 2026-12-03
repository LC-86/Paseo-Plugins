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
      // Keep the opening column too; moving this literal tab to column 0 changes its width.
      [1, "  ```ts\n  \t  f()\n  ```"],
      [2, "```ts\nlast\n```"],
    ]
  );
});
test("a selected fence retains the column of a significant leading tab, including its preview", () => {
  const original = '  ```py\n  if True:\n  \t  print("a")\n      print("b")\n  ```';
  const rows = read("- Example\n\n" + original);
  const code = rows.find((row) => row.kind === "code")!;
  assert.equal(rows[0].preview, 'Example\n\n```py\nif True:\n    print("a")\n    print("b")\n```');
  assert.equal(code.source, original);
  assert.equal(code.preview, original);
  assert.equal(code.quote, original);
});
test("a multiline next-line title belongs to the reference, not the following prose", () => {
  const rows = read('See [m][m].\n\n[m]: /url\n  "a\n  b"\nKeep me.');
  assert.deepEqual(
    rows.map((row) => row.quote),
    ["See [m][m].", "Keep me."]
  );
  assert.match(rows[0].source, /\[m\]: \/url "a\n  b"/);
  for (const invalid of ['"unclosed', '"a\n  b" extra', '\n"not metadata"']) {
    assert.match(read("[m]: /url\n" + invalid).at(-1)!.quote!, /"/);
  }
});
test("a malformed title does not suppress a valid one in the same reply", () => {
  const rows = read(
    'Read [m] and [n].\n\n[n]: /n\n  "bad\n\n[m]: /m\n  (line one\nline two)\nKeep.'
  );
  assert.deepEqual(
    rows.map((row) => row.quote?.trim()),
    ["Read [m] and [n].", '"bad', "Keep."]
  );
  assert.match(rows[0].source, /\[m\]: \/m \(line one\nline two\)/);
});
test("top-level tab-indented code is one intact source snapshot", () => {
  const code = "\tf()\n\n\t  g()";
  const [block] = read(code);
  assert.equal(block.kind, "code");
  assert.equal(block.quote, code);
});
