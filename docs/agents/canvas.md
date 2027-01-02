# Drawing the canvas

The canvas is the one screen that can keep a processor busy for as long as its tab is open, and people plan builds of 1000 devices. These rules keep it cheap. `features/builder/canvas-idle.test.ts` checks in the source what can be checked there.

Main sources in `frontend/src/features/builder/`: `components/visual-builder.tsx` (`Flow`), `hardware-node.tsx`, `panel-card.tsx`, `canvas-grid.tsx`, `hooks/use-canvas-moving.ts`, `lib/panel-card.ts`, `lib/node-internals.ts`, `lib/flow-changes.ts`, `lib/cable-badges.ts`. Cables have a guide of their own (`cables.md`).

## Rules

- **An idle canvas draws nothing** (pitfall 41).
- **A drag renders what moves** (pitfall 42). What hangs below `Flow` and does not depend on where the cards are is `memo`.
- **A pan moves a picture.** `CanvasGrid` is a tiled background on a layer of its own, painted again only when the zoom changes. While the view moves, `useCanvasMoving` gives the viewport `will-change: transform`, and takes it away 250 ms later, because a layer keeps the sharpness it was drawn with.
- **Panels over the canvas are solid.** A `backdrop-filter` is worked out again for each frame the canvas moves.
- **Cards far away are drawn far.** Below `FAR_ZOOM`, or well off the screen, a card is only its frame and name, at the size React Flow measured and with all its handles, so cables keep their ends and nothing is measured again. A build of more than `FAR_START_CARDS` cards starts that way.
- **Worked out once per graph.** The badges of lines and bonds, what each rack shows, simple mode and the outlines of the sites are computed in `Flow` and reach cards and cables in their data. A card or cable does not read the store for them. The number of cables at a card comes from `connectionCount` (`lib/node-internals.ts`), which counts once per array of cables.
- **The store does not import React Flow.** The sidebar reads the store on every page, and `@xyflow/react` would bring about 250 KB into the entry script. For the same reason what the store or the layout engine needs of the cables and cards is in leaves (`lib/cables/distances.ts`, `lib/cables/bend-data.ts`), not beside the router. `lib/flow-changes.ts` is a copy of the three functions the store needs, tested against the installed library. The canvas hands the store plain arrays of changes, not React Flow's changesets.
- **Our styles win over React Flow's.** Its stylesheet sits in the cascade layer `xyflow`, between Tailwind's `base` and `components` (the first line of `index.css` sets the order). Any utility class on a handle therefore takes effect, also a size.
- **A dialog loads when it opens.** The large dialogs over the canvas are `React.lazy` and mounted only while their store says open. Those of the library (Proxmox, inventory) are not. `useCloseDialogsOnLeave` closes them when the builder unmounts. A panel does not close itself in an unmount effect, because StrictMode mounts it twice and it would close as it opens.
- **What floats over the canvas follows the canvas, not the window.** The rack view can leave the canvas 360 px wide, so the header, the library and the shortcut bar use container queries and the header's measured height. What floats carries `data-hide-export="true"`, or it ends up in an exported diagram.
- **The canvas header** holds only what is used while editing: the project menu, Addresses, Traffic, Table, Polish and View. Everything else goes into the project menu, because the header has to fit beside the resource dashboard with the assistant panel open on a Full HD screen.

## Cards

A device is drawn as its front panel (`panel-card.tsx`), or as the classic card when `edgePreferences.cards` says so. Settings offers the classic one; a classic rack always holds classic cards.

- **What a panel says and how large it is come from one function**, `panelCard` in `lib/panel-card.ts`. It counts with the line heights of `panel-card.css`, and the card gets its height from it. A plan that was never drawn and a card that is far away are therefore known to the pixel. Change the two files together.
- The View menu hides rows (`hiddenCardRows`). Hidden and not shown is what is stored, so a new row appears for everyone.
- A port is called what the rest of the app calls it (`handleName`): `eth0` prints 0 under its jack, not 1.
- State is the colour of the border and a sign with the reason. There is no light that says all is well.
- Something only the card can say goes into `panelCard`, with its height. Everything else is in the device's properties.

## What it costs

Measured on a production build of 1.6 in a headless Chromium without GPU rasterisation, before the rack view was added. They give the order of magnitude. To judge a change, measure the version before it and the version after it in the same browser on the same machine.

| | |
|---|---|
| Idle, 43 devices | 7% of one core |
| Dragging a card, 120 pointer moves, 43 devices | 4.2 s |
| Panning, 120 pointer moves, 43 devices | 3.1 s |
| Opening 1000 devices until the main thread is quiet | 6.3 s |
| Opening a dialog over 1000 devices, style work | under 250 ms |
| Entry script, gzip | 218 KB |
| Builder chunk, gzip | 140 KB |

## Pitfalls

### Pitfall 28: React Flow's default edge options reach every edge

`defaultEdgeOptions` is merged into controlled edges too. With `animated: true` in it, every cable ran a dash animation for ever, and that animation overrode the stroke style of the path. Keep `animated` out of it.

### Pitfall 41: Nothing on the canvas animates for ever

An animation without an end keeps the browser producing frames, and an open tab then holds one or two cores while nobody touches it. Moving dashes, an animated `filter` and a light that pulses inside a card cannot be handed to the compositor, so each frame paints what they touch.

Show state by colour, weight and shape. Motion that ends is fine (the reveal of a proposal, the glide of Polish, the glow after Apply), and so is a spinner while something is being waited for. Avoid what makes every repaint expensive as well: a `backdrop-filter` over the canvas, or a `drop-shadow()` on a cable or an outline.

### Pitfall 42: What renders on every frame of a drag

React Flow reports a drag as a change of `nodes` on every move of the pointer. Whatever reads all nodes renders that often: `useBuilderStore()` without a selector, React Flow's `useNodes()`. A selector runs on every change even when its component does not render, so it has to be cheap: `state.hasUnsavedChanges()` serialises the whole build.

Take one value with a selector and several with `useShallow`. React Flow keeps its cards, cables, view and options in stores of their own, so read the one that holds the value: a selector of `useNodesStore` does not run while the view moves. What depends on both the cards and the view uses `useCardsAndView` (`lib/flow-stores.ts`). In a cable use `useInternalNode`, which listens to that one card. A node object handed to React Flow stays the same object for as long as nothing in it changed (`drawnNode` in `visual-builder.tsx`), or `memo` on the card is worth nothing. `workspaceStorage` writes to `localStorage` only what differs.

### Pitfall 46: Handles are measured in one batch

To have the handles of a card measured again, use `useBatchedNodeInternals` from `lib/node-internals.ts`, never React Flow's `useUpdateNodeInternals`. That one makes a store update per card, and each update runs the selectors of every card: opening 1000 cards made 1500 of them.

### Pitfall 57: One rule can restyle the whole page

Opening a dialog over 1000 devices once cost 1.2 s of style work, because every element was styled again. Two kinds of rule do that:

- An inheriting custom property set on `html` or `body`. `react-remove-scroll-bar` (from Radix) sets one on `<body>`, and `index.css` registers it with `@property` as not inherited.
- A universal selector beside a combinator, such as `.x > * + *`. Chromium then restyles the page whenever an element is added to `<body>`, which every dialog does. Write it as `> :where(:not(:first-child))`.

Before you add either, record a dialog opening on a large canvas (devtools, Performance, "Recalculate style").
