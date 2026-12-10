import React from 'react';
import { Button, DynamicTable, Lozenge } from '@forge/react';
import type { Incident } from '../domain/types';
import { status, when } from './format';

export const IncidentTable = ({ incidents, onReview }: { incidents: Incident[]; onReview: (incident: Incident) => void }) => (
  <DynamicTable
    rowsPerPage={10}
    head={{
      cells: [
        { key: 'when', content: 'When' },
        { key: 'who', content: 'Changed by' },
        { key: 'items', content: 'Work items' },
        { key: 'fields', content: 'Fields' },
        { key: 'status', content: 'Status' },
        { key: 'action', content: '' },
      ],
    }}
    rows={incidents.map((burst) => ({
      key: `${burst.authorId}-${burst.startedAt}`,
      cells: [
        { key: 'when', content: when(burst) },
        { key: 'who', content: burst.authorName },
        { key: 'items', content: burst.issueIds.length },
        { key: 'fields', content: burst.fieldNames.join(', ') },
        { key: 'status', content: <Lozenge appearance={status(burst).appearance}>{status(burst).label}</Lozenge> },
        { key: 'action', content: <Button onClick={() => onReview(burst)}>Review</Button> },
      ],
    }))}
  />
);
