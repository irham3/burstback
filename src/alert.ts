import { asApp, route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs, WhereConditions } from '@forge/kvs';
import { DEFAULT_RULES } from './domain/bursts';
import { changesData, type RawHistoryItem } from './domain/history';
import { isRestoring } from './restoreMarker';

/** Emails once when one actor changes many work items within a minute. */
interface UpdatedIssueEvent {
  atlassianId?: string;
  selfGenerated?: boolean;
  issue?: { id: string; fields?: { project?: { id: string; key: string } } };
  changelog?: { items?: RawHistoryItem[] };
}

interface Check {
  [key: string]: string | number;
  projectId: string;
  projectKey: string;
  actorId: string;
  issueId: string;
  minute: number;
}

const MINUTE = 60_000;
const QUIET_PERIOD = 10 * MINUTE;
const KEEP = { ttl: { unit: 'MINUTES' as const, value: 10 } };
/** Storage queries lag behind writes, so the count is taken after the minute is over. */
const CHECK_AFTER_SECONDS = 75;

const queue = new Queue<Check>({ key: 'burst-checks' });

/** True for exactly one of the concurrent invocations that ask for the same key. */
async function claim(key: string): Promise<boolean> {
  try {
    await kvs.set(key, true, { ...KEEP, keyPolicy: 'FAIL_IF_EXISTS' });
    return true;
  } catch (caught) {
    if ((await kvs.get(key)) !== undefined) return false;
    throw caught;
  }
}

const seenPrefix = (projectId: string, actorId: string, minute: number) => `seen:${projectId}:${actorId}:${minute}:`;

export async function onIssueUpdated({ atlassianId, selfGenerated, issue, changelog }: UpdatedIssueEvent): Promise<void> {
  const project = issue?.fields?.project;
  if (selfGenerated || !atlassianId || !issue || !project) return;
  // Creating work items or reordering cards leaves nothing to restore, so it is no burst.
  if (!changesData(changelog?.items)) return;
  if (await isRestoring(issue.id)) return;

  const now = Date.now();
  const minute = Math.floor(now / MINUTE);
  await kvs.set(`${seenPrefix(project.id, atlassianId, minute)}${issue.id}`, now, KEEP);
  const claimed = `check:${project.id}:${atlassianId}:${minute}`;
  if (!(await claim(claimed))) return;
  const body = { projectId: project.id, projectKey: project.key, actorId: atlassianId, issueId: issue.id, minute };
  try {
    await queue.push({ body, delayInSeconds: CHECK_AFTER_SECONDS });
  } catch (caught) {
    await kvs.delete(claimed);
    throw caught;
  }
}

/** Whether enough work items were changed within one minute, looking across the clock-minute boundary. */
async function sawBurst({ projectId, actorId, minute }: Check): Promise<boolean> {
  const buckets = await Promise.all(
    [minute - 1, minute, minute + 1].map((bucket) =>
      kvs.query().where('key', WhereConditions.beginsWith(seenPrefix(projectId, actorId, bucket))).limit(100).getMany(),
    ),
  );
  const times = buckets.flatMap(({ results }) => results.map(({ value }) => value as number)).sort((a, b) => a - b);
  const span = DEFAULT_RULES.minIssues - 1;
  return times.some((time, index) => index >= span && time - times[index - span] <= MINUTE);
}

async function projectLead(projectId: string): Promise<string | undefined> {
  const response = await asApp().requestJira(route`/rest/api/3/project/${projectId}`);
  if (!response.ok) return undefined;
  return ((await response.json()) as { lead?: { accountId?: string } }).lead?.accountId;
}

async function notify({ issueId, projectId, projectKey, actorId }: Check): Promise<boolean> {
  const recipients = [...new Set([actorId, (await projectLead(projectId)) ?? actorId])];
  const textBody =
    `${DEFAULT_RULES.minIssues} or more work items in ${projectKey} were changed within a minute.\n\n` +
    `If that was a mistake, open the BurstBack tab of the project to see the old values and restore them. ` +
    `Fields edited afterwards are left alone.`;
  const response = await asApp().requestJira(route`/rest/api/3/issue/${issueId}/notify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject: `BurstBack: bulk change in ${projectKey}`,
      textBody,
      htmlBody: `<p>${textBody.split('\n\n').join('</p><p>')}</p>`,
      to: { users: recipients.map((accountId) => ({ accountId })) },
    }),
  });
  // Only the status: Jira's error body can name the recipients, and logs should not.
  console.log(`Burst alert for ${projectKey} to ${recipients.length} recipient(s): HTTP ${response.status}`);
  return response.ok;
}

export async function onBurstCheck({ body }: { body: Check }): Promise<void> {
  if (!(await sawBurst(body))) return;
  const claimed = `alerted:${body.projectId}:${body.actorId}:${Math.floor((body.minute * MINUTE) / QUIET_PERIOD)}`;
  if (!(await claim(claimed))) return;
  // An email that did not go out must not silence the next one.
  let sent = false;
  try {
    sent = await notify(body);
  } finally {
    if (!sent) await kvs.delete(claimed);
  }
}
