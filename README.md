# BurstBack

BurstBack is a Jira app for the minute after something changes far too much: a bulk edit on the wrong
filter, an automation rule that ran away, an agent that misunderstood. It finds the burst, shows what each
value was, and puts it back without overwriting anything edited since.

[Demo video (2:19)](https://youtu.be/_VmqOc4c_m4)

## Try it

1. Open a project and select the **BurstBack** tab.
2. Make a burst to play with: bulk edit one field on five or more work items, or paste
   [`scripts/demo-seed.js`](scripts/demo-seed.js) into the browser console on your Jira site (set
   `PROJECT` first). The script creates 40 work items, breaks them, and fixes three by hand.
3. Select **Check again**, then **Review** on the new burst.
4. The preview marks the three hand fixes as kept. Select **Restore**, then **Confirm**.
5. A restore can be reversed too: select **Check again**, then **Review** on the **Undo of** row and restore
   it to bring the earlier changes back. This needs a restore that touched five or more work items.

## How it works

1. Reads the history of work items updated in the last 7 days, from Jira's own changelog. Nothing had to
   be set up before the damage happened.
2. Groups changes by author. Five or more work items with no pause longer than 60 seconds is a burst.
   Writing the same field of the same work item again starts a new group, so an undo is listed on its own.
3. Plans every field the burst touched: restore it, keep a later edit (even one by the same author seconds
   later), or flag it for a manual fix. The plan is rebuilt from fresh history right before writing.
4. Writes as the signed-in user, so Jira's permissions apply.

## Alert

When one person or rule changes five or more work items of a project within a minute, BurstBack emails that
person and the project lead, about a minute later and at most once per ten minutes. Reordering cards and
BurstBack's own restores do not count.

The email goes out through Jira, so it needs the site's outgoing mail to be on. On a site where an admin
turned it off, Jira refuses the notification and nothing is sent; the burst still shows on the project page.

## Rovo agent and MCP tools

The BurstBack agent and the app's MCP tools share three actions: list bursts, preview a restore, and
restore up to 50 work items per call. They run as the person asking, so they can never edit more than that
person can. A burst that only undid an earlier one is not restored from chat.

The tools are available to Rovo Studio agents. Using them from an outside MCP client is a Forge preview
feature: a site admin turns it on under Connected apps, and each user then approves access with OAuth. Checked on 2026-12-09 from an outside MCP client on a production install: `list-bursts`, `preview-restore` and `restore-burst` all ran, and a 10 item burst came back with the two hand edits kept.

For agents outside Atlassian there is an open-source skill, [`skills/burstback/SKILL.md`](skills/burstback/SKILL.md). Add it to
your agent's skills: it explains how to connect and makes the agent preview and ask before it restores.

## What it restores

| Field | How |
|---|---|
| Status | through a workflow transition back |
| Description, environment, paragraph fields | from the history text; panels, mentions and media may come back as plain text |
| Components, fix versions, affected versions | value by value, so values added later stay |
| Assignee, reporter, priority, labels, due date, summary, parent | edit |
| Sprint | back to the earlier sprint or the backlog; a closed sprint is refused by Jira and reported |
| Number, date, select, radio, checkbox, multi-select, short text and user fields | edit |

Pick which fields of a burst to restore with the checkboxes above the preview. Restoring asks for one
confirmation.

## Limits

- Other fields are listed for a manual fix.
- Status needs a workflow transition back; if there is none, the work item is reported.
- A rule that runs over the same items several times shows as several bursts. Restore the newest first.
- Deleted work items, comments and links cannot be brought back. New work items are not removed.
- History goes back 7 days, and at most 500 recently updated work items per project are checked. A burst
  larger than that can only be restored for those 500; the older work items are left as they are.
- BurstBack finds bursts of changes. It does not claim to know whether a person, a rule or an AI made them.

## Built with

Atlassian Forge: a UI Kit project page, resolvers, a product event trigger, a Forge queue, Forge key-value storage, a
Rovo agent, actions and an MCP module. The app calls no service outside Atlassian. See
[`docs/privacy.md`](docs/privacy.md).

## Run your own copy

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

## License

MIT. See [LICENSE](LICENSE).
