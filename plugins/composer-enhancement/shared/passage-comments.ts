/**
 * Passage comments: a user's comment on one paragraph, list item or code block of an assistant
 * reply. The reply is cut into the blocks it renders as; a saved comment travels as plain prompt
 * text that both the agent and the sent-message card read.
 */

export type PassageKind = "paragraph" | "listItem" | "code" | "other";

/**
 * Where a passage sits in the reply, read from the reply itself so that two passages with the
 * same words stay apart: the nearest heading above it, its ordinal among blocks of its kind, and
 * for a list item the list it belongs to and its place in that list.
 */
export interface PassageLocation {
  /** Text of the nearest heading above the passage, or null before any heading. */
  heading: string | null;
  /** 1-based position among the reply's blocks of the same kind (a list item counts per list). */
  ordinal: number;
  /** 1-based list number in the reply and the item's 1-based place within that list. */
  list: { index: number; item: number; items: number } | null;
}

export interface PassageBlock {
  kind: PassageKind;
  /** Markdown that renders this block on its own. */
  source: string;
  /** The text a comment quotes, or null when this block cannot be quoted (yet). */
  quote: string | null;
  /** A list item that follows an item of the same list. */
  listContinues: boolean;
  location: PassageLocation;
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
  /** Heading text when this block is a heading, ATX or setext. */
  heading?: string;
}

/** Items of one list share a marker kind: the bullet character, or the ordered delimiter. */
function listMarker(line: string): string {
  const marker = LIST_ITEM.exec(line)![2];
  return /\d/.test(marker) ? `n${marker.slice(-1)}` : marker;
}

function atxHeading(line: string): string {
  return line.replace(/^ {0,3}#{1,6}[ \t]*/, "").replace(/[ \t]+#*[ \t]*$/, "");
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
    const heading = HEADING.test(line) ? atxHeading(line) : undefined;
    return { end: start + 1, block: { kind: "other", lines: [line], quote: line, heading } };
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
  const setext = kind === "other" && SETEXT.test(block[block.length - 1]);
  return {
    end,
    block: {
      kind,
      lines: block,
      quote: block.join("\n").trim(),
      heading: setext ? block.slice(0, -1).join(" ").trim() : undefined,
    },
  };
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
  // Group list items into lists (same marker kind, nothing else between) and note the heading
  // above every block.
  const markerOf = (position: number) =>
    raw[position]?.block.kind === "listItem" ? listMarker(raw[position].block.lines[0]) : null;
  const continues = (position: number) =>
    markerOf(position) !== null && markerOf(position) === markerOf(position - 1);
  const listOf: ({ index: number; item: number; items: number } | null)[] = [];
  const headingOf: (string | null)[] = [];
  const ordinalOf: number[] = [];
  const seen: Record<string, number> = {};
  let heading: string | null = null;
  let lists = 0;
  for (let position = 0; position < raw.length; position += 1) {
    const { block } = raw[position];
    if (block.heading !== undefined) heading = block.heading;
    headingOf.push(heading);
    if (block.kind === "listItem") {
      if (!continues(position)) lists += 1;
      let start = position;
      while (continues(start)) start -= 1;
      let end = position;
      while (continues(end + 1)) end += 1;
      listOf.push({ index: lists, item: position - start + 1, items: end - start + 1 });
    } else {
      listOf.push(null);
    }
    seen[block.kind] = (seen[block.kind] ?? 0) + 1;
    ordinalOf.push(seen[block.kind]);
  }
  return raw.map(({ block }, position) => {
    const growing = phase === "streaming" && position === raw.length - 1;
    const quotable = block.kind !== "other" && !growing && block.quote !== "";
    return {
      kind: block.kind,
      source: block.lines.join("\n"),
      quote: quotable ? block.quote : null,
      listContinues: continues(position),
      location: {
        heading: headingOf[position],
        ordinal: ordinalOf[position],
        list: listOf[position],
      },
    };
  });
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

/**
 * Plain, human-readable prompt text: a source cue, the quoted snapshot as a block quote and the
 * comment. It carries no markup of its own, so the host keeps rendering the whole message row
 * (images and inline references included) and the agent reads it as written.
 */
export function formatPassageComment({ kind, location, quote, comment }: PassageComment): string {
  const quoted = quote
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
  return `\nComment on ${describeLocation(kind, location)} of the assistant's reply. Quoted text:\n${quoted}\n\nMy comment: ${comment.trim()}\n`;
}
