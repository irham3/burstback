import type { Burst, BurstRef, BurstState, FieldChange, HistoryEntry, RestoreStep, ValueRef } from './types';

interface Touch {
  entry: HistoryEntry;
  change: FieldChange;
}

export interface PlanOptions {
  canEdit: (change: FieldChange) => boolean;
  /** History records of the burst. Without them, everything its author wrote in its time window counts. */
  entryIds?: ReadonlySet<string>;
  /** History records of bursts that were later undone, and of those undos. */
  undone?: ReadonlySet<string>;
}

const ids = (values: ValueRef[]): string => values.map((value) => value.id).sort().join(',');
const valueBefore = (change: FieldChange): string => (change.removed ? ids(change.removed) : (change.from ?? change.fromText ?? ''));
const valueAfter = (change: FieldChange): string => (change.added ? ids(change.added) : (change.to ?? change.toText ?? ''));

const swaps = (change: FieldChange, other: FieldChange): boolean =>
  valueBefore(change) === valueAfter(other) && valueAfter(change) === valueBefore(other);

/** Two edits racing each other both record the same old value, so the second one changed nothing. */
const repeats = (change: FieldChange, other: FieldChange): boolean =>
  valueBefore(change) === valueBefore(other) && valueAfter(change) === valueAfter(other);

/** Drops later changes that were themselves undone, such as a second run of a loop that is already restored. */
function standing(written: Touch, later: Touch[], undone: ReadonlySet<string>): Touch[] {
  const kept: Touch[] = [];
  for (const touch of later) {
    const previous = kept[kept.length - 1];
    // Cancelling a repeat with its undo would leave the first write looking as if it still stood.
    const cancels =
      previous &&
      undone.has(previous.entry.id) &&
      undone.has(touch.entry.id) &&
      swaps(previous.change, touch.change) &&
      !repeats(previous.change, (kept[kept.length - 2] ?? written).change);
    if (cancels) kept.pop();
    else kept.push(touch);
  }
  return kept;
}

function step(
  entry: HistoryEntry,
  change: FieldChange,
  kind: RestoreStep['kind'],
  later: Touch | undefined,
  laterText: string | null,
): RestoreStep {
  const laterEdit = kind === 'kept' && later ? { authorName: later.entry.authorName, toText: laterText } : null;
  return { issueId: entry.issueId, kind, change, laterEdit };
}

const listed = (values: ValueRef[]): string | null => values.map((value) => value.name).join(', ') || null;

/** Works value by value, so a component or version added by somebody else afterwards is never touched. */
function planValues({ entry, change }: Touch, later: Touch[], canEdit: PlanOptions['canEdit']): RestoreStep {
  const open = { added: [] as ValueRef[], removed: [] as ValueRef[] };
  let overriding: Touch | undefined;
  let back = 0;
  for (const side of ['added', 'removed'] as const) {
    for (const value of change[side] ?? []) {
      const has = (list: ValueRef[] | undefined) => list?.some((other) => other.id === value.id) ?? false;
      const last = later.filter((touch) => has(touch.change.added) || has(touch.change.removed)).pop();
      if (!last) open[side].push(value);
      else if (has(side === 'added' ? last.change.removed : last.change.added)) back += 1;
      else overriding = last;
    }
  }
  const left = open.added.length + open.removed.length;
  if (left > 0) {
    const rest = { ...change, ...open, toText: listed(open.added), fromText: listed(open.removed) };
    return step(entry, rest, canEdit(rest) ? 'restore' : 'manual', undefined, null);
  }
  const kind = overriding || back === 0 ? 'kept' : 'already';
  return step(entry, change, kind, overriding, overriding?.change.toText ?? null);
}

function planField(touches: Touch[], burst: BurstRef, options: PlanOptions): RestoreStep | null {
  const { canEdit, entryIds, undone = new Set<string>() } = options;
  const inBurst = ({ entry }: Touch) =>
    entryIds
      ? entryIds.has(entry.id)
      : entry.authorId === burst.authorId && entry.at >= burst.startedAt && entry.at <= burst.endedAt;
  // The burst writes a field once. A second write, even by the same author seconds later, is a correction.
  const written = touches.findIndex(inBurst);
  if (written === -1) return null;

  const { entry, change } = touches[written];
  if (valueBefore(change) === valueAfter(change)) return null;

  // One change can list a field several times (a value per component or version); only another change counts as later.
  const later = standing(
    touches[written],
    touches.slice(written + 1).filter((touch) => touch.entry.id !== entry.id),
    undone,
  );
  if (change.added) return planValues(touches[written], later, canEdit);

  const last = later[later.length - 1];
  let kind: RestoreStep['kind'] = canEdit(change) ? 'restore' : 'manual';
  if (last) kind = valueAfter(last.change) === valueBefore(change) ? 'already' : 'kept';
  return step(entry, change, kind, last, last?.change.toText ?? null);
}

/**
 * Works out, field by field, what putting a burst back would do. A field that was touched again after
 * the burst is never overwritten.
 */
export function buildRestorePlan(burst: BurstRef, history: HistoryEntry[], options: PlanOptions): RestoreStep[] {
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
    .map((touches) => planField(touches, burst, options))
    .filter((planned): planned is RestoreStep => planned !== null);
  return followStatus(steps);
}

/** Resolution cannot be edited, but the workflow normally clears it when the status goes back. */
function followStatus(steps: RestoreStep[]): RestoreStep[] {
  const moving = new Set(
    steps.filter((planned) => planned.kind === 'restore' && planned.change.fieldId === 'status').map((planned) => planned.issueId),
  );
  return steps.map((planned) =>
    planned.kind === 'manual' && planned.change.fieldId === 'resolution' && !valueBefore(planned.change) && moving.has(planned.issueId)
      ? { ...planned, kind: 'follows' }
      : planned,
  );
}

export function stateOf(steps: RestoreStep[]): BurstState {
  const count = (kind: RestoreStep['kind']) => steps.filter((planned) => planned.kind === kind).length;
  const back = count('already');
  if (count('restore') + count('manual') === 0) return back > 0 ? 'restored' : 'superseded';
  if (back > 0) return 'partly';
  return count('restore') > 0 ? 'open' : 'manual';
}

const mirrors = (planned: RestoreStep, other: RestoreStep): boolean =>
  planned.issueId === other.issueId && planned.change.fieldId === other.change.fieldId && swaps(planned.change, other.change);

/**
 * True when nearly every write in `steps` takes a field in `earlier` back to where it was. A few hand edits made
 * within a minute of the undo land in the same group, so a strict "every write" would miss a real undo.
 */
export function reverses(steps: RestoreStep[], earlier: RestoreStep[]): boolean {
  const mirrored = steps.filter((planned) => earlier.some((other) => mirrors(planned, other))).length;
  return steps.length > 0 && mirrored * 10 >= steps.length * 9;
}

export interface AnalysedBurst {
  burst: Burst;
  steps: RestoreStep[];
  /** Start time of the burst this one undid, or null. */
  reversesStartedAt: number | null;
}

/** Plans every burst, knowing which ones undid which. */
export function analyse(bursts: Burst[], history: HistoryEntry[], canEdit: PlanOptions['canEdit']): AnalysedBurst[] {
  const planOf = (burst: Burst, undone?: ReadonlySet<string>) =>
    buildRestorePlan(burst, history, { canEdit, undone, entryIds: new Set(burst.entryIds) });

  const oldestFirst = [...bursts].sort((a, b) => a.startedAt - b.startedAt).map((burst) => ({ burst, steps: planOf(burst) }));
  const undoes = new Map<Burst, Burst>();
  for (const [index, { burst, steps }] of oldestFirst.entries()) {
    // Repeating a mistake after restoring it mirrors the restore, but it is not an undo of the undo.
    const target = oldestFirst
      .slice(0, index)
      .reverse()
      .find((earlier) => !undoes.has(earlier.burst) && reverses(steps, earlier.steps));
    if (target) undoes.set(burst, target.burst);
  }
  const undone = new Set([...undoes].flatMap(([undo, target]) => [...undo.entryIds, ...target.entryIds]));
  return bursts.map((burst) => ({
    burst,
    steps: planOf(burst, undone),
    reversesStartedAt: undoes.get(burst)?.startedAt ?? null,
  }));
}
