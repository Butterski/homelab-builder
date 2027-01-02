# Layout engine

`frontend/src/features/builder/lib/layout/` arranges the canvas for Polish and for the three planners. It is a pure module: no React, no store, no dependency. A graph library was left out on purpose. The canvas draws each cable itself, so what a library promises about its own routes would not hold here, and none can express a rack whose inside must not move.

`from-flow.ts` turns the canvas into a graph, `units.ts` groups what moves as one (a card, or a rack with everything in it), `structure.ts` builds a tree from the direction of the cables, `place.ts` packs it from the bottom up, `route.ts` draws the cables, and `metrics.ts` counts what went wrong.

## What it promises

`layout.test.ts` holds it to this on fixtures, on the output of the planners and on random networks:

- No two cards or racks overlap.
- No two cables of the tree cross, and none runs over a card.
- A second run moves nothing, and the order of the input does not matter.
- Adding one device does not reshuffle the rest.
- 300 devices are placed within the test's time budget.

The engine leaves room for the way cables are drawn (`LayoutOptions.cables`, `cable-room.ts`): for lanes as many as a hub has cables going one way, for a bundle as thick as it gets, for tags as long as the longest name. The cables themselves are then the router's (`cables.md`). `cables.test.ts` checks the promises about cables in lanes on the same random networks (`testing/networks.ts`).

It does not promise this for a secondary link (a UPS feeding several rows, a second uplink, the cable that closes a loop), for cables inside one rack, or for a cable between two ports. Those are counted apart (`otherCrossings`, `otherCableHits`, `wrappedCables`). With direct cables drawn curved or straight the promise about cables does not hold; the others do.

## Worth knowing

- A cable is directed by its handles: the end on `ethN` is above, the end on `target-0` below. What only feeds others, such as a UPS or a second modem, stands beside what it feeds.
- A row that gets too wide folds: every second branch moves to a lower tier. `chooseFoldWidth` takes the first width whose drawing fits a screen well enough.
- `hierarchy` and `compact` are the same tree with other spacing (`SPACING`).
- A rack is one unit at the size of `rackBox`. The cables of mounted devices use `lib/rack/cables.ts`, the function the canvas uses.
- The planners arrange with the sizes of `estimateNodeSize`, because nothing is measured yet. For a front panel that is its real size; for a classic card a guess on the tall side. `guessCardsAs` tells it which of the two the account draws.
- `pictureOf` draws thumbnails without the metrics, which are most of the cost.
- `clearance` in `place.ts` is the hot loop. It walks the placed items newest first and skips those that cannot matter. After changing it, compare the drawings before and after.

Numbers say that a layout has no crossings, not that it looks right. To see every fixture in both styles, and to run more random networks after a change:

```bash
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  -e LAYOUT_PREVIEW=/repo/layout-preview.html -e LAYOUT_SEEDS=2000 \
  node:22-alpine npx vitest run src/features/builder/lib/layout
```

Delete the HTML file afterwards.

## Pitfalls

### Pitfall 22: The engine routes cables like the canvas, or its promises are worth nothing

What the engine says about a direct cable is computed from `cableRoute`, which is true only while the canvas draws the same line. The bend of a step cable therefore comes from one function, `stepBusY` in `route.ts`, used by the engine and, through `lib/cable-path.ts`, by `direct-edge.tsx` and `proposal-edge.tsx`. Do not change the path in an edge component alone. Lanes do not follow that route: what Polish tells the user about them is counted with the router itself (`describeCables`). `route.test.ts` compares the engine's points with React Flow's own, so an upgrade that changes its routing fails there.
