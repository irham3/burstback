# Demo video script

Under 4 minutes, English, screen recording of a real Jira site. No music, no third-party logos.
Hold each picture for about a second after its sentence. Seed the data with `scripts/demo-seed.js`
a few minutes before recording.

| # | Time | On screen | Voice |
|---|------|-----------|-------|
| 1 | 0:00 | Board, then the list view: 40 items all Highest, no assignee | Forty work items just lost their owner and became top priority. |
| 2 | 0:08 | Open one item's history showing the change | One bulk edit did it, in three seconds. |
| 3 | 0:16 | Three items with priority Low | Someone has already fixed three of them by hand. |
| 4 | 0:24 | Cursor on Jira's bulk change menu | Jira has no undo for this, so those three make a second bulk edit risky. |
| 5 | 0:34 | BurstBack tab, the burst at the top of the list | BurstBack reads Jira's history and finds the burst on its own. |
| 6 | 0:46 | Review: 77 will restore, 3 kept | The preview shows every old value. |
| 7 | 0:54 | Zoom on the three "Edited since, kept" rows | The three hand fixes are marked to be left alone. |
| 8 | 1:06 | Click Restore, progress counter | One click puts the rest back. |
| 9 | 1:20 | List view again: owners and priorities back, the three still Low | The owners are back, and the fixes survived. |
| 10 | 1:34 | List of bursts with the "Undo of" row | The restore is recorded as its own burst, labelled, so nobody undoes the undo by accident. |
| 11 | 1:48 | Earlier status and description burst, preview | It also moves statuses back through the workflow and restores descriptions. |
| 12 | 2:02 | Alert email | When a burst happens, the person who made it and the project lead get one email. |
| 13 | 2:16 | Rovo chat: ask, preview, one confirmation | In Rovo you can ask what changed, see the plan, and confirm before anything is written. |
| 14 | 2:40 | Manifest: trigger, agent, MCP module | The same three actions are MCP tools, running with the caller's own permissions. |
| 15 | 2:55 | Limits section of the README | It cannot bring back deleted items, comments or links, and it says so. |
| 16 | 3:08 | BurstBack list | BurstBack: undo the damage, keep the work done since. |

Record on a site that has Rovo (a Forge demo site does). Row 14 may stay only as a manifest line: the MCP tools were called
from an outside client (list and preview only), but that was not recorded. Do not show or describe anything that was not recorded working.
