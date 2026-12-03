import { parseBlocks, type BlockNode } from "./vendor/markdown.js";

export type PassageKind = "paragraph" | "listItem" | "code" | "other";
export interface PassageLocation {
  heading: string | null;
  ordinal: number;
  list: { index: number; item: number; items: number } | null;
}
export interface PassageBlock {
  kind: PassageKind;
  /** Input to Paseo's Markdown component; includes presentation context, never used as the quote. */
  source: string;
  quote: string | null;
  preview: string | null;
  listContinues: boolean;
  depth: number;
  location: PassageLocation;
}

function children(node: BlockNode): BlockNode[] {
  const result: BlockNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
}

// A list marker can end part way through a tab stop. Strip just the container's columns,
// never trim the code or replace a tab inside the content with spaces.
const nextColumn = (col: number, char: string) => col + (char === "\t" ? 4 - (col % 4) : 1);
function columns(text: string): number {
  let col = 0;
  for (const char of text) col = nextColumn(col, char);
  return col;
}
interface Margin {
  markerLine: number;
  column: number;
}
const pageMargin: Margin = { markerLine: -1, column: 0 };
function stripMargin(line: string, margin: number, markerLine: boolean): string {
  let i = 0,
    col = 0;
  while (i < line.length && col < margin && (markerLine || line[i] === " " || line[i] === "\t")) {
    col = nextColumn(col, line[i++]);
  }
  return " ".repeat(Math.max(0, col - margin)) + line.slice(i);
}

function markdownSource(text: string) {
  const lineStart = (at: number) => (at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1);
  const literal = (node: BlockNode) => text.slice(node.from, node.to);
  const within = (from: number, to: number, margin: Margin) => {
    const start = lineStart(from);
    return text
      .slice(start, to)
      .split("\n")
      .map((line, index) =>
        stripMargin(line, margin.column, start === margin.markerLine && index === 0)
      )
      .join("\n");
  };
  const afterMarker = (mark: BlockNode): Margin => {
    const start = lineStart(mark.from);
    const col = columns(text.slice(start, mark.to));
    let end = col,
      i = mark.to;
    while (text[i] === " " || text[i] === "\t") end = nextColumn(end, text[i++]);
    const padding = end - col;
    return { markerLine: start, column: col + (padding > 0 && padding <= 4 ? padding : 1) };
  };
  return { literal, within, afterMarker };
}

/** Reference definitions have document scope, even when the visible block has its own Quote button. */
function referenceContext(root: BlockNode, literal: (node: BlockNode) => string): string {
  const definitions: string[] = [];
  function visit(node: BlockNode) {
    if (node.name === "LinkReference") {
      const parts = children(node);
      const label = parts.find((n) => n.name === "LinkLabel");
      const url = parts.find((n) => n.name === "URL");
      const title = parts.find((n) => n.name === "LinkTitle");
      if (label && url)
        definitions.push(`${literal(label)}: ${literal(url)}${title ? " " + literal(title) : ""}`);
    } else if (
      ["Document", "Blockquote", "ListItem", "BulletList", "OrderedList"].includes(node.name)
    ) {
      children(node).forEach(visit);
    }
  }
  visit(root);
  return definitions.join("\n");
}

/** One document parse gives the quote boundaries and ordinals. Display fragments regain their
 * ordered start, nesting and document references; the saved snapshot is always separate. */
export function segmentPassages(text: string, phase: "streaming" | "complete"): PassageBlock[] {
  const markdown = text.replace(/\r\n?/g, "\n");
  const doc = parseBlocks(markdown);
  const { literal, within, afterMarker } = markdownSource(markdown);
  const definitions = markdown.includes("[") ? referenceContext(doc, literal) : "";
  const display = (s: string) => (definitions && s.includes("[") ? `${definitions}\n\n${s}` : s);
  const growingEnd = phase === "streaming" ? doc.lastChild?.to : undefined;
  const rows: PassageBlock[] = [];
  const counts = { paragraph: 0, code: 0, other: 0, listItem: 0 };
  let heading: string | null = null;
  let lists = 0;
  function add(
    node: BlockNode,
    kind: PassageKind,
    source: string,
    raw: string | null,
    depth: number,
    list: PassageLocation["list"] = null
  ) {
    const quote = node.to !== growingEnd && raw?.trim() ? raw : null;
    rows.push({
      kind,
      source: display(source),
      quote,
      preview: quote === null ? null : display(quote),
      listContinues: (list?.item ?? 0) > 1,
      depth,
      location: { heading, ordinal: ++counts[kind], list },
    });
  }
  function listRows(node: BlockNode, depth: number) {
    const index = ++lists;
    const items = children(node).filter((n) => n.name === "ListItem");
    const ordered = node.name === "OrderedList";
    const start = ordered ? parseInt(literal(items[0].firstChild!), 10) : 0;
    items.forEach((item, i) => {
      const [mark, ...body] = children(item);
      const margin = afterMarker(mark);
      const quote = within(mark.from, item.to, margin).replace(/^\n/, "");
      // Show the lead text with the item's button. The item's snapshot includes descendants,
      // but each descendant is drawn only once, with its own button and source location.
      const lead = body[0];
      const hasLead = lead && (lead.name === "Paragraph" || lead.name === "Task");
      const marker = ordered ? `${start + i}${literal(mark).slice(-1)}` : literal(mark);
      const content = hasLead ? within(lead.from, lead.to, margin) : "";
      const source = content
        ? marker + " " + content.replace(/\n/g, "\n" + " ".repeat(marker.length + 1))
        : marker;
      add(item, "listItem", source, quote, depth, { index, item: i + 1, items: items.length });
      for (const child of hasLead ? body.slice(1) : body) visit(child, margin, depth + 1);
    });
  }
  function visit(node: BlockNode, margin: Margin, depth: number) {
    if (node.name === "LinkReference") return;
    if (node.name === "OrderedList" || node.name === "BulletList") return listRows(node, depth);
    const source = within(node.from, node.to, margin);
    const kind =
      node.name === "CodeBlock" || node.name === "FencedCode"
        ? "code"
        : node.name === "Paragraph"
        ? "paragraph"
        : "other";
    if (node.name.startsWith("ATXHeading"))
      heading = source
        .trim()
        .replace(/^#{1,6}\s*/, "")
        .replace(/\s+#+$/, "");
    if (node.name.startsWith("SetextHeading"))
      heading = source.split("\n").slice(0, -1).join(" ").trim();
    add(node, kind, source, kind === "other" ? null : source, depth);
  }
  for (const node of children(doc)) visit(node, pageMargin, 0);
  return rows;
}

export type PassageComment = {
  kind: PassageKind;
  location: PassageLocation;
  quote: string;
  comment: string;
};

const SOURCE_LABEL: Record<PassageKind, string> = {
  paragraph: "paragraph",
  listItem: "list item",
  code: "code block",
  other: "passage",
};

/** The concrete place a passage was taken from, e.g. `item 2 of 3 in list 2, under "Cleanup"`. */
export function describeLocation(kind: PassageKind, location: PassageLocation): string {
  const where = location.list
    ? `item ${location.list.item} of ${location.list.items} in list ${location.list.index}`
    : `${SOURCE_LABEL[kind]} ${location.ordinal}`;
  return location.heading === null ? where : `${where}, under "${location.heading}"`;
}

/** Ordinary editable text; the host keeps its own user row including the images and inline references. */
export function formatPassageComment({ kind, location, quote, comment }: PassageComment): string {
  const quoted = quote
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
  return `\nComment on ${describeLocation(
    kind,
    location
  )} of the assistant's reply. Quoted text:\n${quoted}\n\nMy comment: ${comment.trim()}\n`;
}
