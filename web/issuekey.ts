// A Linear (or similar) issue key at the start or end of a task title ("LIN-39: rebase …", "Fix login (LIN-12)"):
// the sidebar shows it as a badge next to the folder, not in the title text.

const LEAD = /^\s*(?:\[([A-Z][A-Z0-9]{1,6}-\d{1,6})\]\s*[:–—-]?|([A-Z][A-Z0-9]{1,6}-\d{1,6})\s*[:–—-]?)\s+(?=\S)/;
const TRAIL = /\s*[([]([A-Z][A-Z0-9]{1,6}-\d{1,6})[)\]]\s*$/;

/** Names that look like a key but are words of the title: an encoding, a standard, a hash, a model, a virus ("UTF-8
 *  export breaks", "GPT-5 in the picker", "Store dates as ISO-8601", "Hash with SHA-256"). In brackets they stay keys. */
const NOT_KEYS = /^(?:UTF|UCS|ISO|IEC|SHA|MD|GPT|COVID|SARS|HTTP|TLS|SSL|ES|ECMA|IPV|RFC|PEP)-\d+$/;

export function splitIssueKey(title: string): { title: string; key?: string } {
  const lead = LEAD.exec(title);
  if (lead && (lead[1] || !NOT_KEYS.test(lead[2]))) return { title: title.slice(lead[0].length), key: lead[1] ?? lead[2] };
  const trail = TRAIL.exec(title);
  if (trail && trail.index > 0 && !NOT_KEYS.test(trail[1])) return { title: title.slice(0, trail.index), key: trail[1] };
  return { title };
}
