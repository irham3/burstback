import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectBursts } from '../src/domain/bursts.ts';
import { analyse, buildRestorePlan, reverses, stateOf } from '../src/domain/plan.ts';
import type { FieldChange, HistoryEntry } from '../src/domain/types.ts';
import { parseBurstId, toBurstId } from '../src/domain/burstId.ts';
import { toFieldChanges, changesData } from '../src/domain/history.ts';
import { restoreAction } from '../src/domain/values.ts';

const change = (fieldId: string, from: string | null, to: string | null): FieldChange => ({
  fieldId,
  fieldName: fieldId,
  from,
  fromText: from,
  to,
  toText: to,
});

let nextId = 0;
const entry = (issueId: string, authorId: string, at: number, item: FieldChange): HistoryEntry => ({
  id: String(nextId++),
  issueId,
  authorId,
  authorName: authorId,
  at,
  items: [item],
});

const bulkEdit = ['1', '2', '3', '4', '5'].map((issueId, index) =>
  entry(issueId, 'bot', 1_000 + index * 100, change('priority', '3', '1')),
);

test('a fast run over many work items is a burst, slow edits are not', () => {
  const slow = ['1', '2', '3', '4', '5'].map((issueId, index) =>
    entry(issueId, 'ana', index * 600_000, change('summary', 'a', 'b')),
  );
  const bursts = detectBursts([...slow, ...bulkEdit]);
  assert.equal(bursts.length, 1);
  assert.deepEqual([bursts[0].authorId, bursts[0].startedAt, bursts[0].endedAt], ['bot', 1_000, 1_400]);
});

test('an undo made right after a burst is listed on its own', () => {
  const undo = bulkEdit.map((original) => entry(original.issueId, 'bot', original.at + 2_000, change('priority', '1', '3')));
  const bursts = detectBursts([...bulkEdit, ...undo]);
  assert.deepEqual(bursts.map((burst) => [burst.startedAt, burst.endedAt]), [[3_000, 3_400], [1_000, 1_400]]);
});

test('restores untouched fields and leaves later edits alone', () => {
  const history = [
    ...bulkEdit,
    entry('2', 'ana', 5_000, change('priority', '1', '2')),
    entry('3', 'ana', 5_000, change('priority', '1', '3')),
    // The bulk editor corrects one item by hand before the burst has gone quiet.
    entry('5', 'bot', 1_450, change('priority', '1', '4')),
    // Edited while the burst was still running.
    entry('4', 'ana', 1_350, change('priority', '1', '2')),
  ];
  const plan = buildRestorePlan(detectBursts(history)[0], history, { canEdit: (item) => item.fieldId !== 'status' });
  const kinds = Object.fromEntries(plan.map((step) => [step.issueId, step.kind]));
  assert.deepEqual(kinds, { 1: 'restore', 2: 'kept', 3: 'already', 4: 'kept', 5: 'kept' });
  assert.equal(plan.find((step) => step.issueId === '5')?.laterEdit?.toText, '4');
});

test('tells a restored burst from an open one and recognises its undo', () => {
  const undo = ['1', '2', '3', '4', '5'].map((issueId, index) =>
    entry(issueId, 'bot', 900_000 + index * 100, change('priority', '1', '3')),
  );
  const plan = (entries: HistoryEntry[], index: number) => buildRestorePlan(detectBursts(entries)[index], entries, { canEdit: () => true });
  assert.equal(stateOf(plan(bulkEdit, 0)), 'open');

  const history = [...bulkEdit, ...undo];
  const [undoPlan, originalPlan] = [plan(history, 0), plan(history, 1)];
  assert.equal(stateOf(originalPlan), 'restored');
  assert.equal(reverses(undoPlan, originalPlan), true);

  // A hand fix made seconds before the undo joins its group; one stray write in ten still counts as an undo.
  const stray = { ...undoPlan[0], issueId: '9' };
  assert.equal(reverses([...undoPlan, ...undoPlan, stray], originalPlan), true);
  assert.equal(reverses([...undoPlan, stray], originalPlan), false);
});

test('picks how each field goes back and refuses what it cannot restore', () => {
  const numbers = new Map([['customfield_1', 'number' as const], ['customfield_2', 'sprint' as const]]);
  const action = (fieldId: string, from: string | null) => restoreAction(change(fieldId, from, 'x'), numbers);
  assert.deepEqual(action('assignee', 'abc'), { via: 'edit', value: { accountId: 'abc' } });
  assert.deepEqual(action('customfield_1', '5'), { via: 'edit', value: 5 });
  assert.deepEqual(action('status', '10001'), { via: 'transition', statusId: '10001' });
  assert.deepEqual(action('description', null), { via: 'wiki', value: null });
  assert.equal(action('resolution', '1'), undefined);
  assert.deepEqual(action('parent', null), { via: 'edit', value: null });
  assert.deepEqual(action('customfield_2', '5100, 5206'), { via: 'edit', value: 5206 });
  // From the backlog, with only a closed sprint behind it, into a new one.
  assert.deepEqual(restoreAction(change('customfield_2', '5100', '5100, 5206'), numbers), { via: 'edit', value: null });
});

test('round-trips a burst id and rejects anything else', () => {
  const ref = { authorId: '712020:ab-cd', startedAt: 1, endedAt: 2 };
  assert.deepEqual(parseBurstId(toBurstId(ref)), ref);
  assert.throws(() => parseBurstId('DEMO-1'));
});

test('reads a field emptied by Jira as empty, not as an inherited method', () => {
  const [cleared] = toFieldChanges([{ field: 'resolution', from: '1', fromString: 'Done' }]);
  assert.equal(cleared.to, null);
  assert.equal(cleared.toText, null);
});

test('an edit with no author after a burst still keeps the field, and never forms a burst itself', () => {
  const burst = detectBursts(bulkEdit)[0];
  const system = entry('1', '', 5_000, change('priority', '1', '2'));
  const steps = buildRestorePlan(burst, [...bulkEdit, system], { canEdit: () => true });
  assert.equal(steps.find((step) => step.issueId === '1')?.kind, 'kept');
  const systemRun = ['1', '2', '3', '4', '5'].map((issueId, index) => entry(issueId, '', 9_000 + index, change('labels', 'a', 'b')));
  assert.equal(detectBursts(systemRun).length, 0);
});

test('a field listed twice in one change is not read as a later edit', () => {
  const twice: HistoryEntry = {
    ...entry('9', 'bot', 1_200, change('components', 'x', null)),
    items: [change('components', 'x', null), change('components', 'y', null)],
  };
  const steps = buildRestorePlan(detectBursts(bulkEdit)[0], [...bulkEdit, twice], { canEdit: () => true });
  assert.equal(steps.find((step) => step.issueId === '9')?.kind, 'restore');
});

const ids = ['1', '2', '3', '4', '5'];
const pass = (at: number, item: FieldChange) => ids.map((issueId, index) => entry(issueId, 'bot', at + index * 100, item));
const analysed = (history: HistoryEntry[]) => analyse(detectBursts(history), history, () => true);

test('a mistake repeated after a restore is not labelled an undo', () => {
  const bad = change('priority', '3', '1');
  const history = [...pass(1_000, bad), ...pass(200_000, change('priority', '1', '3')), ...pass(400_000, bad)];
  const [repeat, undo, first] = analysed(history);
  assert.equal(undo.reversesStartedAt, first.burst.startedAt);
  assert.equal(repeat.reversesStartedAt, null);
  assert.equal(stateOf(repeat.steps), 'open');
});

test('after the second run of a loop is restored, the first run can be restored too', () => {
  const history = [...pass(1_000, change('priority', '3', '2')), ...pass(200_000, change('priority', '2', '1'))];
  assert.equal(stateOf(analysed(history)[1].steps), 'superseded');
  const restored = [...history, ...pass(400_000, change('priority', '1', '2'))];
  assert.equal(stateOf(analysed(restored)[2].steps), 'open');
});

test('two edits racing on the same old value still read as restored once one of them is undone', () => {
  const bad = change('priority', '3', '1');
  const history = [...pass(1_000, bad), ...pass(5_000, bad), ...pass(200_000, change('priority', '1', '3'))];
  // Newest first: the undo, then the two racing edits.
  assert.deepEqual(
    analysed(history).map((found) => stateOf(found.steps)),
    ['open', 'restored', 'restored'],
  );
});

test('puts components back one by one and leaves a later addition alone', () => {
  const swapped = toFieldChanges([
    { field: 'Component', fieldId: 'components', from: '1', fromString: 'Checkout' },
    { field: 'Component', fieldId: 'components', to: '2', toString: 'Search' },
  ]);
  const history: HistoryEntry[] = pass(1_000, swapped[0]).map((own) => ({ ...own, items: swapped }));
  const addedLater = toFieldChanges([{ field: 'Component', fieldId: 'components', to: '3', toString: 'Cart' }]);
  history.push({ ...entry('1', 'ana', 90_000, addedLater[0]), items: addedLater });
  const [{ steps }] = analysed(history);
  assert.deepEqual(restoreAction(steps[0].change, new Map()), {
    via: 'update',
    operations: [{ remove: { id: '2' } }, { add: { id: '1' } }],
  });
});

test('ignores rank moves and parent echoes, and names the parent field the way Jira can edit it', () => {
  const changes = toFieldChanges([
    { field: 'Rank', fieldId: 'customfield_9', from: '', to: '' },
    { field: 'Task', fieldId: 'child', from: '12', fromString: 'DEMO-3' },
    { field: 'IssueParentAssociation', from: '10', fromString: 'DEMO-1', to: '11', toString: 'DEMO-2' },
  ]);
  assert.deepEqual(changes.map((item) => item.fieldId), ['parent']);
});

test('shows a date as the date, not as the midnight timestamp Jira writes', () => {
  const [change] = toFieldChanges([
    { field: 'duedate', fieldId: 'duedate', from: '2026-12-24', fromString: '2026-12-24 00:00:00.0' },
  ]);
  assert.equal(change.fromText, '2026-12-24');
});

test('sees a long text field change although Jira gives it empty strings for ids', () => {
  const [change] = toFieldChanges([
    { field: 'Next Steps', fieldId: 'customfield_10190', from: '', fromString: 'call back', to: '', toString: 'wiped' },
  ]);
  assert.equal(change.from, null);
  assert.equal(change.to, null);
});

test('compares chosen options and labels whatever order Jira lists them in', () => {
  const [options, labels] = toFieldChanges([
    { field: 'Teams', fieldId: 'customfield_1', from: '[12, 11]', fromString: 'B,A', to: '[13]', toString: 'C' },
    { field: 'labels', fromString: 'web shop', toString: 'shop web' },
  ]);
  assert.equal(options.from, '[11, 12]');
  assert.equal(labels.fromText, labels.toText);
});

test('an update without field changes is not part of a burst', () => {
  assert.equal(changesData(undefined), false);
  assert.equal(changesData([]), false);
  assert.equal(changesData([{ field: 'Rank' }]), false);
  assert.equal(changesData([{ field: 'priority', fieldId: 'priority', from: '3', to: '1' }]), true);
});

test('names the fields of Jira the way people see them', () => {
  const [due, custom] = toFieldChanges([
    { field: 'duedate', fieldId: 'duedate', to: '2026-12-31' },
    { field: 'Vendor', fieldId: 'customfield_10072', toString: 'Acme' },
  ]);
  assert.equal(due.fieldName, 'Due date');
  assert.equal(custom.fieldName, 'Vendor');
});
