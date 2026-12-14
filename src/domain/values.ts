import type { FieldChange } from './types';

/** How one field gets its old value back. */
export type RestoreAction =
  | { via: 'edit'; value: unknown }
  /** Several-value fields take single adds and removes, which leave every other value alone. */
  | { via: 'update'; operations: ({ add: { id: string } } | { remove: { id: string } })[] }
  /** History keeps rich text as wiki text, which only the version 2 edit API accepts. */
  | { via: 'wiki'; value: string | null }
  /** Status cannot be edited, only moved through the workflow. */
  | { via: 'transition'; statusId: string };

/** Custom field types BurstBack can write, by the suffix of Jira's custom type key. */
export const CUSTOM_KINDS = {
  float: 'number',
  // "Story point estimate" in team-managed projects.
  'jsw-story-points': 'number',
  datepicker: 'date',
  select: 'option',
  radiobuttons: 'option',
  multiselect: 'options',
  multicheckboxes: 'options',
  textfield: 'text',
  textarea: 'richText',
  userpicker: 'user',
  'gh-sprint': 'sprint',
} as const;

export type FieldKind = (typeof CUSTOM_KINDS)[keyof typeof CUSTOM_KINDS];

const ids = (value: string): string[] => value.match(/\d+/g) ?? [];

function customValue(kind: FieldKind, { from, fromText, to }: FieldChange): unknown {
  switch (kind) {
    case 'number': {
      if (!fromText) return null;
      const number = Number(fromText);
      return Number.isFinite(number) ? number : undefined;
    }
    case 'date':
      return from ? from.slice(0, 10) : null;
    case 'option':
      return from ? { id: from } : null;
    case 'options':
      return from ? ids(from).map((id) => ({ id })) : null;
    case 'text':
      return fromText || null;
    case 'user':
      return from ? { accountId: from } : null;
    case 'sprint': {
      const before = ids(from ?? '');
      const after = ids(to ?? '');
      // Closed sprints stay listed. If every old one is still there next to a new one, the item came from the backlog.
      if (after.length > before.length && before.every((id) => after.includes(id))) return null;
      // Closed sprints cannot be re-entered; the last is the one to return to.
      const sprint = before.pop();
      return sprint ? Number(sprint) : null;
    }
    case 'richText':
      return undefined;
  }
}

function editValue(change: FieldChange, kinds: ReadonlyMap<string, FieldKind>): unknown {
  const { fieldId, from, fromText } = change;
  switch (fieldId) {
    case 'summary':
      return fromText ?? undefined;
    case 'priority':
      return from ? { id: from } : undefined;
    case 'assignee':
      return from ? { accountId: from } : null;
    case 'reporter':
      return from ? { accountId: from } : undefined;
    case 'parent':
      return from ? { id: from } : null;
    case 'duedate':
      return from ? from.slice(0, 10) : null;
    case 'labels':
      return fromText ? fromText.split(' ').filter(Boolean) : [];
    default: {
      const kind = kinds.get(fieldId);
      return kind ? customValue(kind, change) : undefined;
    }
  }
}

/** Returns undefined when BurstBack cannot put this field back. */
export function restoreAction(change: FieldChange, kinds: ReadonlyMap<string, FieldKind>): RestoreAction | undefined {
  const { fieldId, from, fromText, added, removed } = change;
  if (added && removed) {
    const operations = [
      ...added.map(({ id }) => ({ remove: { id } })),
      ...removed.map(({ id }) => ({ add: { id } })),
    ];
    return { via: 'update', operations };
  }
  if (fieldId === 'status') return from ? { via: 'transition', statusId: from } : undefined;
  if (fieldId === 'description' || fieldId === 'environment' || kinds.get(fieldId) === 'richText') {
    return { via: 'wiki', value: fromText };
  }
  const value = editValue(change, kinds);
  return value === undefined ? undefined : { via: 'edit', value };
}
