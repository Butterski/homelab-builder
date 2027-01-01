# Racks

A rack is an elevation drawn to scale: 1U is 36 px, and the equipment of a 19-inch rack is 360 px wide. A mounted device is a front panel as tall as its units, with its ports on it. When something is mounted at the back, or the owner asks for it, the rear stands beside the front. The rack view shows one rack, zoomed in, beside the canvas. A rack made before the elevation existed is a classic rack.

Sources: in `frontend/src/features/builder/`, `lib/rack/` and the components `rack-node.tsx`, `rack-panel.tsx`, `rack-fields.tsx`, `rack-art.tsx`, `rack-view/` and `classic-rack-node.tsx`; in `backend/internal/`, `rack/` and `services/` (`rack_validation.go`, `topology_ops_rack.go`, `classic_racks.go`).

## What is stored

- **Rack:** `rack_size` (1 to 60 units, 24 by default), `rack_width` (19 or 10), `rack_numbering` (`top` puts U1 at the top; otherwise it is at the bottom), `rack_show_rear`, `rack_items`.
- **Accessories** (`rack_items`): patch panel, blanking panel, shelf, cable manager, brush panel. They are not devices: they take units and have no cables. Only the owner writes them.
- **Mounted device:** `parent_id` is the rack. `rack_position` is the row its top takes, counted from 0 at the top of the rack whatever the numbering. Then `rack_units` (else the default of its type), `rack_face`, `rack_half` and `rack_depth`. A PDU with `rack_mount: 'side'` is a vertical strip in a side channel and takes no units.
- Floor types (console, LAN table, outlet, generic device, Internet), racks, VPS and parts cannot be mounted.
- A device taken out on the canvas keeps `rack_half`, so it goes back into a half; one taken out by a proposal loses it. The save checks rack keys only on mounted devices.

## Rules

- **Clash.** Two things clash when their rows overlap, they overlap sideways, and they are on the same face or one of them fills the depth. Strips clash only with strips in the same channel of the same face.
- **Shelf.** A device stands on a shelf and shares its units when it is on the same face, within the shelf's width and with its bottom at or above the shelf's lowest unit. Any other accessory clashes with a shelf. A device dropped near a shelf goes to empty units unless it is put on the shelf itself.
- **Width.** A form factor like "1U rack" means a 19-inch device, unless it names 10 inches. Such a device is refused in a 10-inch rack, on the canvas and by the change-set engine. One already stored is the warning `rack_width_mismatch`.
- **Unit labels** come from `unitLabel` everywhere: canvas, properties, setup guide, table view, `rack-plan.csv`, proposals and LLM tools. `rack_u` in a tool call is the lowest unit as printed on that rack.
- **Resizing** keeps every unit number. A size that would push something out is refused and names it.
- **A device without a unit** goes into the first free gap from the top, a UPS or PDU from the bottom, and empty units come before shelves.
- **Saving.** Keys, bounds and accessories are checked strictly. A clash is refused only when the save adds it: older builds may hold some, and they still have to save. The canvas repairs those once when it opens the build.

## On the canvas

- A thing being moved keeps the point where it was grabbed (`anchorX`, `anchorY`), so a shaky click moves nothing and a half-width panel changes side by its own middle. Something new is placed by its middle. Below `FAR_ZOOM` a unit is only a few pixels high, so a panel cannot be dragged and the drag pans.
- Every rack action is one undo step and is refused during a review.
- **Cables** run in the seam under a panel, in a side channel and in the trays at the top and bottom. They never cross a panel or a unit number, and they leave the rack on the side that faces their other end. The layout engine uses the same route (`lib/rack/cables.ts`).
- **Badges** of a cable that leaves the rack stand outside it, where no other cable of the rack runs. A cable inside the rack shows its badge only while it or one of its devices is hovered or selected. When there is too little room, only the name is shortened: speed and VLAN are never cut.
- **Room around a rack.** When a rack grows (its rear appears, it gets wider or taller, it is redrawn to scale), `relayoutRacks` moves the cards it would cover clear of it, in the direction it grew and in the same undo step. The server does the same for a proposal (`pushFromGrownRacks`). What is set down beside a rack goes to free room (`setDownBeside`), never onto another card.
- Inputs sit on the ears (network on the left, power on the right), outputs along the bottom edge. A device standing on a shelf has no ears.
- What a rack card shows is worked out once per graph by `rackCanvas` and handed to it in its data (pitfall 42).
- A zone outline counts a mounted device with the whole frame of its rack.

## The rack view

- It uses the canvas's own `dropTarget` with the pointer divided by the zoom, and the canvas's own pictures (`rack-art.tsx`), so a preview, a refusal and a drawing are the same in both. There is no React Flow in it.
- A device picked in it is the canvas selection. Delete, Backspace, Escape and the arrow keys pressed in it do not reach the canvas; every other shortcut does. Delete takes a device out of the rack and never deletes it.
- On a touch screen a hold of 400 ms picks a thing up and a swipe scrolls. A tap on a chip in the tray arms it, and a tap on a free unit puts it there.
- The foot of the pane keeps its height whatever is selected, so selecting never changes the zoom or moves the rack under the pointer.
- The zoom and the faces chosen for a rack last for the session (`useRackView`).

## Classic racks

The owner asked to keep the racks people made before the elevation. A classic rack (`rack_style: 'classic'`) is a column of full cards, 90 px per unit, numbered from the top, without a rear, halves, strips or accessories. Nothing makes a new one. A classic rack copied on the canvas becomes an elevation; a duplicated project or a gallery copy keeps its classic racks.

- `MarkClassicRacks` marked the racks that existed, once per instance, in builds, versions and gallery entries. The `system_settings` key `classic_racks_marked` records it.
- Opening a classic rack repairs nothing. It is checked on save by looser rules, and the elevation's keys are refused on it.
- **Redraw to scale** (`migrateRack`, `migrateAllRacks`) turns it into an elevation numbered from the top, so every unit number stays as the owner saw it. Each device keeps its row and height, except that overlapping ones move to the nearest free units; a VPS or part is set down beside the rack. Undo or restoring an older version leads back. LLM tools can neither set nor remove the style.

## Change together

| Rule | Frontend | Backend |
|---|---|---|
| Geometry, defaults, numbering, clashes, free slots, resizing, classic geometry | `lib/rack/geometry.ts`, `occupancy.ts` | `internal/rack` |
| What the canvas writes and the save accepts | `lib/rack/edits.ts`, `components/rack-fields.tsx` | `services/rack_validation.go` |
| What a classic rack is, and what the switch leaves | `lib/rack/edits.ts` (`migrateClassic`), `canvas.ts` | `services/rack_validation.go`, `classic_racks.go` |

Both sides are tested against `backend/internal/rack/testdata/vectors.json`. After a deliberate change, run `lib/rack/vectors.test.ts` with `RACK_VECTORS=write` to rewrite the file, then make `go test ./internal/rack/` pass.

## Pitfalls

### Pitfall 58: A mounted device is placed by its unit, never by its x/y

`rack_position` says where a mounted device is, and its x/y follow from `mountRect`. Whatever moves one (a drag, an arrow key, the properties panel, an LLM operation, a resize) writes the unit and lets the position be worked out, through `lib/rack/edits.ts` on the canvas and `internal/rack` on the server. A stored y would be a second copy that nothing keeps in step. React Flow also needs the rack before its devices in `nodes`: a device mounted into a rack that comes later in the array jumps across the canvas.

A classic rack is the exception. A card there may have no `rack_position`, and its row then comes from the stored y (`classicSlotOf`), so never drop or reset that y.
