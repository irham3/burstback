import type { FieldChange, ValueRef } from './types';

export interface RawHistoryItem {
  field: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: unknown;
}

/** Jira's history names its own fields in lower case or by their id; these are the names people see. */
const DISPLAY_NAMES: Record<string, string> = {
  assignee: 'Assignee',
  description: 'Description',
  duedate: 'Due date',
  environment: 'Environment',
  labels: 'Labels',
  priority: 'Priority',
  reporter: 'Reporter',
  resolution: 'Resolution',
  status: 'Status',
  summary: 'Summary',
  timeestimate: 'Remaining estimate',
  timeoriginalestimate: 'Original estimate',
};

/** Fields Jira records as one item per value added or removed. */
const MULTI_VALUE = new Set(['components', 'fixVersions', 'versions']);

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Jira writes a date's text as a midnight timestamp; the id beside it is the date itself. */
const label = (id: string | null, value: string | null): string | null =>
  id && value === `${id} 00:00:00.0` ? id : value;

/**
 * Several chosen options, or several labels, are a set. Jira lists them in whatever order they were written,
 * so they are put in one order to compare equal.
 */
const sortedIds = (id: string): string => (/^\[.*\]$/.test(id) ? `[${id.slice(1, -1).split(', ').sort().join(', ')}]` : id);
const sortedLabels = (value: string | null): string | null => value && value.split(' ').sort().join(' ');

/**
 * Jira leaves empty values out of the response. For `toString` that exposes the method every
 * object inherits, so only a real string counts.
 */
function toFieldChange(item: RawHistoryItem): FieldChange {
  const isParent = item.field === 'IssueParentAssociation';
  // Long text fields come with empty strings for ids, which must not be mistaken for two equal values.
  const from = item.from ? sortedIds(item.from) : null;
  const to = item.to ? sortedIds(item.to) : null;
  const order = item.field === 'labels' ? sortedLabels : (value: string | null) => value;
  const fieldId = isParent ? 'parent' : (item.fieldId ?? item.field);
  return {
    fieldId,
    fieldName: isParent ? 'Parent' : (DISPLAY_NAMES[fieldId] ?? item.field),
    from,
    fromText: order(label(from, item.fromString ?? null)),
    to,
    toText: order(label(to, text(item.toString))),
  };
}

const names = (values: ValueRef[]): string | null => values.map((value) => value.name).join(', ') || null;

function toMultiValueChange(items: FieldChange[]): FieldChange {
  const added = items.flatMap((item) => (item.to ? [{ id: item.to, name: item.toText ?? item.to }] : []));
  const removed = items.flatMap((item) => (item.from ? [{ id: item.from, name: item.fromText ?? item.from }] : []));
  return { ...items[0], from: null, to: null, fromText: names(removed), toText: names(added), added, removed };
}

/**
 * Not data of their own: a rank move is ordering, and a child item is the parent's mirror of a work item
 * changing its parent.
 */
const isEcho = (item: RawHistoryItem): boolean => item.field === 'Rank' || item.fieldId === 'child';

/** Whether an update changed data. Creating a work item, for one, sends an update without any field. */
export const changesData = (items: RawHistoryItem[] | undefined): boolean => !!items?.some((item) => !isEcho(item));

/** The field changes of one history record, one per field, without echoes. */
export function toFieldChanges(items: RawHistoryItem[]): FieldChange[] {
  const changes = items.filter((item) => !isEcho(item)).map(toFieldChange);
  const grouped = new Map<string, FieldChange[]>();
  for (const change of changes) {
    if (!MULTI_VALUE.has(change.fieldId)) continue;
    const own = grouped.get(change.fieldId);
    if (own) own.push(change);
    else grouped.set(change.fieldId, [change]);
  }
  return [...changes.filter((change) => !MULTI_VALUE.has(change.fieldId)), ...[...grouped.values()].map(toMultiValueChange)];
}
