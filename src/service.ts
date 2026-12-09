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
import { restoreAction } from './domain/values';
import {
  editDescription,
  editIssue,
  fetchHistory,
  findByIds,
  findNumberFields,
  findRecentlyUpdated,
  transitionTo,
} from './jira/client';

const DAYS = 7;

const canRestoreWith = (numberFields: Set<string>) => (change: RestoreStep['change']) =>
  restoreAction(change, numberFields) !== undefined;

/** Adds to each burst what is left to restore and whether it was itself the undoing of an earlier one. */
function describe(bursts: Burst[], history: HistoryEntry[], numberFields: Set<string>): Incident[] {
  const planned = bursts.map((burst) => ({ burst, steps: buildRestorePlan(burst, history, canRestoreWith(numberFields)) }));
  return planned
    .filter(({ steps }) => steps.length > 0)
    .map(({ burst, steps }) => {
      const undone = planned.find((other) => other.burst.startedAt < burst.startedAt && reverses(steps, other.steps));
      return { ...burst, state: stateOf(steps), reversesStartedAt: undone?.burst.startedAt ?? null };
    });
}

export async function listIncidents(projectKey: string): Promise<IncidentList> {
  const { issues, truncated } = await findRecentlyUpdated(projectKey, DAYS);
  const since = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const [history, numberFields] = await Promise.all([
    fetchHistory(issues.map((issue) => issue.id), since),
    findNumberFields(),
  ]);
  return { incidents: describe(detectBursts(history), history, numberFields), days: DAYS, truncated };
}

/** Always rebuilt from Jira's current history, so an edit made while a preview was open is respected. */
async function planFor(projectKey: string, burst: BurstRef, issueIds: string[]) {
  const issues = await findByIds(projectKey, issueIds);
  const [history, numberFields] = await Promise.all([
    fetchHistory(issues.map((issue) => issue.id), burst.startedAt),
    findNumberFields(),
  ]);
  return { issues, steps: buildRestorePlan(burst, history, canRestoreWith(numberFields)), numberFields };
}

export async function previewRestore(projectKey: string, burst: BurstRef, issueIds: string[]): Promise<PlanRow[]> {
  const { issues, steps } = await planFor(projectKey, burst, issueIds);
  const keys = new Map(issues.map((issue) => [issue.id, issue.key]));
  return steps
    .map((step) => ({ ...step, issueKey: keys.get(step.issueId) ?? step.issueId }))
    .sort((a, b) => a.issueKey.localeCompare(b.issueKey, 'en', { numeric: true }));
}

async function restoreIssue(issue: IssueRef, steps: RestoreStep[], numberFields: Set<string>): Promise<IssueResult> {
  const fields: Record<string, unknown> = {};
  const writes: { count: number; run: () => Promise<string | null> }[] = [];
  for (const { change } of steps) {
    const action = restoreAction(change, numberFields);
    if (action?.via === 'edit') fields[change.fieldId] = action.value;
    // Status goes first: some workflows lock fields in the status the burst moved the item into.
    if (action?.via === 'transition') writes.unshift({ count: 1, run: () => transitionTo(issue.id, action.statusId) });
    if (action?.via === 'wiki') writes.push({ count: 1, run: () => editDescription(issue.id, action.value) });
  }
  const fieldCount = Object.keys(fields).length;
  if (fieldCount > 0) writes.push({ count: fieldCount, run: () => editIssue(issue.id, fields) });

  let restored = 0;
  const errors: string[] = [];
  for (const write of writes) {
    const error = await write.run();
    if (!error) restored += write.count;
    else if (write.count > 1) {
      const retried = await editOneByOne(issue.id, fields);
      restored += retried.restored;
      errors.push(...retried.errors);
    } else errors.push(error);
  }
  return { issueKey: issue.key, restored, error: errors.join(' ') || null };
}

/** Jira refuses a whole edit when one field is refused, so the fields are retried apart to restore the rest. */
async function editOneByOne(issueId: string, fields: Record<string, unknown>) {
  let restored = 0;
  const errors: string[] = [];
  for (const [fieldId, value] of Object.entries(fields)) {
    const error = await editIssue(issueId, { [fieldId]: value });
    if (error) errors.push(error);
    else restored += 1;
  }
  return { restored, errors };
}

export async function restoreBurst(projectKey: string, burst: BurstRef, issueIds: string[]): Promise<IssueResult[]> {
  const { issues, steps, numberFields } = await planFor(projectKey, burst, issueIds);
  const work = issues
    .map((issue) => ({ issue, own: steps.filter((step) => step.issueId === issue.id && step.kind === 'restore') }))
    .filter(({ own }) => own.length > 0);
  // Work items are written side by side; the caller keeps each batch small enough for Jira's rate limits.
  return Promise.all(work.map(({ issue, own }) => restoreIssue(issue, own, numberFields)));
}
