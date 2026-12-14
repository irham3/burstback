# Devpost draft

**Name:** BurstBack
**Tagline:** Undo a bad bulk change in Jira without losing the fixes made since.
**Category:** Apps for Software Teams
**Video:** https://youtu.be/_VmqOc4c_m4

## Inspiration

Ten minutes before standup, a team lead bulk edits priority and assignee, with the wrong filter still open.
Forty work items change in seconds. Jira has no undo for this: history shows one work item at a time, and
colleagues are already fixing some of them by hand, so putting everything back blindly would destroy their
work. "Undo bulk change" is an open request in Jira's public tracker (JRACLOUD-80262), where Atlassian said
in August 2024 it would not build it soon.

**On real Jira sites:** a 200 item burst detected, previewed and restored; 183 changes on 23 items restored
across three batches; 65 values in 11 fields restored on 6 items. Hand fixes stayed every time. A burst made by an
Automation rule that overwrote 12 summaries was detected and restored too.

## What it does

BurstBack is undo for bulk edits, runaway automation rules and AI agents that change many work items at
once. It finds each burst in Jira's own history, so nothing has to be set up before the mistake happens. It
previews each old value and restores it, and a field someone edited after the burst is never overwritten.

It restores status (when the workflow has a transition back), description, assignee, reporter, priority,
labels, due date, summary, parent, sprint, components, versions and common custom fields. Components and
versions go back value by value, so a value somebody added later stays. You can restore only the fields you
pick. When one person or rule changes five or more work items within a minute, it
emails them and the project lead (on a site where outgoing mail is on). The same actions are offered to a
Rovo agent and as MCP tools; outside MCP clients can use the tools once a site admin enables them.

## Safety

- Restoring acts as you, so it can change only what you could already change by hand.
- Nothing is written before a preview: the page asks you to confirm, and Rovo asks before it runs the
  restore action.
- A field edited after the burst is shown as kept and is not written.
- A restore that touched five or more work items is listed as its own burst, so you can review and reverse it
  from the project page.
- No external services. Eligible for the Runs on Atlassian program.

## How we built it

Forge only: a UI Kit project page, resolvers that act as the user, the changelog bulk fetch API, a product
event trigger with a Forge queue and storage for one alert per burst, a Rovo agent, actions and an MCP module. No
external services.

## Challenges

- Telling a correction apart from the burst itself, when both come from the same person seconds apart.
- Jira leaves empty values out of history, which in JavaScript turns `toString` into the built-in method
  and made cleared fields look edited again.
- Keeping an immediate undo from being counted as part of the burst it reversed.
- Jira records components and versions as one history item per value, and the parent field without a field
  id, so each needed its own reading.

## Accomplishments

On a test site: a 200 item burst was detected, previewed and restored; a 40 item burst with three hand
fixes kept all three. A 500 item burst with 1,000 changes was restored and checked. On a production install, an outside MCP client listed bursts, previewed a restore
and ran it on a 10 item burst that changed status, description and priority: 28 fields came back, and the
two fields edited by hand afterwards stayed as they were. The alert email reached the inbox with its text.

## What we learned

The hard part of undo is not writing the old value. It is knowing when not to.

## What's next

Older than 7 days and larger than 500 work items, links and comments, and Confluence.

## Main technology requirement

BurstBack is a Forge app (`manifest.yml`, app id `af215009-2776-4ac3-8161-3fd75d86bfea`) that integrates with
Jira and Rovo. Modules: `jira:projectPage`, `trigger` (issue events), `rovo:agent`, `rovo:mcp`, three `action`
modules, a queue consumer, and functions. It uses Forge key-value storage and calls no service outside Atlassian. The project
was created on 2026-12-08, after the submission period opened.

## Bonus prizes

- **Best Agents.** The `burstback-agent` Rovo agent and three reusable `action` modules (list bursts, preview
  a restore, restore a burst) that other agents can call. The agent finds a burst and shows the plan;
  the restore action is an `UPDATE` action, so Rovo asks the user to confirm before it writes.
- **Best app with Atlassian MCP.** The `burstback-mcp` module exposes the same three actions as tools. Checked
  from an outside MCP client on a production install: list, preview and restore all ran. The video shows
  this run in MCP Inspector at 1:43.
  An open-source skill, [`skills/burstback/SKILL.md`](https://github.com/irham3/burstback/blob/main/skills/burstback/SKILL.md),
  teaches third-party agents to connect and to preview and ask before they restore.
- Not entered: Teamwork Graph (the app does not use it) and Marketplace (the app is not listed).

## Testing instructions for judges

1. Open the installation link and install BurstBack on a Jira Cloud site you can administer.
2. Open any project and select the **BurstBack** tab. On a project with many tabs it sits under **More** at
   the end of the tab row. On a project with a long history the first load can take about half a minute.
3. Make a burst with Jira's own bulk edit: in the project's work item list select five or more items, choose
   **Bulk change**, **Edit fields**, and change **Priority**. Then open one of those items and change its
   priority again by hand, to see a later edit kept. Pick items that already have a priority, such as ones
   you have just created: the sample items on a new site can have none, and BurstBack marks those "Fix by hand"
   because it cannot set priority back to empty.
   Optional, for a bigger demo: paste
   [`scripts/demo-seed.js`](https://github.com/irham3/burstback/blob/main/scripts/demo-seed.js) into the browser
   console on the site (set `PROJECT` to your project key first). It creates 40 work items, breaks them, and
   fixes three by hand.
4. Select **Check again**, then **Review** on the new burst. The hand edit shows as kept. Untick a field to leave
   it, select **Restore**, then **Confirm**.
5. Rovo (the site needs Rovo): select **Ask Rovo**, pick the BurstBack agent and ask it to undo the newest
   burst in your project. It shows the plan first and restores only after you confirm.
6. Alert email (optional): the site's outgoing mail must be on. The email goes to the person who made the
   burst and to the project lead.
7. Outside MCP client (optional): a site admin enables "Expose tools to MCP-compatible apps" under Connected
   apps, BurstBack, then the user approves access with OAuth. Endpoint:
   `https://mcp.atlassian.com/forge/af215009-2776-4ac3-8161-3fd75d86bfea`.

No other configuration or integration is needed.
