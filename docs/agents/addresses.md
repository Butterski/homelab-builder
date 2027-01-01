# Addresses

How devices, guests and interfaces get their addresses. hlbIPAM (`hlbipam/`) assigns them. The backend builds the request and stores the answer (`services/ip_service.go`, `address_plan.go`, `sites.go`, `ipv6.go`). The owner's wishes are edited in the Address plan panel (`features/address-plan/`).

## From a save to an address

1. `loadTopology` reads the build in a fixed order (pitfall 18).
2. `planIPAM` builds the request. Validation sends the same one, so it reports on exactly what a save assigns. The gateways are every router, the LAN side of a NAT host (`<node>:lan`) and every LAN or DMZ port of a router or firewall with an address of its own (`<node>:<port>`). Each cabled extra NIC or BMC goes along as a node of its own (`<host>:<handle>`) joined only to its cable, so a host never bridges two networks.
3. hlbIPAM splits the topology into connected parts and each part into subnets. It fills a subnet in this order: addresses that are asked for, infrastructure in its role slot, hosts, and last the NICs that mirror their host's number.
4. The save stores the addresses, and in `details` the results `dhcp_pool`, `port_networks`, `iface_addresses` and `ipv6`.

- **Role slots** are `DefaultDeviceZones` in `hlbipam/internal/core/types.go`: a router at .1, switches from .10, access points from .20 and so on. For types that hold guests the table only says that they do.
- **Hosts** are placed one after another from .100, or right after the DHCP pool when .100 lies in it, by type in the order of `VMHostTypeOrder` (a NAS before a server). Each gets a block for its guests, of 2 to 50 addresses depending on how many hosts share the subnet (`CalculateDynamicStep`). Only the host's own address is taken before its guests are placed; the rest of the block is closed after them.
- **Automatic addresses of devices are worked out again on every save.** A new host can move any other one, because of the order and because blocks shrink. An automatic guest keeps its address while that is free, in the subnet and outside the DHCP pool, even when its host moves; inside a virtual network it is worked out again. Whoever needs an address to stay sets it to static.
- A router without an address gets `192.168.<n>.1`. The LAN of a NAT host behind a router gets the next free /24 and keeps it (`details.lan_gateway_ip`). A device no gateway reaches gets no address, but a static one keeps its own.
- A router's own guests are packages on the router (WireGuard, an ad blocker on OpenWrt), so an automatic one answers on the router's address.

**DHCP demand.** The seats of a LAN table, the Wi-Fi clients of an access point (`details.wifi_clients`) and everything in DHCP mode ask for a lease. The pool grows to the demand plus a quarter (`DHCPHeadroom`) and keeps its default size when there is less. A range the owner set never grows; hlbIPAM warns when it is too small. The save stores the pool on the gateway: for its LAN in `details.dhcp_pool`, for a port network in `details.port_networks[<port>].dhcp_pool`.

## Address modes and network plans

- **Mode** (`details.address_mode` on a device or guest): `auto` when absent; `static` takes a device's `ip` or a guest's `details.static_ip`; `dhcp` takes no address and adds one lease; `none` takes no address but still carries traffic, for an unmanaged switch or a bridged modem. A router has no mode, because its address is its network's gateway. A catalog switch with `managed: false` gets `none` when it is dropped on the canvas; one that a proposal adds stays automatic.
- **Plan** (`details.address_plan[key]` on the gateway; the key is `lan`, or the port for a port network): ranges per role, where hosts start, the size of a host block, a DHCP range, reservations.
- A build without modes and plans gets the same addresses as if neither existed. `hlbipam/internal/core/address_plan_test.go` pins that, so a change to the allocator does not move the addresses of people who never opened the panel.
- Modes and plans are for the owner. The change-set engine refuses `address_mode` and `address_plan` in `details`; its `static_ip` field pins an address and sets the mode with it.
- The panel reads `GET /builds/:id/address-plan` once per revision and writes through `updateHardware` and `updateVM`, so its edits are saved like any other.

## Sites

`sitesOf` (Go) and `computeSites` (TypeScript) drop the Internet node, VPN links and power cables. Each connected part that is left and has a router, firewall, modem, VPS or `server_v2` is a site, named by its anchor's `site_name` or "Site N". A rack and everything in it stand in one place, so they are one part even without a cable between them. Sites are worked out each time and never stored.

## IPv6

`settings.ipv6` is `{enabled, prefix, subnets}`. hlbIPAM knows only IPv4: the backend numbers the networks in the order of hlbIPAM's routers, gives each a /64 and puts the IPv4 host number into the address (`prefix::150`). The planned address of a device is the derived `details.ipv6`, that of an extra NIC is in `iface_addresses`, and that of a guest is only in the address plan. `ipv6_mode` and the override `ipv6_address` are for the owner.

## Change together

| Rule | Backend | hlbIPAM | Frontend |
|---|---|---|---|
| Address modes, and what static reads | `address_plan.go` (`normalizeAddressMode`, `storedAddressMode`), `virtual_network.go` (`requestedVMIP`) | mode constants in `internal/models` | `lib/address-mode.ts` |
| Shape and limits of a network plan | `address_plan.go` (`validateAddressSettings`) | `allocator.go` | `features/address-plan/lib/plan-rules.ts` |
| Role slots, and which types may have a range | `address_plan.go` (`rangeTypes`) | `types.go` (`DefaultDeviceZones`) | `features/landing/lib/demo-addresses.ts`, a simpler copy for the demo |
| Which types hold guests | `topology_ports.go` (`guestHostNodeTypes`), `build_service.go` | `types.go` (`CanHostVMs`), router guests in `allocator.go` | `lib/hardware-config.ts` (`canHostVMs`) |
| Sites | `sites.go` (`sitesOf`) | - | `features/builder/lib/sites.ts` (`computeSites`) |
| IPv6: the default mode, the /64 of an address | `ipv6.go` (`defaultIPv6Mode`, `net64`) | - | `lib/ipv6.ts` (`defaultIPv6Mode`, `net64Of`) |

Paths in the last column are in `frontend/src/`, those of the backend in `backend/internal/services/`.

## Pitfalls

### Pitfall 38: Nothing is pinned inside a DHCP range

hlbIPAM answers a request for an address inside a gateway's pool with another address and a conflict note, and on a host with a virtual network the whole save fails. Whoever sets an address from outside (an import, a tool) checks the gateway's pool first, or the device asks for one address and shows another. `inDHCPPool` in `proxmox_import.go` does that for the LAN of a gateway; it does not read the pools of port networks. A build that is only being made has no pool yet: the import writes it, reads which addresses were not given, and writes it again without asking for those.

### Pitfall 45: Only `address_mode: "static"` pins an address

A device's `ip` and a guest's `static_ip` are requests only when the mode is `static`. Whatever writes a fixed address sets the mode with it. Whatever clears a guest's address removes `static_ip` together with the mode: the next save ignores one that is left behind, but the guest form reads it as static, and `ConvertLegacyAddressModes` pins it at the next start of the server.

### Pitfall 55: Two networks may have the same subnet

hlbIPAM keeps an address space per connected part and subnet (`connectedParts`). Two sites behind one Internet node may both use `192.168.1.0/24` and both have a `.1`, while routers of one part that share a subnet share one space, so their devices never get the same address. Key networks by router id, not by subnet. A site is not enough either: two networks in one rack without a cable between them are one site and may still have equal subnets. Across a VPN equal subnets cannot be routed, which is the warning `vpn_subnet_overlap`.
