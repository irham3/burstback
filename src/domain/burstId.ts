import type { BurstRef } from './types';

/** A burst has no id in Jira, so the agent passes around its author and time window. */
export function toBurstId({ authorId, startedAt, endedAt }: BurstRef): string {
  return `${startedAt}-${endedAt}-${authorId}`;
}

export function parseBurstId(id: unknown): BurstRef {
  const match = typeof id === 'string' ? /^(\d+)-(\d+)-(.+)$/.exec(id) : null;
  if (!match) throw new Error('Unknown burst id. List the bursts first and copy the id from there.');
  return { startedAt: Number(match[1]), endedAt: Number(match[2]), authorId: match[3] };
}
