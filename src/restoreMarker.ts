import { kvs } from '@forge/kvs';

/** Long enough for Jira to deliver the update events a restore causes. */
const QUIET_MS = 2 * 60_000;
const key = (issueId: string) => `restoring:${issueId}`;

/** Notes that BurstBack is writing to a work item, so the alert does not report the restore as a new burst. */
export async function markRestoring(issueId: string): Promise<void> {
  await kvs.set(key(issueId), Date.now(), { ttl: { unit: 'MINUTES', value: 5 } });
}

/** Takes the note back when nothing was written, so a refused restore cannot be used to mute the alert. */
export async function unmarkRestoring(issueId: string): Promise<void> {
  await kvs.delete(key(issueId));
}

export async function isRestoring(issueId: string): Promise<boolean> {
  const at = await kvs.get<number>(key(issueId));
  // Expired keys can linger, so the age is checked rather than the key's presence.
  return at !== undefined && Date.now() - at < QUIET_MS;
}
