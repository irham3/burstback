import Resolver from '@forge/resolver';
import type { BurstRef } from './domain/types';
import { MAX_ISSUES } from './jira/client';
import { listIncidents, previewRestore, restoreBurst } from './service';

const RESTORE_BATCH = 10;

/** The project comes from the platform-supplied context, never from the request payload. */
function projectFrom(context: { extension?: { project?: { key?: string } } }): string {
  const key = context.extension?.project?.key;
  if (!key) throw new Error('Open BurstBack from a Jira project.');
  return key;
}

function readRequest(payload: Record<string, unknown>, limit: number): { burst: BurstRef; issueIds: string[] } {
  const burst = payload.burst as Partial<BurstRef> | undefined;
  const { issueIds } = payload;
  if (
    typeof burst?.authorId !== 'string' ||
    typeof burst.startedAt !== 'number' ||
    typeof burst.endedAt !== 'number' ||
    !Array.isArray(issueIds) ||
    issueIds.length > limit ||
    !issueIds.every((id): id is string => typeof id === 'string')
  ) {
    throw new Error('Invalid request.');
  }
  return { burst: { authorId: burst.authorId, startedAt: burst.startedAt, endedAt: burst.endedAt }, issueIds };
}

const resolver = new Resolver();

resolver.define('getIncidents', ({ context }) => listIncidents(projectFrom(context)));

resolver.define('getPlan', ({ context, payload }) => {
  const { burst, issueIds } = readRequest(payload, MAX_ISSUES);
  return previewRestore(projectFrom(context), burst, issueIds);
});

resolver.define('restore', ({ context, payload }) => {
  const { burst, issueIds } = readRequest(payload, RESTORE_BATCH);
  return restoreBurst(projectFrom(context), burst, issueIds);
});

export const handler = resolver.getDefinitions();
