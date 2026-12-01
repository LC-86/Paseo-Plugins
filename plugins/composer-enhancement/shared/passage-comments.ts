/**
 * Passage comments: a user's comment on one paragraph, list item or code block of an assistant
 * reply. The reply is cut into the blocks it renders as; a saved comment travels as plain prompt
 * text that both the agent and the sent-message card read.
 */

export type PassageKind = "paragraph" | "listItem" | "code" | "other";

export interface PassageBlock {
  kind: PassageKind;
  /** Markdown that renders this block on its own. */
  source: string;
  /** The text a comment quotes, or null when this block cannot be quoted (yet). */
  quote: string | null;
  /** A list item that follows an item of the same list. */
  listContinues: boolean;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const THEMATIC = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_ITEM = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const BLOCKQUOTE = /^ {0,3}>/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const TABLE_DELIMITER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function opensFence(line: string): { marker: string } | null {
  const match = FENCE.exec(line);
  if (!match) return null;
  if (match[2][0] === "`" && match[3].includes("`")) return null;
  return { marker: match[2] };
}

function closesFence(line: string, marker: string): boolean {
  const trimmed = line.trim();
  return (
    indentOf(line) <= 3 &&
    trimmed.length >= marker.length &&
    trimmed === marker[0].repeat(trimmed.length)
  );
}

function startsBlock(line: string): boolean {
  return (
    opensFence(line) !== null ||
    HEADING.test(line) ||
    THEMATIC.test(line) ||
    BLOCKQUOTE.test(line) ||
    LIST_ITEM.test(line)
  );
}

function trimBlankEnd(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && isBlank(lines[end - 1])) end -= 1;
  return lines.slice(0, end);
}

interface RawBlock {
  kind: PassageKind;
  lines: string[];
  quote: string;
}

function readFence(lines: string[], start: number, marker: string): number {
  for (let index = start + 1; index < lines.length; index += 1) {
    if (closesFence(lines[index], marker)) return index + 1;
  }
  return lines.length;
}

function readListItem(lines: string[], start: number): { end: number; block: RawBlock } {
  const match = LIST_ITEM.exec(lines[start])!;
  const spaces = match[3].length;
  const contentOffset =
    match[1].length + match[2].length + (spaces === 0 || spaces > 4 ? 1 : spaces);
  let end = start + 1;
  let fence: string | null = opensFence(lines[start].slice(contentOffset))?.marker ?? null;
  while (end < lines.length) {
    const line = lines[end];
    if (fence) {
      if (closesFence(line.slice(Math.min(indentOf(line), contentOffset)), fence)) fence = null;
      end += 1;
      continue;
    }
    if (isBlank(line)) {
      let next = end + 1;
      while (next < lines.length && isBlank(lines[next])) next += 1;
      if (next < lines.length && indentOf(lines[next]) >= contentOffset) {
        end = next;
        continue;
      }
      break;
    }
    if (indentOf(line) >= contentOffset) {
      fence = opensFence(line.slice(contentOffset))?.marker ?? null;
      end += 1;
      continue;
    }
    if (startsBlock(line)) break;
    end += 1;
  }
  const itemLines = trimBlankEnd(lines.slice(start, end));
  const quoteLines = itemLines.map((line, index) =>
    index === 0
      ? line.slice(Math.min(contentOffset, line.length))
      : line.slice(Math.min(contentOffset, indentOf(line))),
  );
  return {
    end,
    block: { kind: "listItem", lines: itemLines, quote: quoteLines.join("\n").trim() },
  };
}

function readBlock(lines: string[], start: number): { end: number; block: RawBlock } {
  const line = lines[start];
  const fence = opensFence(line);
  if (fence) {
    const end = readFence(lines, start, fence.marker);
    const block = lines.slice(start, end);
    return { end, block: { kind: "code", lines: block, quote: block.join("\n") } };
  }
  if (HEADING.test(line) || THEMATIC.test(line)) {
    return { end: start + 1, block: { kind: "other", lines: [line], quote: line } };
  }
  if (LIST_ITEM.test(line)) return readListItem(lines, start);
  if (indentOf(line) >= 4) {
    let end = start + 1;
    while (end < lines.length && (isBlank(lines[end]) || indentOf(lines[end]) >= 4)) end += 1;
    const block = trimBlankEnd(lines.slice(start, end));
    return {
      end: start + block.length,
      block: { kind: "code", lines: block, quote: block.join("\n") },
    };
  }
  if (BLOCKQUOTE.test(line)) {
    let end = start + 1;
    while (end < lines.length && !isBlank(lines[end])) end += 1;
    const block = lines.slice(start, end);
    return { end, block: { kind: "other", lines: block, quote: block.join("\n") } };
  }

  let end = start + 1;
  let kind: PassageKind = "paragraph";
  if (
    end < lines.length &&
    lines[end].includes("-") &&
    TABLE_DELIMITER.test(lines[end]) &&
    line.includes("|")
  ) {
    kind = "other";
    while (end < lines.length && !isBlank(lines[end])) end += 1;
  } else {
    while (end < lines.length && !isBlank(lines[end])) {
      if (SETEXT.test(lines[end])) {
        kind = "other";
        end += 1;
        break;
      }
      if (startsBlock(lines[end])) break;
      end += 1;
    }
  }
  const block = lines.slice(start, end);
  return { end, block: { kind, lines: block, quote: block.join("\n").trim() } };
}

/** Cuts a reply into the blocks it renders as. A streaming reply's last block is still growing. */
export function segmentPassages(text: string, phase: "streaming" | "complete"): PassageBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const raw: { block: RawBlock; afterBlank: boolean }[] = [];
  let index = 0;
  let afterBlank = false;
  while (index < lines.length) {
    if (isBlank(lines[index])) {
      afterBlank = true;
      index += 1;
      continue;
    }
    const { end, block } = readBlock(lines, index);
    raw.push({ block, afterBlank });
    afterBlank = false;
    index = Math.max(end, index + 1);
  }
  return raw.map(({ block }, position) => {
    const growing = phase === "streaming" && position === raw.length - 1;
    const quotable = block.kind !== "other" && !growing && block.quote !== "";
    const previous = raw[position - 1]?.block;
    return {
      kind: block.kind,
      source: block.lines.join("\n"),
      quote: quotable ? block.quote : null,
      listContinues: block.kind === "listItem" && previous?.kind === "listItem",
    };
  });
}

// A type alias, not an interface: timeline item data must be assignable to JSON.
export type PassageComment = {
  quote: string;
  comment: string;
};

export type PassageMessagePart =
  | { type: "text"; text: string }
  | ({ type: "comment" } & PassageComment);

/** Plain prompt text that keeps the quote and the comment apart for the agent and for the card. */
export function formatPassageComment({ quote, comment }: PassageComment): string {
  return `\n<passage-comment>\n<quote>\n${quote}\n</quote>\n<comment>\n${comment.trim()}\n</comment>\n</passage-comment>\n`;
}

const ENVELOPE =
  /\n?<passage-comment>\n<quote>\n([\s\S]*?)\n<\/quote>\n<comment>\n([\s\S]*?)\n<\/comment>\n<\/passage-comment>\n?/g;

/** Splits a sent message into its text and its passage comments, or null when it has none. */
export function parsePassageComments(text: string): PassageMessagePart[] | null {
  const parts: PassageMessagePart[] = [];
  let last = 0;
  let found = false;
  for (const match of text.matchAll(ENVELOPE)) {
    found = true;
    const before = text.slice(last, match.index);
    if (before !== "") parts.push({ type: "text", text: before });
    parts.push({ type: "comment", quote: match[1], comment: match[2] });
    last = match.index + match[0].length;
  }
  if (!found) return null;
  const rest = text.slice(last);
  if (rest !== "") parts.push({ type: "text", text: rest });
  return parts;
}
