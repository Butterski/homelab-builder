# Does HLBuilder need its own React Flow?

What React Flow lets us change, what only its source can change, what a fork costs, and how others route cables. Written on 1 January 2027, when we had `@xyflow/react` 12.12.0 with `@xyflow/system` 0.0.83. A day later we moved to 13.1.0 and built the cables and cards described here without a fork; [what came of it](#what-came-of-it) has the numbers. Look at it again at the next major release.

Links marked `12` go to the source of our version, links marked `13` to 13.1.0. "Measured" means by us, as described [at the end](#how-we-measured). "Inference" means we conclude it and did not read or test it.

## In short

**No fork.** What bothers us about cables is missing from React Flow, not locked inside it. An edge component gets two end points and our own data, and may draw anything.

**Met without a fork:**
- Cables: routes around cards, lanes, line jumps, bundles, bend points that are kept, drawing order, pointer area, labels, the line while connecting, moving an end.
- Cards: 50 ports, a port anywhere on a card, racks with children, snapping to rack units, resizing, selection.

**Only by changing the source:**

| Need | How much it matters to us |
|---|---|
| Leave out cables by their real path and not by the box around their two cards | Matters once we leave out what is off the screen. A few lines. [Requested upstream][i6080], open |
| Take port positions from data and never measure them | Only saves work when cards appear. [Pull request upstream][p5826], open |
| No component and no `<svg>` per cable, while React Flow still handles clicks and focus | Little. A single layer saved about a tenth of the work of a pan |
| Ports that point in a direction other than the four sides | None today. Our own edge can ignore the direction |
| Move a cable's end with a finger, using React Flow's own grips | Small. We can draw grips of our own |

**What to do instead, in this order:**

1. **Move to React Flow 13.** It replaces the single store, which was the best reason to fork. On 1000 cards with 10 ports each, the script time of a pan falls from 16 ms to under 1 ms per pointer move, and that of a drag from about 105 ms to 40 ms (measured). `@tisoap/react-flow-smart-edge` blocks the move, see [below](#moving-to-13).
2. **Give cards their size and ports as data and turn on `onlyRenderVisibleElements`.** With both, a pan over the same flow costs about a fifth of the browser time (measured, zoomed in). It does nothing when the whole build is on the screen.
3. **Route all cables in one pure function**, once per graph, in `lib/layout/route.ts`, and hand each cable its points in `data`, as cables in racks already get theirs. Lanes, jumps and bend points all need that list of routes. No fork would supply it.
4. **If one source change is still needed**, offer it upstream first and carry it as a small change on top of a release, not as a fork.

## What is open and what is fixed

The line numbers are those of 12.12.0. Every verdict also holds for 13.1.0 unless the table says otherwise.

### Cables

| Need | Verdict | Source |
|---|---|---|
| Route that knows all cards and cables | **Custom edge.** React Flow passes the two ends and our `data`; the path is ours. It offers no list of the other routes, so we compute it above the edges | [`12 EdgeWrapper:219`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L219), [`12 BaseEdge.tsx:49`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/BaseEdge.tsx#L49) |
| Bend points, dragged and kept | **Custom edge.** They live in the edge's `data`, which we store. [LikeC4 does it](#who-did-it) | [`12 EdgeWrapper:240`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L240) |
| Lanes for parallel cables | **Custom edge**, with the shared routes. Nothing built in separates two cables | [`12 EdgeWrapper:81`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L81) |
| Line jumps | **Custom edge**, with the shared routes | [`12 BaseEdge.tsx:49`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/BaseEdge.tsx#L49) |
| Bundles | **Custom edge**, with the shared routes | [`12 BaseEdge.tsx:49`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/BaseEdge.tsx#L49) |
| Order of cables, cards and rack contents | **Props.** `zIndex` on nodes and edges, and `zIndexMode="manual"` to stop React Flow from adding to it. One cable has one level: to pass over one card and under another it has to be drawn in two pieces | [`12 general.ts:40`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/edges/general.ts#L40), [`12 EdgeWrapper:184`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L184) |
| Size of the pointer area | **Prop** `interactionWidth`, 20 by default, or a wide invisible path of our own | [`12 BaseEdge.tsx:44`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/BaseEdge.tsx#L44) |
| Labels | **Custom edge** with `EdgeLabelRenderer`. Labels sit before the cards in the page, so one that has to be over a card needs a `z-index` | [`12 GraphView:182`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/GraphView/index.tsx#L182) |
| The line while connecting | **Prop** `connectionLineComponent` | [`12 ConnectionLine:79`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/ConnectionLine/index.tsx#L79) |
| Move one end to another port | **Prop** `onReconnect`. The grips sit at React Flow's own end points and only listen to the mouse. We do not use it yet | [`12 EdgeUpdateAnchors.tsx:114`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/EdgeUpdateAnchors.tsx#L114), [`12 EdgeAnchor.tsx:45`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/EdgeAnchor.tsx#L45) |
| All cables in one SVG, canvas or WebGL layer | **Half.** One component and one `<svg>` per edge is fixed. Edges set to `hidden` draw nothing and still count as connections, so we can draw them all ourselves in a `ViewportPortal`. Clicks, hover, keyboard focus and grips are then our work | [`12 EdgeRenderer:66`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/EdgeRenderer/index.tsx#L66), [`12 EdgeWrapper:120`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L120), [`12 ViewportPortal:34`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/ViewportPortal/index.tsx#L34) |
| Leave out cables off the screen | **Prop** `onlyRenderVisibleElements`, but the test looks at the box around the two cards. A cable routed outside that box disappears while it is in view. **Source** to change the test | [`12 useVisibleEdgeIds.ts:33`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/hooks/useVisibleEdgeIds.ts#L33), [`12 general.ts:69`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/edges/general.ts#L69) |

### Cards and handles

| Need | Verdict | Source |
|---|---|---|
| Ports as data (`node.handles`) | **Half.** React Flow reads them. Once the card is in the page, a `ResizeObserver` measures it and replaces them with what it finds in the DOM. A card of known size that draws no handle elements then loses all its cables, in 12 and in 13 (measured). So keep the elements in place. **Source** to skip measuring | [`12 store.ts:79`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/store.ts#L79), [`12 useResizeObserver.ts:23`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/NodeRenderer/useResizeObserver.ts#L23), [`12 store.ts:469`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/store.ts#L469) |
| Cards with 50 ports | **Works.** In 12 each handle is a component that listens to the whole store. When a card is measured, each handle costs one `getBoundingClientRect`. In 13 a handle listens only to connections that concern it | [`12 Handle:119`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Handle/index.tsx#L119), [`12 dom.ts:81`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/dom.ts#L81), [`13 pubsub.ts:54`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/store/pubsub.ts#L54) |
| Place and direction of a handle | **CSS** puts it anywhere on the card. The direction is one of four sides, and the cable starts in the middle of that side of the handle. Our edge may start elsewhere | [`12 utils.ts:8`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/types/utils.ts#L8), [`12 positions.ts:115`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/edges/positions.ts#L115) |
| What the wrapper adds | One `div` with position, `z-index`, `pointer-events`, visibility, classes, ARIA and event handlers. **Props** `style`, `className` and `domAttributes` change most of it; `width` and `height` win over `style`. The element itself and its `translate()` are fixed | [`12 NodeWrapper:184`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/NodeWrapper/index.tsx#L184) |
| Resizing | **Component** `NodeResizer`, with `shouldResize` to refuse a size. It snaps to the canvas grid; for another step, set the size from our own control | [`12 XYResizer.ts:331`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xyresizer/XYResizer.ts#L331), [`12 XYResizer.ts:141`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xyresizer/XYResizer.ts#L141) |
| Children inside a parent | **Props** `parentId` and `extent`. A child is always drawn above its parent. In 12 the parent must come first in `nodes` (our pitfall 58); 13 drops that rule | [`12 store.ts:309`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/store.ts#L309), [`12 store.ts:225`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/utils/store.ts#L225), [`13 store.ts:263`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/system/src/utils/store.ts#L263) |
| Our own snap while dragging | **Props.** `snapGrid` is one grid for the whole canvas. React Flow keeps its own unsnapped count of the drag and only reports positions, so `onNodesChange` can put a rack unit in their place before we store them (inference from the code; today we preview the unit and write it on drop) | [`12 XYDrag.ts:166`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xydrag/XYDrag.ts#L166), [`12 store:221`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/store/index.ts#L221) |
| Selection and multi-selection | **Props**, and every selection passes through our change handlers. The selection box finds cards, and cables only through their cards | [`12 Pane:221`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/Pane/index.tsx#L221), [`12 Pane:230`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/Pane/index.tsx#L230) |

### Store and viewport

| Question | 12.12.0 (ours) | 13.1.0 |
|---|---|---|
| Subscriptions of React Flow | One per card [`12 NodeWrapper:44`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/NodeWrapper/index.tsx#L44), one per handle [`12 Handle:119`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Handle/index.tsx#L119), three per cable [`12 EdgeWrapper:39`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/EdgeWrapper/index.tsx#L39). Each runs on every change of the store | A card listens to itself [`13 NodeWrapper:43`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/components/NodeWrapper/index.tsx#L43), a cable to itself and its two cards [`13 EdgeWrapper:68`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/components/EdgeWrapper/index.tsx#L68), a handle to its own connection state [`13 Handle:116`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/components/Handle/index.tsx#L116) |
| Every step of a pan | The new transform goes into the one store, so every selector of every card, handle and cable runs [`12 ZoomPane:64`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/ZoomPane/index.tsx#L64) | The transform has a store of its own [`13 ZoomPane:63`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/container/ZoomPane/index.tsx#L63) |
| Every step of a drag | Our change handler, then `setNodes` goes through all nodes and runs all selectors [`12 store:120`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/store/index.ts#L120) | `setNodes` still goes through all nodes, then wakes only the changed cards and their cables [`13 store:157`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/store/index.ts#L157) |
| `updateNodeInternals` | Measures the card and all its handles, goes through all nodes and wakes everything [`12 store:194`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/store/index.ts#L194), [`12 store:201`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/store/index.ts#L201) | Measures the same, wakes only the cards it measured [`13 store:209`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/store/index.ts#L209) |
| zustand | 4, beside the 5 of our app [`12 package.json:66`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/package.json#L66) | 5, so one copy can serve both [`13 package.json:69`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/package.json#L69) |
| Tree shaking | None that helps. The package is one file, and statements such as `X.displayName = …` at its top level keep the components [`12 ConnectionLine:134`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/ConnectionLine/index.tsx#L134). Importing only `applyNodeChanges` brings 181 KB (58 KB gzip), as much as the whole canvas (measured) | Worse. Importing only `Position` brings 246 KB (85 KB gzip), all of it (measured) |
| Pan and zoom | d3-zoom on the pane, d3-drag on each card, both in `@xyflow/system` [`12 XYPanZoom.ts:83`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xypanzoom/XYPanZoom.ts#L83), [`12 XYDrag.ts:306`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xydrag/XYDrag.ts#L306). Props and the `nopan`, `nowheel` and `nodrag` classes steer them; the filter that decides is fixed [`12 filter.ts:33`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xypanzoom/filter.ts#L33) | The same |
| Transform | One CSS `translate() scale()` on the viewport, written without rendering React [`12 Viewport:40`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/container/Viewport/index.tsx#L40) | The same [`13 Viewport:40`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/container/Viewport/index.tsx#L40) |
| Touch | Connecting, dragging, panning and pinching work. A second finger aborts a drag [`12 XYDrag.ts:330`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/system/src/xydrag/XYDrag.ts#L330). The grips at a cable's ends have no touch handler [`12 EdgeAnchor.tsx:45`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/src/components/Edges/EdgeAnchor.tsx#L45) | The same [`13 EdgeAnchor.tsx:45`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/components/Edges/EdgeAnchor.tsx#L45) |

Our components add to this. In 12, `hardware-node.tsx` holds three more subscriptions per card, and `custom-edge.tsx` five per cable plus one per label. With 1000 cards, 1000 cables and 10 ports per card, one store change runs more than 20,000 selectors (counted in the source).

### Moving to 13

- **`@tisoap/react-flow-smart-edge` breaks the build.** Our 4.13.1 and the newest 5.0.1 import `useStore`, which 13 no longer exports, although they declare `>=12`. Rollup stops with "useStore is not exported" (measured with 5.0.1). The [request to support 13][se74] is open. We only need it for the "smart" routing option, so our own routes would replace it.
- **Our code.** 14 calls of `useStore` and 3 of `useStoreApi` move to the new store hooks. `onNodesChange` gets a `NodeChangeset` and no longer an array, and `applyNodeChanges` is no longer exported, which our copy in `lib/flow-changes.ts` is tested against ([migration guide][mig]).
- **Quiet changes.** A `fitView` padding without a unit now means pixels, and `visual-builder.tsx` passes `0.35`. Selected cables rise above others by default. React Flow's styles are in a CSS layer ([migration guide][mig]).
- **Size.** About 27 KB more after gzip (measured).

## How a fork would work

**Repository.** One pnpm and Turborepo monorepo. 12 builds with Rollup [`12 package.json:57`](https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/packages/react/package.json#L57), 13 with tsdown and the React Compiler [`13 tsdown.config.js:18`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/tsdown.config.js#L18).

| Package | Lines in 12.12.0 | Lines in 13.1.0 | Change in the 12 months to 29 December 2026 |
|---|---|---|---|
| `packages/react` | 11,784 | 11,871 | 582 commits, +5,763 −3,047, 16 releases |
| `packages/system` | 6,615 | 8,265 | 438 commits, +5,249 −1,374, 13 releases |
| `packages/svelte` | 7,778 | 8,238 | |
| `packages/vue` | not yet there | 11,192 | |

Counted with `wc` and `git diff` over `src`, without test files for the line counts. The step from 12.12.1 to 13.1.0 alone touched 95 files of `packages/react/src` and removed 2,495 lines.

**Licence.** [MIT][lic]. We have to keep the copyright notice and the licence text in every copy or substantial part. That is all it asks. `lib/flow-changes.ts` already does so for the three functions we copied. MIT code may go into our AGPL-3.0 project.

**Attribution.** The licence does not ask for the "React Flow" link on the canvas. The maintainers [ask][attr] that only subscribers remove it, and say themselves that removing it is ["100% legal to do so under our MIT License"][money]. A fork changes nothing about that request. We show the link today.

| Way | What it costs | What can go wrong |
|---|---|---|
| **Custom edges and nodes** (now) | Only our own routing | Two limits stay: leaving out cables by box, and measuring |
| **npm patch** | A few lines, redone at each upgrade | Works on 12, whose published file is readable. The published file of 13 is minified to 3 lines, so a patch there is not reviewable. 13 also ships its `src`, which we could build ourselves [`13 package.json:25`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/package.json#L25) |
| **Our copy of `packages/react`** on the published `system` | 11,900 lines, our own build | Each release of `react` pins one exact version of `system`, so both move together. 13 is written for the React Compiler: its hooks pass a new `subscribe` function on every render and count on the compiler to keep it [`13 useNodes.ts:53`](https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/react/src/hooks/useNodes.ts#L53). Without that build step we lose part of the speed (inference) |
| **Full fork** | 20,000 lines and a monorepo | About 11 commits a week touch `react` alone. The forks we found stopped merging |
| **Our renderer on `@xyflow/system`** | The size of `packages/svelte` or `packages/vue`: 8,000 to 11,000 lines | Its README says it is ["not intended for use with unrelated libraries"][sysreadme]. It went from 0.0.x to 1.0 in November |
| **Our own engine** | All of that, plus pan, pinch, drag, connect, keyboard and screen reader support | We would maintain a canvas library beside a network planner |

## Who did it

We looked for patches, forks and posts on GitHub and the web. We found small patches, abandoned forks and a few departures, but **no product that keeps up a real fork of React Flow**. Private code is invisible to us.

| Who | What they did | How they keep up |
|---|---|---|
| **[LikeC4][lc]**, architecture diagrams, closest to us | No fork and no patch of React Flow: 12.12.1 as published. Its custom edge has [corners the user drags][lcpts], stores them in the edge's [`data`][lcdata], and [moves parallel runs 12 units apart][lctracks] in a pure function | Ordinary upgrades |
| **[Onlook][onlook]** | Patch of 12.11.2: collects size measurements until the next frame. Our `lib/node-internals.ts` does something similar from outside | Pinned to one version |
| **[rune-langium][rune]**, a tiny project | The same change for 13.0.3, added in front of the minified file | Pinned to one version |
| **[Garcon][garcon]** | Patch of `system` 0.0.83 for Svelte Flow: cancels a drag or connection in progress | Pinned to one version |
| **[Artemis][artemis]** (TU Munich) | No patch. Forces zustand 5 onto React Flow 12 to avoid the second copy | A line in the package manager's settings |
| **[Krea][krea]** | Fork of Svelte Flow that puts cards into the page in batches | Last change January 2026, 1,165 commits behind |
| **[Evidence Prime][evp]** | Fork of version 9 with break points in edges and resizing | Last change of their own April 2023, 5,093 commits behind |
| **[Vikadata][vika]** | Fork of version 9 that skips edges off the screen | Last change October 2021, 5,028 commits behind |
| **Vue Flow** | A port with a core of its own. In version 2 it [moved onto `@xyflow/system`][vue] and into the xyflow repository | Joined upstream |
| **[Solid Flow][solid]** | Its own renderer for Solid on `@xyflow/system`, about 16,000 lines | Pins one `system` version |
| **[Unkey][unkey]** | Wrote its own, without dragging or connecting, for one tree-shaped view. Its advice to others: "Probably not" | Owns it |
| **[Flow-Like][flowlike]** | Draws with Rust and WebAssembly since October 2026, still marked preview. React components stay for rich controls, and React Flow is the fallback | Two renderers |
| **[Cherry Studio][cherry]** | Open pull request to replace React Flow by Canvas 2D. The first reason given is the endless dash animation, our pitfall 41 | Not merged |

"Commits behind" is GitHub's comparison with `xyflow:main` on 1 January 2027. The repositories do not say whether the products still use these forks.

## Cable routing

Our case: a cable leaves a port at the bottom of one card and enters a handle on top of another, in builds of up to 1000 devices. Most cables form a tree, and the layout engine already promises that those do not cross and do not run over cards. What is missing is a lane for each cable, and routes for the rest.

| Option | Licence | Size | Speed | Worker | Fit |
|---|---|---|---|---|---|
| **libavoid** through [libavoid-js][avoid] 0.5.0 | LGPL 2.1 or later; the [C++ authors][adapt] also sell another licence | 476 KB wasm + 60 KB JS (199 KB gzip) | See below | Yes | The best match on paper: ports with a direction, cards as obstacles, parallel cables nudged apart. Too slow for us |
| **[elkjs][elk]** 0.12.2 | EPL 2.0 or GPL 3.0 or later | 1.6 MB (474 KB gzip) | Not stated | Yes, built in | Poor. Its layouts [place the cards themselves][elkblog]. ELK's router for fixed cards is libavoid as a separate program, and elkjs does not contain it |
| **[JointJS routers][jr]**, `@joint/core` 4.3.5 | MPL 2.0 | 476 KB | Not stated | No; [main thread only][javoid] | `manhattan` avoids cards, but routes [each link in isolation][javoid]. Tied to JointJS's own graph |
| **[`@joint/router-avoid`][javoid]** | MPL 2.0, on libavoid-js | as libavoid | as libavoid | Yes | Tied to JointJS. Does not support user-placed bend points |
| **[maxGraph][maxg]** 0.25.4 | Apache 2.0 | 7.2 MB unpacked | Not stated | Not stated | Its Manhattan router finds the shortest way around cells for one edge at a time. No line jumps in the package |
| **[draw.io line jumps][drawio]** | Apache 2.0 | part of one 65,000-line file | A comment in the code: 2,000 connectors with almost a million jumps open in under 3 s | No | A good model for jumps only: each edge is compared with the edges drawn before it, found through a grid |
| **[react-flow-smart-edge][se]** 5.0.1 (we have 4.13.1) | MIT | 70 KB and its worker | [750 cards, 1,125 edges: first pass about 2.2 s][se], in the worker | Yes, from 5 | Avoids cards, keeps bend points, draws [jumps][hops] in O(n²). Routes each edge alone; its docs describe no lanes. Does not build with 13 yet |
| **Our own**, in `lib/layout/route.ts` | ours | small | [About 6 ms per pointer move for 43 cables, 117 ms for 991](#what-a-prototype-showed) | Yes, it is pure code | It knows the rows of the tree, so the space between two rows is a channel and each cable in it gets a lane |

[JointJS's `jumpover` connector][jump] also draws line jumps, as arcs or gaps.

**libavoid is too slow for a whole build.** Its method is the one of Wybrow, Marriott and Stuckey: a [graph of free lines, the best path through it, then nudging][gd09].

| Who measured | Graph | Time |
|---|---|---|
| [The authors, 2009][gd09] | 100 cards, 99 cables | 0.24 s |
| | 305 cards, 413 cables | 2.0 s |
| [EditLens, 2016][editlens] | 300 cards, 600 cables | nearly 20 s |
| [libavoid-js issue 51][av51] | 40 cards, 90 cables, version 0.4.5 | 0.19 s |
| | the same, version 0.5.0 | 0.87 s; a fix is merged and not released |
| We, C++ code with that fix, compiled for the machine | 100 cards in our tree shape, 99 cables | 23 s with the default options, 0.6 s without `performUnifyingNudgingPreprocessingStep` |

In our test, moving one card cost as much as the first pass. A [2014 paper][d14] by the same authors describes a faster graph; we could not read its figures. An experienced user of libavoid in React Flow puts the limit for live use at [50 to 100 cards][dberlin]. Running it in a worker keeps the page responsive but leaves the cables behind the card.

**Licences.** We are AGPL-3.0. LGPL 2.1 allows a copy to be used [under a later GPL][lgpl] (section 3), so libavoid is possible (inference, not legal advice).

**React Flow's own examples.** [Edge Routing][exroute] (built on libavoid) and [Editable Edge][exedit] (bend points) are **paid**: they need React Flow Pro, [from $169 a month][attr]. The [Pro licence][prolic] forbids passing the examples on as examples. HLBuilder's source is public, so this code does not belong in it (inference). Free are [Custom Edges][excustom], [Custom Connection Line][exline], [Reconnect Edge][exrecon] and [Edge Intersection][exinter].

## What the maintainers say

- **Routing around cards:** ["not planned as a built-in feature for the library but we might publish it as a pro example"][m4766] (April 2025). It is one now.
- **Overlapping cables:** ["we don't have smart edge routing … You could implement a custom edge"][m2757] (2023). The position has not changed.
- **Large graphs:** ["React Flow wasn't built for huge graphs"][m4239a], but they want better support. Their own measurement on 2,500 nodes: [finding what is visible takes 0.25 ms, rendering it again 80 ms][m4239b]. Mounting components is the bottleneck, not the search.
- **Cables on a canvas:** the same comment calls it a possible way around React's cost. A branch [`canvas-edges`][canvas] tried it for Svelte Flow; its last commit is from January 2024 and it was never merged.
- **Leaving out what is off the screen:** the maintainers call it [all or nothing][m3883], because it pays off only when every card has a fixed size and its handles as data, and they consider softening that. A margin around the screen and an [own test for edges][i6080] are open wishes.
- **Performance work** was the main content of 13: [separate stores, hooks for a single node or edge, the React Compiler][rf13]. Ideas for it came from an outside contributor, and the team built on them.
- **Contributions:** the core team decides what goes in and asks people to [talk to them before a pull request][contrib].
- **Roadmap:** we found no public one.

## What a prototype showed

The branch `prototype/cables-and-cards` tests the advice above on HLBuilder itself, on React Flow 12.12.0 with no change to its source. `features/builder/prototype/cable-router.ts` routes all cables at once. `cable-layer.tsx` draws them in one SVG under the cards, in a `ViewportPortal`. React Flow keeps the edges for selecting, deleting and connecting, and draws only those inside a rack.

**It works without a fork:** lanes, routes around cards, gaps where cables cross, a cable bent by hand that keeps its bend when its card moves, tracing a cable from a port, and cards with numbered ports. Delete, undo and the line while connecting still work.

One homelab of 26 devices and 43 cables, in numbers taken from the lines as drawn:

| | After Polish, today | After Polish, prototype | Moved by hand, today | Moved by hand, prototype |
|---|---|---|---|---|
| Cables that lie on another cable | 34 | 2 | 33 | 2 |
| Most cables on one line | 10 | 2 | 8 | 2 |
| Cables that run under a card | 6 | 0 | 19 | 0 |
| Crossings | 113 | 125 | 157 | 177 |

The two that still share a line are two Wi-Fi clients of one radio. Crossings go up because cables that lay on each other did not count as crossing. In the canvas moved by hand, 17 cables stay closer than 2 px when the cards keep the size they have today: the space between two rows is too small for that many lanes, so the layout engine has to leave room for them.

## What came of it

HLBuilder now runs on React Flow 13.1.0, unpatched. All cables of a canvas are routed by one module, `features/builder/lib/cables/` (`docs/agents/cables.md`). React Flow still draws one element per cable, so selecting, deleting and the keyboard stay its work.

A build of 1000 devices, production builds on this server under load, median of three rounds of 60 pointer moves:

| | Open | Drag a card | Pan |
|---|---|---|---|
| 1.7.0, React Flow 12 | 9.2 s | 20.3 s | 53.6 s |
| The same code on React Flow 13 | 4.5 s | 13.8 s | 47.9 s |
| Lanes and front panels on 13 | 3.5 s | 7.5 s | 9.2 s |

- **Lanes hold on arranged networks.** On 1000 random networks with 62,481 cables, no cable ran under a card, and no two cables of the tree shared a line or crossed. The layout engine leaves room for the lanes.
- **Routes cost what a drag touches.** Routing one move of a dragged card takes about 2.5 ms among 300 devices and 8 ms among 1000 (median of 60 moves on five random networks, in Node, without drawing). The slowest single move took 35 ms.
- **Bends are stored** with the cable, relative to its source port.

## How we measured

All on this server, in Docker, with other work running. The numbers show proportions, not what a user sees.

- **Canvas.** A test flow without HLBuilder's components: 1000 plain cards with 10 handles each and 999 straight cables, production build, headless Chromium without a GPU, 60 pointer moves. Script time comes from Chrome's own counters, as the range over the rounds (five for plain cards, two for the others). Whole browser time includes style, layout and painting.

| | Pan, script | Pan, whole | Drag, script | Drag, whole |
|---|---|---|---|---|
| 12.12.0 | 0.85–1.03 s | 5.3–5.8 s | 5.8–7.0 s | 8.7–10.2 s |
| 12.12.0, cables in one SVG | 1.03–1.09 s | 5.1–5.4 s | 4.8–5.1 s | 8.6–8.7 s |
| 12.12.0, only what is visible | 0.33–0.34 s | 1.3 s | 1.5–1.6 s | 2.3–2.4 s |
| 13.1.0 | 0.02–0.03 s | 4.3–5.1 s | 2.3–2.6 s | 5.4–6.3 s |
| 13.1.0, cables in one SVG | 0.02 s | 4.2–4.3 s | 2.1–2.3 s | 5.0–5.7 s |
| 13.1.0, only what is visible | 0.03–0.04 s | 1.1 s | 0.9 s | 1.7–1.8 s |

- **Ports as data.** 100 cards with `handles` and a known size, and no handle element in the page: no cable was drawn, in both versions. With the elements present, all were.
- **Bundle size.** Rollup with terser, React left out.
- **libavoid.** Cards of 220 × 120 in rows, up to 10 below each switch, cables from the bottom to the top, 10 units around cards and 6 between cables. One layout only; another could be faster.

**Not established:**
- What leaving out cards saves with our real cards, which cost more to put into the page while panning.
- Whether a canvas or WebGL layer would do better than the single SVG.
- What is inside the paid examples.

[i6080]: https://github.com/xyflow/xyflow/issues/6080
[p5826]: https://github.com/xyflow/xyflow/pull/5826
[se74]: https://github.com/tisoap/react-flow-smart-edge/issues/74
[mig]: https://reactflow.dev/learn/troubleshooting/migrate-to-v13
[lic]: https://github.com/xyflow/xyflow/blob/3d35b57317576b0916c0bfeaaedd573aaacc2839/LICENSE
[attr]: https://reactflow.dev/remove-attribution
[money]: https://xyflow.com/blog/asking-for-money-for-open-source
[sysreadme]: https://github.com/xyflow/xyflow/blob/fc211d90dcdf7cf41d5380d568c09343cd34a4d4/packages/system/README.md
[lc]: https://github.com/likec4/likec4/tree/822802aa2f5f4425dcd88170c22035bb08467478/packages/diagram/src
[lcpts]: https://github.com/likec4/likec4/blob/822802aa2f5f4425dcd88170c22035bb08467478/packages/diagram/src/likec4diagram/custom/edges/useControlPoints.ts
[lcdata]: https://github.com/likec4/likec4/blob/822802aa2f5f4425dcd88170c22035bb08467478/packages/diagram/src/likec4diagram/custom/edges/RelationshipEdge.tsx#L181
[lctracks]: https://github.com/likec4/likec4/blob/822802aa2f5f4425dcd88170c22035bb08467478/packages/diagram/src/utils/edge-tracks.ts#L17
[onlook]: https://github.com/onlook-dev/onlook/tree/82402817babd73d42ae4ad4e7f1184424c708bb6/patches
[rune]: https://github.com/daikonic-org/rune-langium/tree/master/patches
[garcon]: https://github.com/cfal/garcon/tree/1774332e1ea1710c336cbbbc3634926d8d17c820/patches
[artemis]: https://github.com/ls1intum/Artemis/blob/35d1792c6d65e260a11c39fae8a9dac0fa826260/pnpm-workspace.yaml#L91
[krea]: https://github.com/krea-ai/xyflow
[evp]: https://github.com/evidenceprime/react-flow
[vika]: https://github.com/vikadata/react-flow
[vue]: https://xyflow.com/blog/vue-flow-joins-xyflow
[solid]: https://github.com/dsnchz/solid-flow
[unkey]: https://www.unkey.com/blog/unkey-flow
[flowlike]: https://flow-like.com/blog/wasm-workflow-renderer
[cherry]: https://github.com/CherryHQ/cherry-studio/pull/30741
[avoid]: https://github.com/Aksem/libavoid-js
[adapt]: https://github.com/mjwybrow/adaptagrams
[elk]: https://github.com/kieler/elkjs
[elkblog]: https://eclipse.dev/elk/blog/posts/2022/22-11-17-libavoid.html
[jr]: https://docs.jointjs.com/api/routers/
[javoid]: https://docs.jointjs.com/learn/features/automatic-layouts/standalone-link-routing/
[jump]: https://docs.jointjs.com/api/connectors/#jumpover
[maxg]: https://github.com/maxGraph/maxGraph/blob/679881057fcd7e5bd4e58c11c2d88dbee7d45789/packages/core/src/view/style/edge/Manhattan.ts
[drawio]: https://github.com/jgraph/drawio/blob/c469b6c967fa21b18da2ceb4124e20587dcbdc23/src/main/webapp/js/grapheditor/Graph.js#L39102
[se]: https://github.com/tisoap/react-flow-smart-edge
[hops]: https://tisoap.github.io/react-flow-smart-edge/docs/options/hops
[gd09]: https://people.eng.unimelb.edu.au/pstuckey/papers/gd09.pdf
[d14]: https://link.springer.com/chapter/10.1007/978-3-662-44043-8_4
[editlens]: https://arxiv.org/html/1612.05064v1
[av51]: https://github.com/Aksem/libavoid-js/issues/51
[dberlin]: https://github.com/xyflow/xyflow/issues/4766#issuecomment-2661636627
[lgpl]: https://github.com/Aksem/libavoid-js/blob/master/LICENSE
[exroute]: https://reactflow.dev/examples/edges/edge-routing
[exedit]: https://reactflow.dev/examples/edges/editable-edge
[excustom]: https://reactflow.dev/examples/edges/custom-edges
[exline]: https://reactflow.dev/examples/edges/custom-connectionline
[exrecon]: https://reactflow.dev/examples/edges/reconnect-edge
[exinter]: https://reactflow.dev/examples/edges/edge-intersection
[prolic]: https://xyflow.com/pro-license
[m4766]: https://github.com/xyflow/xyflow/issues/4766#issuecomment-2792237511
[m2757]: https://github.com/xyflow/xyflow/discussions/2757
[m4239a]: https://github.com/xyflow/xyflow/issues/4239#issuecomment-2104854499
[m4239b]: https://github.com/xyflow/xyflow/issues/4239#issuecomment-2194870473
[canvas]: https://github.com/xyflow/xyflow/tree/canvas-edges
[m3883]: https://github.com/xyflow/xyflow/issues/3883#issuecomment-3406358000
[rf13]: https://xyflow.com/blog/react-flow-13-major-release
[contrib]: https://github.com/xyflow/xyflow/blob/main/CONTRIBUTING.md
