import { detectBursts } from './domain/bursts';
import { analyse, buildRestorePlan, stateOf, type AnalysedBurst } from './domain/plan';
import type { BurstRef, HistoryEntry, Incident, IncidentList, IssueRef, IssueResult, PlanRow, RestoreStep } from './domain/types';
import { restoreAction, type FieldKind, type RestoreAction } from './domain/values';
import { editIssue, editRichText, fetchHistory, findByIds, findFieldKinds, findRecentlyUpdated, RATE_LIMITED, transitionTo } from './jira/client';
import { markRestoring, unmarkRestoring } from './restoreMarker';

const DAYS = 7;
const listedSince = () => Date.now() - DAYS * 24 * 60 * 60 * 1000;

const canEditWith = (kinds: Map<string, FieldKind>) => (change: RestoreStep['change']) =>
  restoreAction(change, kinds) !== undefined;

function analyseHistory(history: HistoryEntry[], kinds: Map<string, FieldKind>): AnalysedBurst[] {
  return analyse(detectBursts(history), history, canEditWith(kinds));
}

export async function listIncidents(projectKey: string): Promise<IncidentList> {
  const { issues, truncated } = await findRecentlyUpdated(projectKey, DAYS);
  const [history, kinds] = await Promise.all([fetchHistory(issues.map((issue) => issue.id), listedSince()), findFieldKinds()]);
  const incidents: Incident[] = analyseHistory(history, kinds)
    .filter(({ steps }) => steps.length > 0)
    .map(({ burst, steps, reversesStartedAt }) => ({ ...burst, state: stateOf(steps), reversesStartedAt }));
  return { incidents, days: DAYS, truncated };
}

/**
 * Always rebuilt from Jira's current history, so an edit made while a preview was open is respected.
 * `issueIds` must be every work item of the burst: a part of them is not recognised as the same burst.
 */
async function planFor(projectKey: string, burst: BurstRef, issueIds: string[]) {
  const issues = await findByIds(projectKey, issueIds);
  // The list groups 7 days of history. Reading less here could group a later burst into this one.
  const [history, kinds] = await Promise.all([
    fetchHistory(issues.map((issue) => issue.id), Math.min(burst.startedAt, listedSince())),
    findFieldKinds(),
  ]);
  const own = analyseHistory(history, kinds).find(
    (candidate) => candidate.burst.authorId === burst.authorId && candidate.burst.startedAt === burst.startedAt,
  );
  // Work items deleted since can leave too few to detect; the author and time window still identify the changes.
  const steps = own?.steps ?? buildRestorePlan(burst, history, { canEdit: canEditWith(kinds) });
  return { issues, steps, kinds };
}

export async function previewRestore(projectKey: string, burst: BurstRef, issueIds: string[]): Promise<PlanRow[]> {
  const { issues, steps } = await planFor(projectKey, burst, issueIds);
  const keys = new Map(issues.map((issue) => [issue.id, issue.key]));
  return steps
    .map((step) => ({ ...step, issueKey: keys.get(step.issueId) ?? step.issueId }))
    .sort((a, b) => a.issueKey.localeCompare(b.issueKey, 'en', { numeric: true }));
}

interface Write {
  fieldId: string;
  action: RestoreAction;
}

const editBody = (writes: Write[]) => ({
  fields: Object.fromEntries(writes.flatMap(({ fieldId, action }) => (action.via === 'edit' ? [[fieldId, action.value]] : []))),
  update: Object.fromEntries(
    writes.flatMap(({ fieldId, action }) => (action.via === 'update' ? [[fieldId, action.operations]] : [])),
  ),
});

function send(issueId: string, { fieldId, action }: Write): Promise<string | null> {
  if (action.via === 'transition') return transitionTo(issueId, action.statusId);
  if (action.via === 'wiki') return editRichText(issueId, fieldId, action.value);
  return editIssue(issueId, editBody([{ fieldId, action }]));
}

async function restoreIssue(issue: IssueRef, steps: RestoreStep[], kinds: Map<string, FieldKind>): Promise<IssueResult> {
  const writes: Write[] = steps.flatMap(({ change }) => {
    const action = restoreAction(change, kinds);
    return action ? [{ fieldId: change.fieldId, action }] : [];
  });
  // Status goes first: some workflows lock fields in the status the burst moved the item into.
  const apart = writes
    .filter(({ action }) => action.via === 'transition' || action.via === 'wiki')
    .sort((a, b) => Number(b.action.via === 'transition') - Number(a.action.via === 'transition'));
  const together = writes.filter((write) => !apart.includes(write));

  let restored = 0;
  const errors: string[] = [];
  const attempt = async (write: Write) => {
    const error = await send(issue.id, write);
    if (error) errors.push(error);
    else restored += 1;
  };
  try {
    await markRestoring(issue.id);
    for (const write of apart) await attempt(write);
    if (together.length > 0) {
      const refused = await editIssue(issue.id, editBody(together));
      if (!refused) restored += together.length;
      // Jira refuses a whole edit when one field is refused, so the fields are retried apart to restore the rest.
      // Writing field by field while Jira is rate limiting would only add calls.
      else if (together.length > 1 && refused !== RATE_LIMITED) for (const write of together) await attempt(write);
      else errors.push(refused);
    }
    if (restored === 0) await unmarkRestoring(issue.id);
  } catch (caught) {
    errors.push(caught instanceof Error ? caught.message : 'Could not reach Jira.');
  }
  return { issueKey: issue.key, restored, error: errors.join(' ') || null };
}

/** Restores the `batch` of the burst's work items; `fieldIds`, when given, limits it to those fields. */
export async function restoreBurst(
  projectKey: string,
  burst: BurstRef,
  issueIds: string[],
  batch: string[],
  fieldIds?: ReadonlySet<string>,
): Promise<IssueResult[]> {
  const { issues, steps, kinds } = await planFor(projectKey, burst, issueIds);
  const wanted = steps.filter((step) => step.kind === 'restore' && (!fieldIds || fieldIds.has(step.change.fieldId)));
  const work = issues
    .filter((issue) => batch.includes(issue.id))
    .map((issue) => ({ issue, own: wanted.filter((step) => step.issueId === issue.id) }))
    .filter(({ own }) => own.length > 0);
  // Work items are written side by side; the caller keeps each batch small enough for Jira's rate limits.
  return Promise.all(work.map(({ issue, own }) => restoreIssue(issue, own, kinds)));
}
