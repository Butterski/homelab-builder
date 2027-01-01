# Pages around the canvas

`frontend/DESIGN.md` says how these screens look. This guide says how they work.

## Sidebar and projects

- The sidebar holds the work at the top (Projects, the open project with its pages, Inventory, then what is looked up) and the app at the foot. What is rarely needed is in the account menu. The guided planner is reached from the Projects page, the project switcher and the command menu. The mobile menu has the same places and What's new, but not the rest of the account menu.
- The sidebar is taller than a low window, so its middle part scrolls (`min-h-0`) and the foot stays in view.
- `project-card.tsx` shows the open project: miniature, save state, a waiting proposal. It reads the builder store through selectors only. A sidebar subscribed to the whole store would render on every frame of a drag (pitfall 42).
- The list of builds carries devices and cables but no guests, which is enough to draw each build in miniature. Card sizes are estimated there.

## Setup guide (`/checklist`)

`buildSetupPlan` (`features/setup-guide/lib/setup-plan.ts`) works the guide out from the open build each time, so it always says what the canvas says.

- The sections follow the order of the work: rack, cables, network, one section per host, services, then the steps of a gaming build.
- Steps and rows have ids made from device and guest ids. A cable is named by its two ends in a fixed order, because its own id changes on every save (pitfall 34). A gaming step is known by a hash of its text instead, so rewording one in `features/gaming/lib/setup-steps.ts` loses its tick.
- The page starts the autosave itself, so a tick is saved with the build. Ticks for steps the plan no longer has are not counted.
- An access point's uplink is drawn wireless and still takes a port of the switch, so it is listed as a cable. A client joined to an access point is a step.
- Where a container answers follows pitfall 48 (`reachableAt`).

## What's new

- The notes are data: `RELEASES` in `features/whats-new/lib/releases.ts`, newest first. Each entry says where "Show me" leads.
- `users.whats_new_seen` is the last release an account was shown. A new account starts at the running release, so nobody gets a list of changes on the first day. The server never moves the value back, so a tab that still runs an older release cannot undo it.
- What an upgrade changed in a user's builds comes from `UserNotice` rows, written by a startup step ("Stored data" in `backend/AGENTS.md`). A notice keeps the build's name, so it still reads well after the build is deleted. The dialog drops a kind it does not know: a new kind needs its type in `features/whats-new/api/whats-new.ts`, its lines in `lib/notices.ts` and its introduction in `components/whats-new-dialog.tsx`.
- The dialog opens by itself once per page load, only when there is something new, and not on a shared build or for a guest.

## Simple mode

`preferences.interface_mode` is `simple` for accounts made since it exists; an account without the value has the full interface. It hides advanced controls and power cables. It never removes data, and a build edited in simple mode keeps everything the mode does not show. Panels read the store's `simpleMode`; a card gets it in its data from `Flow` (pitfall 42).

## Other pages

- **Service library:** one line per service with the least it needs; `lib/service-catalog.ts` filters, sorts and formats. A visitor sees it without favourites, and the query for them is not sent.
- **Config Generator:** the files stand in a rail, grouped by purpose. Only the chosen file is rendered in the browser.
- **Table view:** devices, interfaces, cables and guests as rows. Edits and a CSV import go through the store; an import is one undo step.
- **Homelab guide:** public. The part about Google sign-in is for whoever runs the instance, so it is folded away and opens when a link points at `#google-sso` or `#sso-env`.
