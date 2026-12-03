`markdown.js` is the MIT-licensed Lezer Markdown/GFM source-position parser. It does not render HTML, handle links or replace Paseo's Markdown component. A checked-in ESM bundle keeps directory plugins usable on the existing clients without package installation, host internals, a network request or a new runtime import.

Rebuild in a disposable empty directory, then compare `markdown.js` and the two license files:

```sh
npm install --ignore-scripts --no-audit --no-fund --save-exact @lezer/markdown@1.6.3 @lezer/common@1.5.1 @lezer/highlight@1.2.3 esbuild@0.27.3
printf '%s\n' 'import {parser,GFM} from "@lezer/markdown"; const markdown=parser.configure(GFM); export const parseBlocks=text=>markdown.parse(text).topNode;' | node_modules/.bin/esbuild --bundle --platform=neutral --target=es2020 --format=esm --minify --outfile=markdown.js
```

`LICENSE.lezer-markdown` is from `@lezer/markdown`; `LICENSE.lezer-common-highlight` covers both other packages. The adjacent declaration lists the public tree fields consumed here. Re-run parser tests and the real-client Markdown regression before updating.
