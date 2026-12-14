import { parseBurstId, toBurstId } from './domain/burstId';
import type { Incident, PlanRow, StepKind } from './domain/types';
import { listIncidents, previewRestore, restoreBurst } from './service';

/** Handlers for the Rovo agent and MCP tools. Jira enforces permissions because every call runs as the user. */
interface ActionPayload {
  projectKey?: string;
  burstId?: string;
  fields?: string;
  skip?: number | string;
  includeUndo?: boolean | string;
  context?: { jira?: { projectKey?: string } };
}

// One confirmation in Rovo covers one call, so a call restores as much as it safely can: chunks sized
// for Jira's rate limits, and no new chunk once the function is close to its time limit.
const RESTORE_CHUNK = 10;
const RESTORE_LIMIT = 50;
const RESTORE_BUDGET_MS = 12_000;
const PREVIEW_ROWS = 50;
const VALUE_LENGTH = 120;

function projectFrom(payload: ActionPayload): string {
  const key = payload.projectKey ?? payload.context?.jira?.projectKey;
  if (!key) throw new Error('Which Jira project? Give its key.');
  return key.trim().toUpperCase();
}

const clip = (text: string | null) => (text && text.length > VALUE_LENGTH ? `${text.slice(0, VALUE_LENGTH)}…` : text);

async function findBurst(payload: ActionPayload) {
  const projectKey = projectFrom(payload);
  const { startedAt, endedAt, authorId } = parseBurstId(payload.burstId);
  const { incidents } = await listIncidents(projectKey);
  // The end can move when a late workflow change joins the burst, so an exact match is preferred, not required.
  const started = incidents.filter((candidate) => candidate.startedAt === startedAt && candidate.authorId === authorId);
  const incident = started.find((candidate) => candidate.endedAt === endedAt) ?? started[0];
  if (!incident) throw new Error('That burst is not in the last 7 days of this project. List the bursts again.');
  const rows = await previewRestore(projectKey, incident, incident.issueIds);
  return { projectKey, incident, rows };
}

const countOf = (rows: PlanRow[], kind: StepKind) => rows.filter((row) => row.kind === kind).length;

const summarise = (incident: Incident) => ({
  burstId: toBurstId(incident),
  startedAt: new Date(incident.startedAt).toISOString(),
  changedBy: incident.authorName,
  workItems: incident.issueIds.length,
  fields: incident.fieldNames,
  // An undo's own state reads "open" (its writes could be reversed), which the agent repeats as "not restored yet".
  ...(incident.reversesStartedAt === null
    ? { status: incident.state }
    : { status: 'undo', undoOfBurstStartedAt: new Date(incident.reversesStartedAt).toISOString() }),
});

export async function listBursts(payload: ActionPayload) {
  const { incidents, days, truncated } = await listIncidents(projectFrom(payload));
  return { days, onlyMostRecentItemsChecked: truncated, bursts: incidents.map(summarise) };
}

export async function previewBurst(payload: ActionPayload) {
  const { incident, rows } = await findBurst(payload);
  return {
    ...summarise(incident),
    willRestore: countOf(rows, 'restore'),
    keptBecauseEditedLater: countOf(rows, 'kept'),
    alreadyBack: countOf(rows, 'already'),
    needsManualFix: countOf(rows, 'manual'),
    // What will not be restored comes first, so it is never among the rows cut off.
    changes: [...rows].sort((a, b) => Number(a.kind === 'restore') - Number(b.kind === 'restore')).slice(0, PREVIEW_ROWS).map((row) => ({
      workItem: row.issueKey,
      field: row.change.fieldName,
      before: clip(row.change.fromText),
      burstSetTo: clip(row.change.toText),
      plan: row.kind,
      ...(row.laterEdit && { valueNow: clip(row.laterEdit.toText), editedLaterBy: row.laterEdit.authorName }),
    })),
    changesNotShown: Math.max(0, rows.length - PREVIEW_ROWS),
  };
}

export async function restoreBurstBatch(payload: ActionPayload) {
  const startedCall = Date.now();
  const { projectKey, incident, rows } = await findBurst(payload);
  if (incident.reversesStartedAt !== null && String(payload.includeUndo) !== 'true') {
    return { restoredFields: 0, message: 'This burst reversed an earlier one, so restoring it brings the earlier changes back. Call again with includeUndo only if the user wants exactly that.' };
  }
  const only = wantedFields(payload, rows);
  const skip = Math.max(0, Math.trunc(Number(payload.skip) || 0));
  const restorable = rows.filter((row) => row.kind === 'restore' && (!only || only.has(row.change.fieldId)));
  const pending = [...new Set(restorable.map((row) => row.issueId))].slice(skip);
  if (pending.length === 0) return { restoredFields: 0, failed: [], workItemsLeft: 0, message: 'Nothing left to restore.' };
  const results = [];
  let handled = 0;
  do {
    results.push(...(await restoreBurst(projectKey, incident, incident.issueIds, pending.slice(handled, handled + RESTORE_CHUNK), only)));
    handled += RESTORE_CHUNK;
  } while (handled < Math.min(pending.length, RESTORE_LIMIT) && Date.now() - startedCall < RESTORE_BUDGET_MS);
  const failed = results.filter((result) => result.error);
  return {
    restoredFields: results.reduce((total, result) => total + result.restored, 0),
    failed: failed.map(({ issueKey, error }) => ({ workItem: issueKey, error })),
    workItemsLeft: Math.max(0, pending.length - handled),
    // Restored items drop out of the next plan; only the failed ones stay at its head.
    nextSkip: skip + failed.length,
  };
}

/** Turns the field names a person used into field ids, refusing a name the burst does not have. */
function wantedFields(payload: ActionPayload, rows: PlanRow[]): Set<string> | undefined {
  const asked = (payload.fields ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (asked.length === 0) return undefined;
  const wanted = new Set<string>();
  for (const name of asked) {
    const matches = rows.filter(({ change }) => [change.fieldName, change.fieldId].some((own) => own.toLowerCase() === name));
    if (matches.length === 0) throw new Error(`This burst has no field called "${name}".`);
    for (const row of matches) wanted.add(row.change.fieldId);
  }
  return wanted;
}
