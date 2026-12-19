// Markdown marks out of a line of text, for one-line previews: the folded done card (Chat.tsx) and the hover peek
// (Peek.tsx). Pure, tested in headline.test.ts.

/** `text` without `*`, backticks and `_`/`__` emphasis. An underscore inside a name (`parse_date`, `MAX_RETRIES`) is
 *  not a mark, as in Markdown itself, and stays. Inline code keeps every sign it holds, only its backticks go:
 *  `` `__init__.py` `` reads "__init__.py", `` `**kwargs` `` "**kwargs". */
export function noMarks(text: string): string {
  return text
    .split(/(`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part.slice(1, -1) : part.replace(/(^|[^\p{L}\p{N}_])(__?)(?=\S)(.+?)(?<=\S)\2(?![\p{L}\p{N}_])/gu, "$1$3").replace(/[*`]/g, "")))
    .join("");
}

/** A Markdown text as one plain line, for a folded card: heading and quote marks at a line's start, emphasis and
 *  backticks out (`noMarks`), line breaks as spaces. "## Ship **it**?" reads "Ship it?". */
export function plainLine(md: string): string {
  return md
    .split("\n")
    .map((l) => noMarks(l.replace(/^\s*(?:>\s*|#{1,6}(?:\s+|$))*/, "")).trim())
    .filter(Boolean)
    .join(" ");
}

/** The first sentence of a summary as plain text, for a one-line preview. A list mark ahead of it (`-`, `+`, `1.`, `2)`)
 *  goes with the heading and quote marks: "1. Fixed the bug." reads "Fixed the bug.", not "1.". */
export function headline(md: string): string {
  const line = md.split("\n").map((l) => noMarks(l.replace(/^[#>*+\-\s]+/, "").replace(/^\d{1,9}[.)]\s+/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")).trim()).find(Boolean) ?? "";
  const m = /^(.+?[.!?])(\s|$)/.exec(line);
  return m ? m[1] : line;
}
