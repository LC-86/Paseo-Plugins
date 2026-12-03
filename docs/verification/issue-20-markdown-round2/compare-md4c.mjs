// Verification only. Pass the shipped md4c.js of the prepared host; the plugin never imports it.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { segmentPassages } from '../../../plugins/composer-enhancement/shared/passage-comments.ts';

assert.ok(process.argv[2], 'expected a path to the host md4c.js');
const { default: factory } = await import(pathToFileURL(resolve(process.argv[2])).href);
const wasm = await factory();
const parse = wasm.cwrap('parseMarkdown', 'string', ['string', ...Array(8).fill('number')]);
const ast = s => JSON.parse(parse(s, 0,0,0,0,0,0,0,1));
const collect = (n,type) => [...(n.type === type ? [n] : []), ...(n.children || []).flatMap(child => collect(child,type))];
let fences = 0;
for (const marker of ['- ', '1. ', '10. ', '1000. ', '- - ', '- 10. ']) {
  for (const extra of [0,1,2,3]) {
    for (const indent of ['\t','\t  ',' \t','  \t','\t\t','\t \t','\t   \tx\ty']) {
      for (const shift of [0, extra]) {
        const margin = ' '.repeat(marker.length);
        const opening = margin + ' '.repeat(extra);
        const original = `${marker}A\n\n${opening}\`\`\`py\n${margin}${' '.repeat(shift)}${indent}foo\n${opening}\`\`\``;
        const [code] = collect(ast(original), 'CodeBlock');
        assert.ok(code);
        const row = segmentPassages(original, 'complete').find(block => block.kind === 'code');
        assert.ok(row);
        for (const md of [row.source, row.preview, row.quote]) {
          assert.deepEqual(collect(ast(md), 'CodeBlock'), [code], JSON.stringify(original));
        }
        fences++;
      }
    }
  }
}
const titles = ['"a\n  b"', '(x\ny)\nnext', '\n"no"', '"no\nend" and more', '"a\n\nwhy?', '"a\\"\nb"', '"a\n# head"'];
for (const tail of titles) {
  const md = `See [m][m].\n\n[m]: /url\n  ${tail}`;
  const rows = segmentPassages(md, 'complete');
  assert.deepEqual(rows.flatMap(r => ast(r.source).children || []), ast(md).children, JSON.stringify(md));
}
console.log(`MD4C parity: ${fences} fence cases, ${titles.length} title cases`);
