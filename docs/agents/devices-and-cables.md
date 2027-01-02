# Devices and cables

Device types, their handles, and what a cable can carry: a link, power, a VLAN. The rules are pure and exist in Go (`backend/internal/wiring/`, `services/host_interfaces.go`, `internet_node.go`, `wan.go`, `storage.go`) and in TypeScript (`features/builder/lib/`: `connection-rules.ts`, `power-ports.ts`, `port-config.ts`, `host-interfaces.ts`, `wan.ts`, `storage.ts`).

## Handles

| Handle | What it is |
|---|---|
| `target-0` | the uplink, on the top edge |
| `ethN` | a port, on the bottom edge |
| `nic-1` to `nic-3`, `bmc` | extra interfaces of a host, on the top edge |
| `pwr-in-N` | a power inlet |
| `pwr-out-N` | a socket of a UPS, PDU or outlet |

A power cable is stored from socket to inlet; the store, the shared page and the change-set engine turn one that was drawn the other way round. A network cable keeps the direction in which it was drawn, so never take its source for the upstream end.

## Adding a device type

A type is known in many places, and a missing one shows up late:

- **hlbIPAM:** `core/types.go`.
- **Backend services:** `build_service.go` (known types), `ip_service.go` (`nonNetworkTypes` if it has no address), `topology_ops.go` (types an LLM may add, default names), `taxonomy.go`, and the stub in `testutil/pgtest.go`.
- **Assistant:** `instructions.go`, `tools_proposals.go`.
- **Frontend, in `src/`:** `types/index.ts`, `lib/hardware-config.ts`, `lib/hardware-taxonomy.ts`.
- **Builder, in `src/features/builder/`:** `components/device-look.ts`, `components/hardware-toolbox.tsx`, `lib/layout/structure.ts` (`UPSTREAM_RANK`, `TYPE_ORDER`), and, if its card says something no other does, `lib/panel-card.ts` and `components/classic-card.tsx` with its size in `lib/layout/from-flow.ts`.
- **If it fits a rack:** its height and depth in `lib/rack/geometry.ts` and `backend/internal/rack`, and new test vectors (`racks.md`). If it does not, it counts as rackable until it is in `floorTypes` (`rack.go`), `floorNodeTypes` (`topology_gaming.go`) and `FLOOR_TYPES` (`lib/hardware-config.ts`).
- **Nothing complains when these are missing:** its colour in `share_preview.go`, favourites and CSV import in `lib/toolbox-nodes.ts`, and `SPOF_TYPES` in `lib/resilience/blast-radius.ts`.

## Power

- `ups`, `pdu` and `power_outlet` have sockets (`details.outlets`, by default 6, 8 and 2) and no network handles or address. An outlet is the wall, so it has no inlet; a UPS and a PDU have one. Every other powered device has `details.psu_count` inlets (0 to 4, 1 by default). Racks, parts, VPS and the Internet node have none.
- A power cable always runs from a socket to an inlet. Two between the same pair are allowed (two power supplies on one PDU). Power cables may not form a loop.
- `details.power_load` is derived: a device's draw, its parts included, is split evenly over its plugged-in inlets and added up towards the wall (`writePowerLoads`).
- Capacity is `capacity_w` or 60% of `capacity_va` for a UPS, `amps` times the voltage above it for a PDU, and `breaker_amps` times `voltage` for an outlet.

## PoE and UPS runtime

- A switch, router or firewall with `poe_budget_w` above 0 feeds devices on its `ethN` ports, each with a class in `port_config[ethN].poe` (`at` by default, `off` to switch it off). The uplink never feeds.
- A `poe_powered` device has no inlet and is fed through its first network cable to such a port. An access point's uplink is drawn as wireless and still counts as that cable.
- The load of a PoE switch counts towards the UPS above it. `poe_load` and `power_load.runtime_min` are derived.

## Ports and VLANs

- `details.port_config` holds settings per handle: `role`, `address`, `dhcp`, `untagged_vlan`, `tagged_vlans`, `poe`, `comment`. `target-0` is the WAN and `ethN` the LAN unless set otherwise. A switch defines its VLANs in `details.vlans`. `validateWiringDetails` refuses anything else, and LLM operations cannot write these keys.
- The port count and `port_config` change together: `withPortCount` never drops below a cabled port and removes the settings of ports that are gone.
- A LAN or DMZ port with an address is a gateway of its own (`addresses.md`).
- A cable whose ends share a VLAN with a colour is drawn in that colour. An end without VLAN settings carries what the other end carries. Two ends that both have VLANs and share none are drawn amber and are a warning.

## Extra NICs, BMC and bonds

- Servers, NAS, PCs, mini PCs and SBCs take up to 4 NICs (`nic_count`) and a BMC. LLM tools may set these two; `host_ifaces` (mode, address, role per handle) and `bonds` are for the owner.
- An extra NIC takes its host's number in its own network when that is free, else one from the `nic` zone. A bond carries its traffic on its first member.

## The Internet node and its lines

- `internet` stands for the outside world. A build has at most one, and it cannot be duplicated, pasted or put in a rack. It has only `ethN` handles. A cable from it ends at `target-0` of a modem, router, firewall, VPS or `server_v2`.
- The WAN devices are the ones cabled to it, else every modem, else every router (`wanLines`, `wanDevices`). `primaryLine` is the one with the highest upload.

## Storage pools

`details.storage_pools` on a host and `details.pool` on a guest; the pools are for the owner. A disk counts as often as its `inventory_quantity` says. A host with pools counts as storage their usable size, the disks in no pool, and `details.storage`.

## Change together

| Rule | Backend | Frontend |
|---|---|---|
| Power handles, and which way a power cable runs | `wiring/power.go`, `build_service.go` (`validateEdgeEndpoints`), `topology_ops_connections.go` | `lib/power-ports.ts`, `connection-rules.ts`, `panel-card.tsx`, `classic-card.tsx`, `lib/layout/units.ts` |
| Port settings, VLANs of a port, the colour of a cable | `wiring/ports.go`, `wiring/checks.go` (`CableVLAN`) | `lib/port-config.ts` |
| PoE: what feeds, port classes, which port feeds a device | `wiring/poe.go`, `wiring/checks.go` | `lib/poe-feeds.ts`, `lib/power-ports.ts` |
| Extra interfaces: types, handles, NIC count | `host_interfaces.go` (`multiNICNodeTypes`), `topology_ports.go` (`ValidHandles`) | `lib/interface-handles.ts`, `lib/host-interfaces.ts`, `panel-card.tsx`, `classic-card.tsx`, `lib/layout/units.ts` |
| What may connect to the Internet node | `internet_node.go` (`internetLinkIssue`), `build_service.go`, `topology_ops_connections.go` | `lib/connection-rules.ts` |
| Which devices are the WAN devices | `wan.go` (`wanLines`) | `lib/wan.ts` (`wanDevices`) |
| Pools: capacity strings (`"2x 2TB"`), layouts, usable size, tolerance | `storage.go` | `lib/storage.ts`, `lib/pool-layouts.ts` |
| Cable speeds and Wi-Fi standards | - | `lib/link-speeds.ts`, the widths in `lib/cables/look.ts`, `lib/path.ts` |
| How many bends a cable may have | `build_service.go` (`maxCableBends`) | `lib/cables/bends.ts` (`MAX_BENDS`) |

Paths in the last column are in `frontend/src/features/builder/`, those of the backend in `backend/internal/` or its `services/`.

## Pitfalls

### Pitfall 16: Wi-Fi is decided by the two device types

A link from an `access_point` to a `pc`, `minipc`, `sbc`, `console` or `device` is always wireless, needs no switch in between and does not use the access point's port. The rule looks at the two types, not at the connection type, because an access point's own uplink is also drawn as wireless. It lives in `build_service.go` (`validateEdgeEndpoints`), in the change-set engine (`topology_ops_connections.go`, `topology_ports.go`) and in `connection-rules.ts`. Changed in one place only, the canvas draws links the server refuses, or the other way round.

### Pitfall 49: `nic-N` and `bmc` are top handles too

Code that took `target-0` as the only handle on the top edge uses `isSecondaryHandle` or `topHandleLeft`. A cable to an extra interface is a second link of the host, not a way through it: the loop checks ignore it, and the path finder and the blast radius do not pass through the host from it. A host may run a second cable to a switch it already uses, through a NIC. With several cables between two devices, `disconnect` and `update_connection` need `source_handle` or `target_handle`.

### Pitfall 50: The Internet node is not a router

It has no address, and every walk of the address calculation stops at it, so two sites behind it are never one network. Gateways are routers, firewalls and NAT hosts (`isGatewayNode` in `lib/gateways.ts`). The loop checks never walk through it, so two lines that meet at the Internet are not a loop. In the frontend `isNetworkNode` is true for it, because it takes cables, so code that looks for missing addresses leaves it out by type.

### Pitfall 51: The speed of a line is on the WAN device

`uplink_down_mbps`, `uplink_up_mbps` and `uplink_kind` are details of the device that connects to the provider. `gaming_plan.uplink` holds only `cgnat` and `public_host`. Do not put a speed back into the plan: the gaming report, the planners and the game plan dialog all read the device.
