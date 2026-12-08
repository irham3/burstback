import type { FieldChange } from './types';

/** How one field gets its old value back. */
export type RestoreAction =
  | { via: 'edit'; value: unknown }
  /** History keeps descriptions as wiki text, which only the version 2 edit API accepts. */
  | { via: 'wiki'; value: string | null }
  /** Status cannot be edited, only moved through the workflow. */
  | { via: 'transition'; statusId: string };

function editValue(change: FieldChange, numberFieldIds: ReadonlySet<string>): unknown {
  const { fieldId, from, fromText } = change;
  switch (fieldId) {
    case 'summary':
      return fromText ?? undefined;
    case 'priority':
      return from ? { id: from } : undefined;
    case 'assignee':
      return from ? { accountId: from } : null;
    case 'duedate':
      return from ? from.slice(0, 10) : null;
    case 'labels':
      return fromText ? fromText.split(' ').filter(Boolean) : [];
    default: {
      if (!numberFieldIds.has(fieldId)) return undefined;
      if (!fromText) return null;
      const number = Number(fromText);
      return Number.isFinite(number) ? number : undefined;
    }
  }
}

/** Returns undefined when BurstBack cannot put this field back. */
export function restoreAction(change: FieldChange, numberFieldIds: ReadonlySet<string>): RestoreAction | undefined {
  if (change.fieldId === 'status') return change.from ? { via: 'transition', statusId: change.from } : undefined;
  if (change.fieldId === 'description') return { via: 'wiki', value: change.fromText };
  const value = editValue(change, numberFieldIds);
  return value === undefined ? undefined : { via: 'edit', value };
}
