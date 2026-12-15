// The Linear import (Issues › ⋯ › Import from Linear, `POST /api/issues/import/linear`): every open issue of the
// Linear workspace, with its key, status, priority, labels, due date, description and who does it, into a shared group
// per Linear team (server/issues.ts `importIssues`). Run again, it adds only the new ones. The key is the one linear.ts
// uses (LINEAR_API_KEY, or the taskdesk key store). People are matched by their email (their Tailscale or git login).
import { linearKey } from './linear.ts';
import { importIssues, type ImportedIssue } from './issues.ts';
import { isMultiplayer, listPeople } from './people.ts';
import type { IssueStatus } from '../web/issues.ts';

export type LinearNode = {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  priority: number;
  dueDate?: string | null;
  url: string;
  createdAt: string;
  state: { name: string; type: string };
  team: { key: string; name: string };
  labels: { nodes: { name: string; parent?: { name: string } | null }[] };
  assignee?: { email?: string | null; name?: string | null } | null;
};

/** Linear's state → ours: a started state named like "review" is In review. */
export function statusOf(state: { name: string; type: string }): IssueStatus {
  switch (state.type) {
    case 'completed':
      return 'done';
    case 'canceled':
      return 'canceled';
    case 'started':
      return /review/i.test(state.name) ? 'review' : 'progress';
    case 'unstarted':
      return 'todo';
    default:
      return 'backlog';
  }
}

/** One Linear issue as ours. `personOf`: a person id for an email (or null). Grouped labels read "Size: M". */
export function fromLinear(n: LinearNode, personOf: (email: string) => string | null): ImportedIssue {
  const labels = n.labels.nodes.map((l) => (l.parent?.name ? `${l.parent.name}: ${l.name}` : l.name).slice(0, 30));
  const assignee = n.assignee?.email ? personOf(n.assignee.email) : null;
  const status = statusOf(n.state);
  return {
    ext: { linear: n.id, url: n.url },
    key: n.identifier,
    text: n.title,
    ...(n.description ? { notes: n.description } : {}),
    // Not started and nobody on it: the backlog; started by someone not on this server: Todo, nobody yet.
    status: status === 'todo' && !assignee ? 'backlog' : status,
    priority: Math.max(0, Math.min(4, Math.round(n.priority || 0))),
    labels,
    group: { name: n.team.name, key: n.team.key.toUpperCase() },
    assignee,
    ...(n.dueDate ? { due: n.dueDate } : {}),
    at: Date.parse(n.createdAt) || Date.now(),
  };
}

const QUERY = `query($after: String, $teams: [String!]) { issues(first: 100, after: $after, filter: { state: { type: { nin: ["completed", "canceled"] } }, team: { key: { in: $teams } } }) { nodes { id identifier title description priority dueDate url createdAt state { name type } team { key name } labels { nodes { name parent { name } } } assignee { email name } } pageInfo { hasNextPage endCursor } } }`;
const QUERY_ALL = QUERY.replace(', $teams: [String!]', '').replace(', team: { key: { in: $teams } }', '');

export async function importLinear(person: string | null, teams?: string[]): Promise<{ added: number; skipped: number; groups: string[] }> {
  const k = linearKey();
  if (!k) throw new Error('No Linear key on this server: add LINEAR_API_KEY first (Settings › Connectors › Other keys).');
  const people = isMultiplayer() ? listPeople() : [];
  const personOf = (email: string): string | null => {
    const e = email.toLowerCase();
    if (!isMultiplayer()) return 'me';
    return people.find((p) => p.logins.some((l) => l.toLowerCase() === e) || p.git.email.toLowerCase() === e)?.id ?? null;
  };
  const nodes: LinearNode[] = [];
  let after: string | null = null;
  // To the last page, however many: a run that stopped early would stop at the same issue every time.
  const read = new Set<string | null>();
  for (;;) {
    read.add(after);
    const res = await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: k },
      body: JSON.stringify({ query: teams?.length ? QUERY : QUERY_ALL, variables: { after, ...(teams?.length ? { teams } : {}) } }),
      signal: AbortSignal.timeout(20_000),
    });
    type Page = { data?: { issues: { nodes: LinearNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }; errors?: { message: string }[] };
    const body = (await res.json()) as Page;
    if (!body.data) throw new Error(`Linear: ${body.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
    nodes.push(...body.data.issues.nodes);
    if (!body.data.issues.pageInfo.hasNextPage) break;
    after = body.data.issues.pageInfo.endCursor;
    // More to come, but from no new place: never ask for the same page forever.
    if (read.has(after)) throw new Error('Linear stopped sending the list of issues partway. Nothing was imported; try again.');
  }
  return importIssues(person, nodes.map((n) => fromLinear(n, personOf)));
}
