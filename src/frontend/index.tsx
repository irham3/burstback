import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import type { Incident, IncidentList } from '../domain/types';
import { call } from './call';
import { IncidentTable } from './IncidentTable';
import { Review } from './Review';

const App = () => {
  const [list, setList] = useState<IncidentList | null>(null);
  const [selected, setSelected] = useState<Incident | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setList(null);
    setError(null);
    try {
      setList(await call<IncidentList>('getIncidents'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const back = () => {
    setSelected(null);
    void load();
  };

  if (selected) return <Review burst={selected} onBack={back} />;

  return (
    <Box padding="space.100">
      <Stack space="space.200">
        <Heading size="medium">Bursts of changes</Heading>
        <Text>
          Many work items changed by one person or rule within moments. Review a burst to see what can be put back. Fields edited
          since then are left as they are. While BurstBack is installed, a new burst also sends an email to the person who made it
          and to the project lead.
        </Text>
        {error && <SectionMessage appearance="error" title="BurstBack could not load">{error}</SectionMessage>}
        {!list && !error && <Spinner label="Reading recent history" />}
        {list?.truncated && (
          <SectionMessage appearance="warning" title="Large project">
            Only the 500 most recently updated work items were checked. A burst larger than that is only partly
            shown here, even when it reads Restored, so check the older work items by hand.
          </SectionMessage>
        )}
        {list && list.incidents.length === 0 && (
          <SectionMessage appearance="success" title="No bursts found">
            Nothing changed five or more work items at once in the last {list.days} days. To see BurstBack work, bulk edit a
            field on a few work items, wait a few seconds for Jira to index them, and select Check again.
          </SectionMessage>
        )}
        {list && list.incidents.length > 0 && <IncidentTable incidents={list.incidents} onReview={setSelected} />}
        <Inline>
          <Button appearance="subtle" onClick={() => void load()}>Check again</Button>
        </Inline>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
