import type { BurstRef, BurstState, FieldChange, HistoryEntry, RestoreStep } from './types';

interface Touch {
  entry: HistoryEntry;
  change: FieldChange;
}

const inBurst = (entry: HistoryEntry, burst: BurstRef): boolean =>
  entry.authorId === burst.authorId && entry.at >= burst.startedAt && entry.at <= burst.endedAt;

const valueBefore = (change: FieldChange): string => change.from ?? change.fromText ?? '';
const valueAfter = (change: FieldChange): string => change.to ?? change.toText ?? '';

function planField(touches: Touch[], burst: BurstRef, canEdit: (change: FieldChange) => boolean): RestoreStep | null {
  // The burst writes a field once. A second write, even by the same author seconds later, is a correction.
  const written = touches.findIndex((touch) => inBurst(touch.entry, burst));
  if (written === -1) return null;

  const { entry, change } = touches[written];
  if (valueBefore(change) === valueAfter(change)) return null;

  // One change can list a field several times (a value per component or version); only another change counts as later.
  const later = touches.slice(written + 1).filter((touch) => touch.entry.id !== entry.id).pop();
  let kind: RestoreStep['kind'] = canEdit(change) ? 'restore' : 'manual';
  if (later) kind = valueAfter(later.change) === valueBefore(change) ? 'already' : 'kept';

  return {
    issueId: entry.issueId,
    kind,
    change,
    laterEdit: kind === 'kept' && later ? { authorName: later.entry.authorName, toText: later.change.toText } : null,
  };
}

/**
 * Works out, field by field, what putting a burst back would do. A field that was touched again after
 * the burst is never overwritten.
 */
export function buildRestorePlan(
  burst: BurstRef,
  history: HistoryEntry[],
  canEdit: (change: FieldChange) => boolean,
): RestoreStep[] {
  const touchesByField = new Map<string, Touch[]>();
  for (const entry of [...history].sort((a, b) => a.at - b.at)) {
    for (const change of entry.items) {
      const key = `${entry.issueId}:${change.fieldId}`;
      const touches = touchesByField.get(key);
      if (touches) touches.push({ entry, change });
      else touchesByField.set(key, [{ entry, change }]);
    }
  }
  const steps = [...touchesByField.values()]
    .map((touches) => planField(touches, burst, canEdit))
    .filter((step): step is RestoreStep => step !== null);
  return followStatus(steps);
}

/** Resolution cannot be edited, but the workflow clears it when the status goes back. */
function followStatus(steps: RestoreStep[]): RestoreStep[] {
  const moving = new Set(
    steps.filter((step) => step.kind === 'restore' && step.change.fieldId === 'status').map((step) => step.issueId),
  );
  return steps.map((step) =>
    step.kind === 'manual' && step.change.fieldId === 'resolution' && !valueBefore(step.change) && moving.has(step.issueId)
      ? { ...step, kind: 'follows' }
      : step,
  );
}

export function stateOf(steps: RestoreStep[]): BurstState {
  const count = (kind: RestoreStep['kind']) => steps.filter((step) => step.kind === kind).length;
  const back = count('already');
  if (count('restore') + count('manual') === 0) return back > 0 ? 'restored' : 'superseded';
  if (back > 0) return 'partly';
  return count('restore') > 0 ? 'open' : 'manual';
}

const mirrors = (step: RestoreStep, other: RestoreStep): boolean =>
  step.issueId === other.issueId &&
  step.change.fieldId === other.change.fieldId &&
  valueBefore(step.change) === valueAfter(other.change) &&
  valueAfter(step.change) === valueBefore(other.change);

/**
 * True when nearly every write in `steps` takes a field in `earlier` back to where it was. A few hand edits made
 * within a minute of the undo land in the same group, so a strict "every write" would miss a real undo.
 */
export function reverses(steps: RestoreStep[], earlier: RestoreStep[]): boolean {
  const mirrored = steps.filter((step) => earlier.some((other) => mirrors(step, other))).length;
  return steps.length > 0 && mirrored * 10 >= steps.length * 9;
}
