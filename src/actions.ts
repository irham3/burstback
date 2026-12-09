import { parseBurstId, toBurstId } from './domain/burstId';
import type { Incident, PlanRow, StepKind } from './domain/types';
import { listIncidents, previewRestore, restoreBurst } from './service';

/** Handlers for the Rovo agent and MCP tools. Jira enforces permissions because every call runs as the user. */
interface ActionPayload {
  projectKey?: string;
  burstId?: string;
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
  const incident = incidents.find(
    (candidate) => candidate.startedAt === startedAt && candidate.endedAt === endedAt && candidate.authorId === authorId,
  );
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
    changes: rows.slice(0, PREVIEW_ROWS).map((row) => ({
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
  if (incident.reversesStartedAt !== null) {
    return { restoredFields: 0, message: 'This burst undid an earlier one. Restoring it would bring the mistake back, so use the BurstBack project page if that is really wanted.' };
  }
  const pending = [...new Set(rows.filter((row) => row.kind === 'restore').map((row) => row.issueId))];
  const results = [];
  let handled = 0;
  do {
    results.push(...(await restoreBurst(projectKey, incident, pending.slice(handled, handled + RESTORE_CHUNK))));
    handled += RESTORE_CHUNK;
  } while (handled < Math.min(pending.length, RESTORE_LIMIT) && Date.now() - startedCall < RESTORE_BUDGET_MS);
  return {
    restoredFields: results.reduce((total, result) => total + result.restored, 0),
    failed: results.filter((result) => result.error).map(({ issueKey, error }) => ({ workItem: issueKey, error })),
    workItemsLeft: Math.max(0, pending.length - handled),
  };
}
