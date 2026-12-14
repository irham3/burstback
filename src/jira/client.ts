import { asUser, route, type Route } from '@forge/api';
import { toFieldChanges, type RawHistoryItem } from '../domain/history';
import type { HistoryEntry, IssueRef } from '../domain/types';
import { CUSTOM_KINDS, type FieldKind } from '../domain/values';

const PROJECT_KEY = /^[A-Z][A-Z0-9_]*$/;
const SEARCH_PAGE = 100;
const HISTORY_PAGE = 1000;
/** Work items per history request. Requests run side by side so a large project stays inside Forge's time limit. */
const HISTORY_CHUNK = 100;
export const MAX_ISSUES = 500;

interface JiraResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

interface SearchPage {
  issues: { id: string; fields: { summary?: string }; key: string }[];
  nextPageToken?: string;
}

interface HistoryPage {
  issueChangeLogs: {
    issueId: string;
    changeHistories: {
      id: string;
      created: number | string;
      author?: { accountId?: string; displayName?: string };
      items: RawHistoryItem[];
    }[];
  }[];
  nextPageToken?: string;
}

const jsonRequest = (method: string, body: unknown) => ({
  method,
  headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const RETRIES = 2;
const LONGEST_WAIT_MS = 5_000;

/**
 * Every call runs as the current user, so Jira's own permissions decide what can be read and edited.
 * A rate-limited call waits as long as Jira asks and tries again.
 */
async function call(path: Route, init?: ReturnType<typeof jsonRequest>): Promise<JiraResponse> {
  for (let attempt = 0; ; attempt += 1) {
    const response: JiraResponse = await asUser().requestJira(path, init);
    if (response.status !== 429 || attempt === RETRIES) return response;
    const wait = Number(response.headers.get('retry-after')) * 1000 || 1000;
    await new Promise((resolve) => setTimeout(resolve, Math.min(wait, LONGEST_WAIT_MS)));
  }
}

async function readJson<T>(response: JiraResponse, what: string): Promise<T> {
  if (!response.ok) throw new Error(`Jira refused to ${what} (HTTP ${response.status}).`);
  return (await response.json()) as T;
}

async function search(jql: string, limit: number): Promise<{ issues: IssueRef[]; truncated: boolean }> {
  const issues: IssueRef[] = [];
  let nextPageToken: string | undefined;
  do {
    const body = { jql, fields: ['summary'], maxResults: SEARCH_PAGE, nextPageToken };
    const page = await readJson<SearchPage>(await call(route`/rest/api/3/search/jql`, jsonRequest('POST', body)), 'search work items');
    issues.push(...page.issues.map((issue) => ({ id: issue.id, key: issue.key, summary: issue.fields.summary ?? '' })));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < limit);
  return { issues, truncated: Boolean(nextPageToken) };
}

function projectClause(projectKey: string): string {
  if (!PROJECT_KEY.test(projectKey)) throw new Error('Invalid project key.');
  return `project = "${projectKey}"`;
}

export function findRecentlyUpdated(projectKey: string, days: number) {
  return search(`${projectClause(projectKey)} AND updated >= -${days}d ORDER BY updated DESC`, MAX_ISSUES);
}

/** Looks ids up inside the project, which also drops any id that belongs somewhere else. */
export async function findByIds(projectKey: string, issueIds: string[]): Promise<IssueRef[]> {
  if (!issueIds.every((id) => /^\d+$/.test(id))) throw new Error('Invalid work item id.');
  if (issueIds.length === 0) return [];
  const { issues } = await search(`${projectClause(projectKey)} AND id in (${issueIds.join(',')})`, MAX_ISSUES);
  return issues;
}

/** Jira returns epoch numbers here, in seconds or milliseconds, or an ISO string. */
function toMillis(created: number | string): number {
  if (typeof created === 'string') return Date.parse(created);
  return created < 1e12 ? created * 1000 : created;
}

export async function fetchHistory(issueIds: string[], since: number): Promise<HistoryEntry[]> {
  const chunks = Array.from({ length: Math.ceil(issueIds.length / HISTORY_CHUNK) }, (_, index) =>
    issueIds.slice(index * HISTORY_CHUNK, (index + 1) * HISTORY_CHUNK),
  );
  return (await Promise.all(chunks.map((chunk) => fetchChunk(chunk, since)))).flat();
}

async function fetchChunk(issueIds: string[], since: number): Promise<HistoryEntry[]> {
  // Keyed by id because the bulk endpoint can repeat a record across pages.
  const entries = new Map<string, HistoryEntry>();
  let nextPageToken: string | undefined;
  do {
    const body = { issueIdsOrKeys: issueIds, maxResults: HISTORY_PAGE, nextPageToken };
    const page = await readJson<HistoryPage>(
      await call(route`/rest/api/3/changelog/bulkfetch`, jsonRequest('POST', body)),
      'read work item history',
    );
    for (const log of page.issueChangeLogs) {
      for (const history of log.changeHistories) {
        const at = toMillis(history.created);
        if (at < since) continue;
        const items = toFieldChanges(history.items);
        if (items.length === 0) continue;
        // Kept even without an author: a workflow or system edit after a burst must still block the restore.
        entries.set(history.id, {
          id: history.id,
          issueId: String(log.issueId),
          authorId: history.author?.accountId ?? '',
          authorName: history.author?.displayName ?? 'Jira',
          at,
          items,
        });
      }
    }
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return [...entries.values()];
}

/** The custom fields BurstBack knows how to write. */
export async function findFieldKinds(): Promise<Map<string, FieldKind>> {
  const fields = await readJson<{ id: string; schema?: { custom?: string } }[]>(
    await call(route`/rest/api/3/field`),
    'list fields',
  );
  const kinds: Record<string, FieldKind> = CUSTOM_KINDS;
  return new Map(
    fields.flatMap(({ id, schema }) => {
      const type = schema?.custom?.split(':').pop();
      return type && Object.hasOwn(kinds, type) ? [[id, kinds[type]] as const] : [];
    }),
  );
}

export const RATE_LIMITED = 'Jira is rate limiting requests. Try again in a minute.';

/** Jira's own explanation of a refused write, or null when it worked. */
async function refusal(response: JiraResponse): Promise<string | null> {
  if (response.ok) return null;
  if (response.status === 429) return RATE_LIMITED;
  const body = (await response.json().catch(() => ({}))) as { errorMessages?: string[]; errors?: Record<string, string> };
  const reasons = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})];
  return reasons.join(' ') || `Jira refused the change (HTTP ${response.status}).`;
}

export async function editIssue(issueId: string, body: { fields: object; update: object }): Promise<string | null> {
  return refusal(await call(route`/rest/api/3/issue/${issueId}`, jsonRequest('PUT', body)));
}

/** Rich text goes through the version 2 API, which takes the wiki text that history keeps. */
export async function editRichText(issueId: string, fieldId: string, wikiText: string | null): Promise<string | null> {
  const body = { fields: { [fieldId]: wikiText } };
  return refusal(await call(route`/rest/api/2/issue/${issueId}`, jsonRequest('PUT', body)));
}

/** Moves a work item to a status through whichever transition leads there from where it is now. */
export async function transitionTo(issueId: string, statusId: string): Promise<string | null> {
  const response = await call(route`/rest/api/3/issue/${issueId}/transitions`);
  const refused = await refusal(response);
  if (refused) return refused;
  const { transitions } = (await response.json()) as { transitions: { id: string; to: { id: string } }[] };
  const transition = transitions.find((candidate) => candidate.to.id === statusId);
  if (!transition) return 'The workflow has no transition back to the old status from here.';
  const body = { transition: { id: transition.id } };
  return refusal(await call(route`/rest/api/3/issue/${issueId}/transitions`, jsonRequest('POST', body)));
}
