import type { FieldChange, ValueRef } from './types';

export interface RawHistoryItem {
  field: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: unknown;
}

/** Fields Jira records as one item per value added or removed. */
const MULTI_VALUE = new Set(['components', 'fixVersions', 'versions']);

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Jira writes a date's text as a midnight timestamp; the id beside it is the date itself. */
const label = (id: string | null, value: string | null): string | null =>
  id && value === `${id} 00:00:00.0` ? id : value;

/**
 * Jira leaves empty values out of the response. For `toString` that exposes the method every
 * object inherits, so only a real string counts.
 */
function toFieldChange(item: RawHistoryItem): FieldChange {
  const isParent = item.field === 'IssueParentAssociation';
  // Long text fields come with empty strings for ids, which must not be mistaken for two equal values.
  const from = item.from || null;
  const to = item.to || null;
  return {
    fieldId: isParent ? 'parent' : (item.fieldId ?? item.field),
    fieldName: isParent ? 'Parent' : item.field,
    from,
    fromText: label(from, item.fromString ?? null),
    to,
    toText: label(to, text(item.toString)),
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
