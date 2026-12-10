import Resolver from '@forge/resolver';
import type { BurstRef, PlanRow } from './domain/types';
import { MAX_ISSUES } from './jira/client';
import { listIncidents, previewRestore, restoreBurst } from './service';

const RESTORE_BATCH = 10;

/** The project comes from the platform-supplied context, never from the request payload. */
function projectFrom(context: { extension?: { project?: { key?: string } } }): string {
  const key = context.extension?.project?.key;
  if (!key) throw new Error('Open BurstBack from a Jira project.');
  return key;
}

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function readRequest(payload: Record<string, unknown>, limit: number): { burst: BurstRef; issueIds: string[] } {
  const burst = payload.burst as Partial<BurstRef> | undefined;
  const { issueIds } = payload;
  if (
    typeof burst?.authorId !== 'string' ||
    typeof burst.startedAt !== 'number' ||
    typeof burst.endedAt !== 'number' ||
    !isTextList(issueIds) ||
    issueIds.length > limit
  ) {
    throw new Error('Invalid request.');
  }
  return { burst: { authorId: burst.authorId, startedAt: burst.startedAt, endedAt: burst.endedAt }, issueIds };
}

const resolver = new Resolver();

resolver.define('getIncidents', ({ context }) => listIncidents(projectFrom(context)));

const CELL_LENGTH = 200;
const clip = (text: string | null) => (text && text.length > CELL_LENGTH ? `${text.slice(0, CELL_LENGTH)}…` : text);

/** The page only shows short values; long descriptions would push the response past Forge's size limit. */
const forDisplay = ({ change, laterEdit, ...row }: PlanRow): PlanRow => ({
  ...row,
  change: { ...change, from: null, to: null, fromText: clip(change.fromText), toText: clip(change.toText) },
  laterEdit: laterEdit && { ...laterEdit, toText: clip(laterEdit.toText) },
});

resolver.define('getPlan', async ({ context, payload }) => {
  const { burst, issueIds } = readRequest(payload, MAX_ISSUES);
  return (await previewRestore(projectFrom(context), burst, issueIds)).map(forDisplay);
});

resolver.define('restore', ({ context, payload }) => {
  const { burst, issueIds } = readRequest(payload, MAX_ISSUES);
  const { fieldIds, batch } = payload;
  if (!isTextList(batch) || batch.length > RESTORE_BATCH) throw new Error('Invalid request.');
  if (fieldIds !== undefined && !isTextList(fieldIds)) {
    throw new Error('Invalid request.');
  }
  return restoreBurst(projectFrom(context), burst, issueIds, batch, fieldIds && new Set(fieldIds));
});

export const handler = resolver.getDefinitions();
