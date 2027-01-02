# The builder store

One Zustand store holds the open build: `frontend/src/features/builder/store/builder-store.ts`. Beside it are `autosave.ts`, `workspace-storage.ts`, and the hooks `use-proposals.ts` and `use-current-project.ts`.

A device is in the store twice: in `nodes` for React Flow and in `hardwareNodes` with all its details. Whatever changes one changes the other, or panels and canvas disagree. The answer to a save is written onto both by id.

## Which build is open

- The browser remembers only the id, name and kind of the open build (key `hlb-workspace`). The canvas is always read from the server, because a copy kept in the browser goes stale and is then shown by pages that never loaded the build.
- `buildStatus` says whether the graph in the store belongs to `currentBuildId`. After a page reload the id is known and the graph is not. Nothing is saved, compared or reviewed before the status is `ready`.
- `openBuild` empties the graph before it loads another build, so the previous one is never shown or saved under the new id.
- Saves, `openBuild`, `syncWithServer` and `applyProposal` run one after another through one queue (`enqueueTopologyMutation`), so a reload never overtakes a save.

## Saving

- `reassignAllIPs` is the only action that saves. Every save sends the whole build with its name, and recalculates the addresses. A rename on the canvas is `setProjectName` and a save.
- `autosave.ts` watches the store, not React renders, because comparing means serialising the whole build. It compares 300 ms after the last change and saves 2 s after the last edit. A new cable saves at once.
- Autosave never saves a canvas equal to `lastSyncedFingerprint`. Otherwise two open tabs would save in turns for ever, each one reloading when the other raises the revision. `reassignAllIPs` itself always saves, so check `hasUnsavedChanges()` before a save nobody asked for.
- No answer, a 5xx, a 408 or a 429 is tried again after 2, 5 and 15 s. Any other refusal waits until the canvas changes, and only a 422 shows the server's reason.
- **Conflict (409).** If the server already holds the save whose answer was lost (`unconfirmedSave`), its revision is adopted and the work goes on. Otherwise the server's build is loaded and the local canvas becomes one undo step, which the toast offers.
- `useSyncState` asks the server for a newer revision every 4 s. `use-proposals.ts` acts on every answer and whenever the save state changes, so a reload that had to wait for unsaved edits is not forgotten.

## Reviewing a proposal

- There is one React Flow. During a review it draws `proposalPreview` instead of the live arrays, read-only. Comparing two versions works the same way.
- `applyProposal` saves pending edits, applies on the server, reloads and adds one undo step that also restores name, kind and plan.
- A proposal made in this session by the chat or an import opens by itself. One from an MCP client shows a banner first.

## Camera

`requestCanvasFocus(ids)` moves the view to those devices, clear of the floating panels; `null` shows everything. To show something in a build that is not open yet, set `pendingFocus` before navigating. It waits until that build is ready and its cards are measured, and `openBuild` leaves it alone.

## Polish

`applyLayout` writes the final positions in one update: one undo step, and none when nothing moves. In the same step cables bent by hand lose their bends, which fitted the old places. The glide is only drawn, so a save never sees a position half way.

## Pitfalls

### Pitfall 12: Loading a build is not an edit

`loadBuild` takes `lastSyncedFingerprint` from the store right after the load, and autosave compares against it. A field that `getBuildData` sends and `mapBuildToFlow` does not restore therefore looks saved, and the next save stores it empty. Add a new field to both, and to `handleSave` of the shared page (`versions-and-sharing.md`).

### Pitfall 14: Kind, plan and settings are kept exactly as loaded

They are part of the fingerprint. `loadBuild` sets `buildKind`, `gamingPlan` and `buildSettings` before it computes the fingerprint, and each object is replaced only by an edit, because PostgreSQL's `jsonb` reorders keys and a rebuilt object would look changed. The server returns the plan as stored (`Plan.Normalize` adds no defaults). `completePlan()` is for display: write its result back only together with an edit the user made. `getBuildData` spreads the whole settings object, so keys the store does not know survive a save.

### Pitfall 21: A controlled React Flow node needs `measured`

React Flow hides a node without `measured`, forgets where its handles are and leaves it out of `fitView`. Whoever builds new node objects for devices that are on screen carries `measured`, `width` and `height` over, as `loadBuild`, `buildProposalPreview` and `applyLayout` do. Otherwise the canvas goes blank for a frame and cables jump. Code that moves the camera to new devices waits until they are measured.

### Pitfall 23: A review never touches the live graph

`nodes` and `edges` stay as they are during a review. That is what keeps a proposal from being saved before Apply, because the fingerprint is built from the live arrays. Do not write preview nodes into them, and guard every handler that changes something (drag, connect, delete, drop, panels) with the review mode. `applyPreviewNodeChanges` accepts measured sizes only.

### Pitfall 34: Setup progress is part of the build

The ticks of the setup guide are `settings.setupDone`. `setSetupDone` leaves the settings object alone when nothing is ticked and nothing is stored, or opening the guide would count as an edit. The id of a step is made from device and guest ids, never from a cable's id or an index, or every tick is lost when the build is saved.
