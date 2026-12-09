import { asApp, route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { DEFAULT_RULES } from './domain/bursts';

/** Emails once when one actor changes many work items in the same minute. */
interface UpdatedIssueEvent {
  atlassianId?: string;
  selfGenerated?: boolean;
  issue?: { id: string; fields?: { project?: { id: string; key: string } } };
}

const MINUTE = 60_000;
const QUIET_PERIOD = 10 * MINUTE;
const KEEP = { ttl: { unit: 'MINUTES' as const, value: 10 } };

/** True for exactly one of the concurrent invocations that notice the same burst. */
async function claim(key: string): Promise<boolean> {
  try {
    await kvs.set(key, true, { ...KEEP, keyPolicy: 'FAIL_IF_EXISTS' });
    return true;
  } catch (caught) {
    if ((await kvs.get(key)) !== undefined) return false;
    throw caught;
  }
}

async function projectLead(projectId: string): Promise<string | undefined> {
  const response = await asApp().requestJira(route`/rest/api/3/project/${projectId}`);
  if (!response.ok) return undefined;
  return ((await response.json()) as { lead?: { accountId?: string } }).lead?.accountId;
}

async function notify(issueId: string, projectId: string, projectKey: string, actorId: string): Promise<void> {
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
  const detail = response.ok ? '' : ` ${(await response.text()).slice(0, 300)}`;
  console.log(`Burst alert for ${projectKey} to ${recipients.length} recipient(s): HTTP ${response.status}${detail}`);
}

export async function onIssueUpdated({ atlassianId, selfGenerated, issue }: UpdatedIssueEvent): Promise<void> {
  const project = issue?.fields?.project;
  if (selfGenerated || !atlassianId || !issue || !project) return;

  const now = Date.now();
  const actor = `${project.id}:${atlassianId}`;
  const minute = `seen:${actor}:${Math.floor(now / MINUTE)}:`;
  await kvs.set(`${minute}${issue.id}`, true, KEEP);
  const seen = await kvs.query().where('key', WhereConditions.beginsWith(minute)).limit(DEFAULT_RULES.minIssues).getMany();
  if (seen.results.length < DEFAULT_RULES.minIssues) return;

  if (await claim(`alerted:${actor}:${Math.floor(now / QUIET_PERIOD)}`)) {
    await notify(issue.id, project.id, project.key, atlassianId);
  }
}
