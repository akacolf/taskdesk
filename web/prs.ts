// Find a task by its pull request (like Conductor's ⌘K): the server keeps the GitHub PRs a task's chat names
// (Task.prs, store.ts), and the sidebar search and ⌘K match them by number, "repo#123", "owner/repo#123" or the PR's
// link. Pure, shared by the server and the web.

const PR_URL = /https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/gi;

/** How many PRs a task keeps (the newest). */
export const PRS_MAX = 20;

/** The pull requests linked in a text as "owner/repo#123" (lower case), each once, in order. */
export function prsIn(text: string): string[] {
  if (!/\/pull\//i.test(text)) return [];
  const out: string[] = [];
  for (const m of text.matchAll(PR_URL)) {
    const key = `${m[1]}/${m[2]}#${Number(m[3])}`.toLowerCase();
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** The task's list with the PRs found added (a PR named again moves to the end, the newest); null when nothing changed. */
export function addPrs(have: readonly string[] | undefined, found: readonly string[]): string[] | null {
  if (!found.length) return null;
  const was = have ?? [];
  const next = [...was.filter((p) => !found.includes(p)), ...found].slice(-PRS_MAX);
  return next.length === was.length && next.every((p, i) => p === was[i]) ? null : next;
}

export type PrQuery = { num: number; repo?: string; name?: string };

/** A search that names one PR: "123", "#123", "repo#123", "owner/repo#123" or its link; null for any other text. */
export function prQuery(q: string): PrQuery | null {
  const s = q.trim();
  const url = [...s.matchAll(PR_URL)][0];
  if (url) return { num: Number(url[3]), repo: `${url[1]}/${url[2]}`.toLowerCase() };
  const m = /^(?:(?:([A-Za-z0-9_.-]+)\/)?([A-Za-z0-9_.-]+))?#(\d{1,7})$/.exec(s) ?? /^()()(\d{1,7})$/.exec(s);
  if (!m) return null;
  const [, owner, name, n] = m;
  const out: PrQuery = { num: Number(n) };
  if (owner && name) out.repo = `${owner}/${name}`.toLowerCase();
  else if (name) out.name = name.toLowerCase();
  return out;
}

/** Whether one of the task's PRs is the one searched for. */
export function hasPr(prs: readonly string[] | undefined, q: PrQuery): boolean {
  return (prs ?? []).some((p) => {
    const at = p.lastIndexOf('#');
    if (Number(p.slice(at + 1)) !== q.num) return false;
    const repo = p.slice(0, at);
    return q.repo ? repo === q.repo : q.name ? repo.endsWith(`/${q.name}`) : true;
  });
}
