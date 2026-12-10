# BurstBack privacy notes

- BurstBack runs on Atlassian Forge and sends no data to any service outside Atlassian.
- To show bursts it reads work item history and field metadata at the moment you open it. It does not keep a copy.
- To send one alert per burst it stores the project id, the actor's Atlassian account id and work item ids
  in Forge storage with a ten minute expiry, and passes the same ids through a Forge queue for about a
  minute. An account id counts as personal data, so the app declares that it stores personal data.
  Atlassian may take up to 48 hours to remove expired entries.
- While restoring it stores the ids of the work items it writes to, for five minutes, so that its own
  writes do not raise an alert.
- The alert is a Jira notification email to the person who made the changes and to the project lead.
- Restoring writes to Jira as the person who clicked or asked, with their permissions.
- Uninstalling the app removes its access.
- Questions or a deletion request: open an issue at https://github.com/irham3/burstback/issues.
