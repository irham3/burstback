import React, { useCallback, useEffect, useState } from 'react';
import { Button, DynamicTable, Heading, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import type { Incident, IssueResult, PlanRow, StepKind } from '../domain/types';
import { call } from './call';
import { KIND_APPEARANCE, KIND_LABEL, shown, status, when } from './format';

const BATCH = 10;
const KINDS: StepKind[] = ['restore', 'follows', 'kept', 'manual', 'already'];

const PlanTable = ({ rows }: { rows: PlanRow[] }) => (
  <DynamicTable
    rowsPerPage={20}
    head={{
      cells: [
        { key: 'item', content: 'Work item' },
        { key: 'field', content: 'Field' },
        { key: 'now', content: 'Burst set it to' },
        { key: 'back', content: 'It was' },
        { key: 'outcome', content: 'Outcome' },
      ],
    }}
    rows={rows.map((row) => ({
      key: `${row.issueId}-${row.change.fieldId}`,
      cells: [
        { key: 'item', content: <Link href={`/browse/${row.issueKey}`}>{row.issueKey}</Link> },
        { key: 'field', content: row.change.fieldName },
        { key: 'now', content: shown(row.change.toText) },
        { key: 'back', content: shown(row.change.fromText) },
        {
          key: 'outcome',
          content: (
            <Stack space="space.025">
              <Lozenge appearance={KIND_APPEARANCE[row.kind]}>{KIND_LABEL[row.kind]}</Lozenge>
              {row.laterEdit && (
                <Text size="small">
                  Now {shown(row.laterEdit.toText)}, by {row.laterEdit.authorName}
                </Text>
              )}
              {row.kind === 'restore' && row.change.fieldId === 'description' && (
                <Text size="small">Formatting may differ</Text>
              )}
            </Stack>
          ),
        },
      ],
    }))}
  />
);

export const Review = ({ burst, onBack }: { burst: Incident; onBack: () => void }) => {
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [results, setResults] = useState<IssueResult[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(await call<PlanRow[]>('getPlan', { burst, issueIds: burst.issueIds }));
  }, [burst]);

  const fail = (caught: unknown) => setError(caught instanceof Error ? caught.message : 'Something went wrong.');

  useEffect(() => {
    load().catch(fail);
  }, [load]);

  const restore = async (issueIds: string[]) => {
    setError(null);
    setResults([]);
    try {
      for (let start = 0; start < issueIds.length; start += BATCH) {
        setProgress(`Restoring ${start} of ${issueIds.length} work items`);
        const batch = await call<IssueResult[]>('restore', { burst, issueIds: issueIds.slice(start, start + BATCH) });
        setResults((done) => [...done, ...batch]);
      }
      await load();
    } catch (caught) {
      fail(caught);
    } finally {
      setProgress(null);
    }
  };

  const toRestore = (rows ?? []).filter((row) => row.kind === 'restore');
  const targets = [...new Set(toRestore.map((row) => row.issueId))];
  const failed = results.filter((result) => result.error);
  const restored = results.reduce((total, result) => total + result.restored, 0);

  return (
    <Stack space="space.200">
      <Inline>
        <Button appearance="subtle" isDisabled={progress !== null} onClick={onBack}>Back to all bursts</Button>
      </Inline>
      <Heading size="medium">{burst.authorName}: {when(burst)}</Heading>
      {burst.reversesStartedAt !== null && (
        <SectionMessage appearance="warning" title={status(burst).label}>
          This burst put an earlier one back. Restoring it brings the earlier changes back again.
        </SectionMessage>
      )}
      {error && <SectionMessage appearance="error" title="BurstBack stopped">{error}</SectionMessage>}
      {results.length > 0 && progress === null && (
        <SectionMessage appearance={failed.length ? 'warning' : 'success'} title={`${restored} changes restored`}>
          {failed.map((result) => (
            <Text key={result.issueKey}>{result.issueKey}: {result.error}</Text>
          ))}
        </SectionMessage>
      )}
      {!rows && !error && <Spinner label="Comparing history" />}
      {rows && (
        <Stack space="space.150">
          <Inline space="space.100">
            {KINDS.filter((kind) => rows.some((row) => row.kind === kind)).map((kind) => (
              <Lozenge key={kind} appearance={KIND_APPEARANCE[kind]}>
                {KIND_LABEL[kind]}: {rows.filter((row) => row.kind === kind).length}
              </Lozenge>
            ))}
          </Inline>
          <Inline space="space.100" alignBlock="center">
            <Button
              appearance="primary"
              isDisabled={progress !== null || targets.length === 0}
              onClick={() => void restore(targets)}
            >
              Restore {toRestore.length} changes on {targets.length} work items
            </Button>
            {progress && <Text>{progress}</Text>}
          </Inline>
          <PlanTable rows={rows} />
        </Stack>
      )}
    </Stack>
  );
};
