# Devpost draft

**Name:** BurstBack
**Tagline:** Undo a bad bulk change in Jira without losing the fixes made since.
**Category:** Apps for Software Teams

## Inspiration

A bulk edit on the wrong filter takes seconds. Putting it right takes an afternoon of reading history one
work item at a time, while colleagues keep editing the same items. "Undo bulk change" has been an open
request in Jira's public tracker (JRACLOUD-80262), where Atlassian said in August 2024 it would not build it soon.

## What it does

BurstBack finds bursts of changes in a project from Jira's own history, previews each old value, and
restores them. A field edited after the burst is never overwritten. It restores status through the
workflow, and descriptions, assignee, priority, labels, due date, summary and number fields. It emails the
actor and project lead when a burst happens (on a site where outgoing mail is on), and offers the same
actions to a Rovo agent and as MCP tools. Outside MCP clients can use the tools once a site admin enables
them.

## How we built it

Forge only: a UI Kit project page, resolvers that act as the user, the changelog bulk fetch API, a product
event trigger with Forge storage for one alert per burst, a Rovo agent, actions and an MCP module. No
external services.

## Challenges

- Telling a correction apart from the burst itself, when both come from the same person seconds apart.
- Jira leaves empty values out of history, which in JavaScript turns `toString` into the built-in method
  and made cleared fields look edited again.
- Keeping an immediate undo from being counted as part of the burst it reversed.

## Accomplishments

On a test site: a 200 item burst was detected, previewed and restored; a 40 item burst with three hand
fixes kept all three. On a production install, an outside MCP client listed bursts, previewed a restore
and ran it on a 10 item burst that changed status, description and priority: 28 fields came back, and the
two fields edited by hand afterwards stayed as they were. The alert email reached the inbox with its text.

## What we learned

The hard part of undo is not writing the old value. It is knowing when not to.

## What's next

Older than 7 days and larger than 500 work items, more field types, and Confluence.
