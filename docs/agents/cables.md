# Drawing cables

How a cable looks and where it runs on a canvas. What a cable may join and carry is in `devices-and-cables.md`, its run inside a rack in `racks.md`, and the room Polish leaves for it in `layout-engine.md`.

`edgePreferences.cables` (the View menu, saved with the account) picks one of four ways:

| | Drawn by | |
|---|---|---|
| `lanes` (default) | `lane-edge.tsx` | Every cable has a line of its own and goes around the cards. |
| `bundles` | `lane-edge.tsx` | The same, but the cables of one device are one thick cable where they run together. |
| `direct` | `direct-edge.tsx` | Each cable on its own, from port to port, curved, in right angles or straight. |
| `tags` | `cable-layer.tsx` | A tag at each port says where its cable leads. The line shows while it is traced or selected. |

`custom-edge.tsx` chooses. A cable that stays inside one rack is always drawn by `direct-edge.tsx`, in the look of the others.

## Lanes

All cables of a canvas are worked out together, by one `CanvasCables` (`lib/cables/canvas-cables.ts`). It listens to React Flow's stores instead of rendering with React, so the cables of a dragged card are in the same frame as the card. Every `<ReactFlow>` has a `<CableLayer>` inside, which starts it.

1. `around.ts` finds the way of each cable around the cards: the usual one (down, along, down) where nothing is in the way, else a search.
2. `exits.ts` gives cables that leave a rack at one height a height each.
3. `lanes.ts` puts cables that share a way side by side, in the order that crosses least. Where that order does not fit, the run with little room goes first: a crossing is easier to follow than lines that touch.
4. `drawing.ts` cuts a hole into the cable that lies lower where two cross: the level one under the upright one, power under the network. It is a real hole, so it looks right on a zone, in every theme and in an exported picture.

`router.ts` runs 1 and 3 and remembers what it did, so a drag costs what the card touches. While a card is dragged, a cable it does not run into keeps its way. When the drag ends, every way is what it would be on a canvas just opened, so the drawing never depends on what was moved before. `cables.test.ts` holds it to this, and to no cable under a card, no two on one line and no crossing in the tree of an arranged network.

- **Look** (`look.ts`): width is speed, colour is the VLAN, dashes are the kind. Everything else is neutral. Words stand only on a cable that is not a plain 1 GbE one.
- **Ports of one radio:** the clients of an access point share its port, so they run on one line and branch off it. They share a tag as well.

## Bundles

Lanes with one difference: `bundleIds` (`lib/cables/bundles.ts`) says which cables are tied together, and `lanes.ts` gives those of one bundle that share a line one lane, as wide as the bundle is thick.

- A cable belongs to the card or rack at the end where more cables come together. Power and data never share a bundle. A tunnel and a radio link are in none, and neither is a cable with bends: pulling one aside takes it out.
- `bundlesOf` takes the routes of a bundle apart into pieces with the same cables in them, and what each cable has alone. Nothing may get lost there: `bundles.test.ts` finds every cable along its whole way.
- A piece is drawn by the first of its cables in the order of the edges, so it lies under the others, which are drawn a little way into it. It ends flat for the same reason: a round end would cover the cables that turn off there.
- Its thickness is how many cables it holds (`bundleWidth`), and its colour that of the cables when they all have one.
- Pointing at a piece traces all cables in it, and a click selects them all. One cable is picked at its own ends.

While a proposal is reviewed every cable has a lane, so that each shows what happens to it.

## Tracing

One listener on the canvas follows the pointer and the keyboard (`useCableTracing`). Over a port, a cable, a bundle or a card it shows where the cables lead and dims the others; a card waits 150 ms, so crossing the canvas does not flicker. Selecting only highlights. Nothing is traced during a drag or while connecting, and a finger selects instead.

A cable or card never listens by itself, and nothing about tracing is in React state of the canvas.

## Bends

A selected cable is pulled out of its way by its grips, or by the cable itself with a mouse. Its corners are stored with it (`edges.bends`), relative to its source port, so they move along with that device. They are drawing data for the owner: no rule reads them and LLM tools do not set them. Polish takes them away in its undo step, because they fitted the old places. Bends that no longer fit the ports are ignored.

`MAX_BENDS` in `lib/cables/bends.ts` and `maxCableBends` in `build_service.go` are the same number.

## Pitfalls

### Pitfall 59: A cable goes by the ports it joins

Every save gives all cables new ids. What outlives a save on the canvas (the traced cable, the lanes, where its buttons stand) uses `cableKey`, made of the two devices and handles. The id is only for talking to React Flow.

### Pitfall 60: An exported picture loses the classes inside an `<svg>`

`html-to-image` copies an `<svg>` as it is written. A class, a theme token or a rule of ours does not reach the picture, and a path without `fill` turns black. `inlineCableStyles` writes the styles onto the cables for the export and takes them off again. A new kind of line on the canvas has to be in its selector.

### Pitfall 61: One opacity on all cables puts some under their rack

React Flow lifts a cable that ends in a rack over the rack's panels with a `z-index` of its own. An `opacity` on the element around all cables makes a stacking context, and those cables drop under the rack. Dim each cable by itself.
