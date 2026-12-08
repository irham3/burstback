# BurstBack

A Jira app that finds bursts of changes (a bad bulk edit, a runaway automation rule, an agent that went
wrong), previews what can be put back, and restores it without overwriting anything edited since.

## How it works

1. Reads the history of work items updated in the last 7 days.
2. Groups changes by author. Five or more work items with no pause longer than 60 seconds is a burst.
3. For each field the burst touched: restore it, keep a later edit (even one by the same author seconds
   later), or flag it for a manual fix.
4. Writes as the signed-in user, so Jira's permissions apply.

## Rovo agent and MCP tools

The BurstBack agent and the app's MCP tools share three actions: list bursts, preview a restore, and restore up to 10 work items per call. They run as the person asking, so they can never edit more than that person can. A burst that only undid an earlier one is not restored from chat.

## Limits

- Restores summary, priority, assignee, due date, labels, number fields, status and description.
- Status needs a workflow transition back; if there is none, the item is reported.
- Descriptions are rebuilt from Jira's history text, so rich formatting may differ.
- Other fields are listed for a manual fix.
- Deleted work items, comments and links cannot be brought back.
- At most 500 recently updated work items per project are checked.

## First run

Use `npm run forge -- <command>`: on a machine with Foundry installed, plain `forge` is a different tool.

```sh
npm install
npm run forge -- login
npm run forge -- register
npm run forge -- deploy
npm run forge -- install
```

## Checks

```sh
npm run check
```
