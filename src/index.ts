import Resolver from '@forge/resolver';
import { detectBursts } from './domain/bursts';
import { buildRestorePlan, reverses, stateOf } from './domain/plan';
import type {
  Burst,
  BurstRef,
  HistoryEntry,
  Incident,
  IncidentList,
  IssueRef,
  IssueResult,
  PlanRow,
  RestoreStep,
} from './domain/types';
import { previousValue } from './domain/values';
import { editIssue, fetchHistory, findByIds, findNumberFields, findRecentlyUpdated, MAX_ISSUES } from './jira/client';

const DAYS = 7;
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

/** Always rebuilt from Jira's current history, so an edit made while the preview was open is respected. */
async function planFor(projectKey: string, burst: BurstRef, issueIds: string[]) {
  const issues = await findByIds(projectKey, issueIds);
  const [history, numberFields] = await Promise.all([
    fetchHistory(issues.map((issue) => issue.id), burst.startedAt),
    findNumberFields(),
  ]);
  const steps = buildRestorePlan(burst, history, canEditWith(numberFields));
  return { issues, steps, numberFields };
}

const canEditWith = (numberFields: Set<string>) => (change: RestoreStep['change']) =>
  previousValue(change, numberFields) !== undefined;

/** Adds to each burst what is left to restore and whether it was itself the undoing of an earlier one. */
function describe(bursts: Burst[], history: HistoryEntry[], numberFields: Set<string>): Incident[] {
  const planned = bursts.map((burst) => ({ burst, steps: buildRestorePlan(burst, history, canEditWith(numberFields)) }));
  return planned
    .filter(({ steps }) => steps.length > 0)
    .map(({ burst, steps }) => {
      const undone = planned.find(
        (other) => other.burst.startedAt < burst.startedAt && reverses(steps, other.steps),
      );
      return { ...burst, state: stateOf(steps), reversesStartedAt: undone?.burst.startedAt ?? null };
    });
}

async function restoreIssue(issue: IssueRef, steps: RestoreStep[], numberFields: Set<string>): Promise<IssueResult> {
  const fields = Object.fromEntries(steps.map((step) => [step.change.fieldId, previousValue(step.change, numberFields)]));
  const error = await editIssue(issue.id, fields);
  return { issueKey: issue.key, restored: error ? 0 : steps.length, error };
}

const resolver = new Resolver();

resolver.define('getIncidents', async ({ context }): Promise<IncidentList> => {
  const { issues, truncated } = await findRecentlyUpdated(projectFrom(context), DAYS);
  const since = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const [history, numberFields] = await Promise.all([
    fetchHistory(issues.map((issue) => issue.id), since),
    findNumberFields(),
  ]);
  return { incidents: describe(detectBursts(history), history, numberFields), days: DAYS, truncated };
});

resolver.define('getPlan', async ({ context, payload }): Promise<PlanRow[]> => {
  const { burst, issueIds } = readRequest(payload, MAX_ISSUES);
  const { issues, steps } = await planFor(projectFrom(context), burst, issueIds);
  const keys = new Map(issues.map((issue) => [issue.id, issue.key]));
  return steps.map((step) => ({ ...step, issueKey: keys.get(step.issueId) ?? step.issueId }));
});

resolver.define('restore', async ({ context, payload }): Promise<IssueResult[]> => {
  const { burst, issueIds } = readRequest(payload, RESTORE_BATCH);
  const { issues, steps, numberFields } = await planFor(projectFrom(context), burst, issueIds);
  const results: IssueResult[] = [];
  for (const issue of issues) {
    const own = steps.filter((step) => step.issueId === issue.id && step.kind === 'restore');
    if (own.length > 0) results.push(await restoreIssue(issue, own, numberFields));
  }
  return results;
});

export const handler = resolver.getDefinitions();
