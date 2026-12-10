/* global fetch, console */
/**
 * Sets up the demo story on any Jira Cloud project: new work items, one bad bulk change,
 * then three of them fixed by hand. Paste into the browser console on your Jira site
 * after setting PROJECT. It runs as you and only touches the work items it creates.
 */
(async () => {
  const PROJECT = 'DEMO';
  const COUNT = 40;
  const AREAS = ['Checkout', 'Cart', 'Search', 'Catalog', 'Account', 'Shipping', 'Payments', 'Reviews'];
  const JOBS = ['fix rounding on totals', 'add empty state', 'speed up first load', 'handle expired session', 'validate postcode'];

  const send = async (method, path, body) => {
    const response = await fetch(path, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };

  const me = await send('GET', '/rest/api/3/myself');
  const project = await send('GET', `/rest/api/3/project/${encodeURIComponent(PROJECT)}`);
  const type = project.issueTypes.find((candidate) => !candidate.subtask && candidate.name !== 'Epic');
  const priorities = await send('GET', '/rest/api/3/priority');
  // Sites that renamed their priorities still get three different ones, picked from highest to lowest.
  const fallback = { Highest: 0, Medium: Math.floor(priorities.length / 2), Low: priorities.length - 1 };
  const priority = (name) => ({
    id: (priorities.find((candidate) => candidate.name === name) ?? priorities[fallback[name]]).id,
  });

  const { issues } = await send('POST', '/rest/api/3/issue/bulk', {
    issueUpdates: Array.from({ length: COUNT }, (_, n) => ({
      fields: {
        project: { id: project.id },
        issuetype: { id: type.id },
        summary: `${AREAS[n % AREAS.length]}: ${JOBS[n % JOBS.length]}`,
        priority: priority('Medium'),
        assignee: { accountId: me.accountId },
        labels: ['shop'],
      },
    })),
  });
  console.log(`Created ${issues.length} work items. Making the bad change…`);

  const edit = (issue, fields) => send('PUT', `/rest/api/3/issue/${issue.id}`, { fields });
  for (let start = 0; start < issues.length; start += 8) {
    await Promise.all(
      issues.slice(start, start + 8).map((issue) => edit(issue, { priority: priority('Highest'), assignee: null })),
    );
  }
  for (const issue of issues.slice(0, 3)) await edit(issue, { priority: priority('Low') });
  console.log(`Ready. ${issues[0].key} to ${issues[2].key} were fixed by hand. Open the BurstBack tab.`);
})();
