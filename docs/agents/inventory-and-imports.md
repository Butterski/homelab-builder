# Inventory, Proxmox and pasted imports

The inventory is what a user owns. A Proxmox connection says what really runs on it. A paste (an nmap scan, a Compose file, an OPNsense or pfSense config) says what is on the network. What differs from a build becomes a proposal the owner reviews; nothing is imported by itself.

Sources: in `backend/internal/`, `inventory/`, `proxmox/`, `importers/`, `netguard/` and `services/` (`inventory_service.go`, `integration_service.go`, `integration_drift.go`, `proxmox_import.go`, `paste_import.go`); in `frontend/src/`, `features/inventory/`, `features/integrations/`, `features/imports/` and `lib/asset-link.ts`. User guide: `docs/INVENTORY.md`.

## An item on the canvas

- The inventory belongs to the account. A build only points at an item: `details.inventory_item_id` on a device or part, with `inventory_label` so that the build still says what the machine is on a share link, or after the item was deleted.
- The name of a device is its role in the build ("proxmox-01"); the item keeps its own ("Lenovo M75q #1"). Renaming one does not touch the other.
- One item is one device on a canvas. Placing it again selects the device it already is. Several builds may plan the same item, because builds can be variants of each other.
- Where an item is planned is never stored with it. `InventoryService.placements` reads it from the builds.
- `status` is what the owner set and `state` is what lists show: an available item reads as in use when a build plans all of it, or when an integration reads it.
- Memory is a part of type `ram`; the capacity of a host stays `details.ram`. A kit at least as large as what is fitted replaces it, a smaller one is added (`ramAfterInstall`).

## Reading Proxmox

- The client sends GET only. Nothing is ever written to a cluster.
- `/version` and `/cluster/resources` have to succeed. Everything else is read where the token may, and noted in `Snapshot.Notes` where it may not.
- What was read is stored with the integration. Comparing and importing work on that snapshot; only testing, saving, "Read again" and the six-hourly re-reading call the cluster.
- Without a master key an instance reads pasted exports only. One that may not call private addresses reads only clusters at a public https address.
- `match.go` suggests which item a host is. The owner links them; nothing is linked by itself.
- After each reading, `RecordDrift` stores how far every build with a paired host differs from it.

## Importing

- An import into an existing build is one proposal with at most `MaxTopologyOps` changes. Without a build, a new one is written directly: a router at the hosts' gateway, a switch, and the chosen hosts and guests.
- A host is paired with a device by the owner's choice, then `proxmox_node`, then the item both point at, then the name. A guest is paired by `proxmox_vmid`, then the name. That is why a second import of the same cluster changes nothing.
- Stopped guests are left out unless ticked. A planned guest that is not on the cluster stays, because Proxmox does not see the containers inside its guests.
- A Proxmox import takes over a real address only where the address plan keeps it: inside the network of a router, unused, and outside its DHCP range (pitfall 38). A paste checks only the DHCP range, and skips what matches a known address or MAC.
- A paste may be 2 MB plus 64 KB (`paste_import_handler.go`, `integration_handler.go`), and nginx allows 3 MB on `/api/`. Raise both, or a larger paste works with Vite and fails with a 413 in the image.

## Security

- The token secret is write-only, like a provider key: `json:"-"`, decrypted only by `IntegrationService.openSecret` for one reading, and bound to its owner and integration. Never log, return or store the plaintext.
- A stored secret is used only for the address and token id it was stored for. Changing either wipes it unless a new secret comes with the request. A changed address also forgets the trusted certificate.
- A certificate that no public authority signed is shown to the owner by its SHA-256 before anything is sent. Once trusted, only that one is accepted. There is no switch that ignores certificate errors, and there should not be one.
- Every dial goes through `netguard.DialControl` (pitfall 40). For one user the server calls out 6 times a minute on average, at most 12 in a row.
- Inventory and integration routes take a session, never an access token, and are not LLM tools.

## Change together

| Rule | Backend | Frontend |
|---|---|---|
| Which details an item brings to its device | `inventory.Item.NodeDetails` | `inventoryItemToDragData` (`features/inventory/lib/inventory.ts`) |
| Kinds, types and places of items | `internal/inventory/inventory.go` | `features/inventory/lib/inventory.ts` (`TYPES`, `LOCATIONS`) |
| The details that say which machine a device is | `inventory.DetailItemID`, `DetailLabel`, `DetailQuantity`, `services.DetailProxmoxNode` | `lib/asset-link.ts` (`ASSET_DETAIL_KEYS`) |
| What counts as one change of an import | `proxmox_import.go` (`buildOps`) | `features/integrations/lib/import-selection.ts` (`countChanges`) |

## Pitfalls

### Pitfall 39: A copy is not the same machine

`inventory_item_id`, `inventory_label`, `inventory_quantity` and `proxmox_node` say which physical machine a device is. Whatever makes a second device from a first on one canvas drops them, or two devices claim to be one machine and the inventory counts it twice. A copy (duplicate, paste) goes through `asCopiedDevice` (`features/builder/lib/hardware-instance.ts`) with an empty `mac_address`: that also drops static modes and the addresses and MACs of extra interfaces, without which the save is refused. A blueprint or preset uses `withoutAssetLink`. A duplicated build keeps them, because it is a variant that plans the same hardware.
