# Side panel: thread list cost and the platform switcher

Status: phase 1 in progress on `cloud/eager-mayer-5soq7b`. Phase 2 is a proposal that needs a real-browser spike.

## What was slow, measured

Side panel at 400 x 900, a seeded library, three runs each, in headless Chromium against `scripts/preview-server.mjs`.

| Library | Measure | Before | After |
| --- | --- | --- | --- |
| 5,000 threads, 100,000 messages | First row on screen | 4,359 to 4,407 ms | 963 to 973 ms |
| 5,000 threads, 100,000 messages | Rows in the DOM | 5,000 (about 120,000 elements) | 60 (about 1,900 elements) |
| 5,000 threads, 100,000 messages | First keystroke in search | 925 to 1,005 ms | 24 to 65 ms |
| 1,600 threads, 32,000 messages | First row on screen | 1,540 to 1,934 ms | 380 to 948 ms |
| 1,600 threads, 32,000 messages | Keystroke in search | 142 to 296 ms | 12 to 41 ms |

Two causes carried the cost. A CPU profile at 5,000 threads put 1,368 to 1,598 ms in layout, paint and DOM work for the rows and 199 to 331 ms in garbage collection. Reading the `messages` table took 2,468 ms for 100,000 rows, while every other table took 143 ms or less. Two things that looked expensive in the source were not: loading the search index snapshot (25 to 39 ms) and the resurfacing queue (15 to 24 ms).

## What changed for the list

1. **A window of rows.** The flat thread list renders 60 rows and adds 60 more when the end comes near (`threads/rowWindow.ts`). The window resets when the query, a filter, the sort, the project or the queue changes. An open thread near the end of the window extends it; an open thread far below does not, because that would render the whole list again.
2. **Messages after the list.** `useLibraryData` reads the nine small tables, shows the list, and only then reads `messages`. IndexedDB answers requests in order, so starting the big read later is what makes the list appear sooner. Until it finishes, the detail pane says "Loading the transcript." and message-body search matches are missing.

Not changed: grouped lists on the full page still render whole groups, and a reload on window focus still reads `messages` again even when nothing changed. Both are candidates for the next slice.

## The platform switcher (phase 1)

The side panel sits beside the page, and it cannot show a provider's page itself (see phase 2). So the bar is a switcher and a remote control for the tab in front.

- `platforms/catalog.ts`: the platforms, pure data. A provider is listed only when `detectProviderFromUrl(startUrl)` is that provider, which is what lets the panel find its open tab and highlight it. Today that is 38 providers plus every enabled added site. Order: bots, chats, coding agents, your sites.
- `platforms/tabs.ts`: go to the platform's open tab (this window first, then most recently used) or open a new tab beside the one in front. It never navigates a tab away from what it shows. There is no `tabs` permission, so a tab on a host that is not allowed has no readable address and looks closed.
- `platforms/PlatformBar.tsx`: the strip of pinned platforms, the "All platforms" menu with a pin per row, and a line for the platform in front: how it is captured, "Capture this tab", "Turn capture on", "Allow access", a thread-count filter and the account menu.
- `settings.panelPins`: the pinned ids in order. Absent means the default strip: Grok Bot, ChatGPT dots, Muse, Claude Duet, added sites, ChatGPT, Claude, Gemini.
- Logos: `platforms/logo-shapes.ts` holds single-colour path data copied unchanged from `@lobehub/icons-static-svg` 1.107.0 (MIT). Thread rows and tabs keep the neutral two-letter tile. ChatGPT dots, Claude Duet and Grok on X share their parent's mark and carry a dot.
- OpenMausBot is not a built-in provider, because provider ids are stored in thread keys and can never be renamed. Add it once under Settings, Capture, "Any AI site"; it then appears on the bar by default.

### Accounts, and the rule that was not changed

`core/messaging.ts` records that workspace commands come only from the manager page running as a top-level tab, never from the side panel. That rule stands. The panel reads accounts straight from IndexedDB with `readStoredAccounts`, which writes nothing. To open a platform as another account it leaves a note in `chrome.storage.session` and asks the worker to bring the workspace page forward with the existing `OPEN_FULL_PAGE_MANAGER` message (`platforms/handoff.ts`). The page reads the note once, checks that the address is one it embeds and that the account belongs to that sign-in, and opens the tab itself.

Trust: session storage is limited to ThreadStack's own pages and worker (the access level is never widened), is cleared when the browser closes, and a note older than 60 seconds is dropped. The action is not destructive: no cookie is swapped and nothing is signed out.

A browser tab always uses the browser's own sign-in. Switching which account the browser itself is signed in to from the panel would need a new command class for the side panel. That is a change to a permission boundary and is proposed here, not built.

## Phase 2 proposal: provider pages inside the panel

The embed stack addresses everything by tab id: the header rules that let a provider page load in a frame, the cookie bridge, and the content-script routing. Requests from a side panel have tab id -1, so none of it applies there. Making it work means re-addressing frames by document id or port, and a `declarativeNetRequest` rule keyed on `tabIds: [-1]`, narrowed with `initiatorDomains` to the extension. Nested frames inside the provider page are the open risk. None of this can be verified without a real Chrome or Edge window, so it needs a spike before any design is committed.

## Open follow-ups

- The line under the strip wraps to two rows at 400 px. Tightening it belongs with the reskin.
- No component test for `PlatformBar` yet; the catalog, tab choice, handoff planning and account reader are covered in `tests/unit/platform-catalog.test.ts`.
- The switcher has not been exercised in a real browser: tab focus, the permission prompt and the workspace handoff need a manual pass.
- Added sites use the two-letter tile. A favicon would need the `favicon` permission.
- The side panel header and filters are unchanged. The redesign waits for the design canvas to be settled.
