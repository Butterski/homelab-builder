# Deployment files, traffic, backups and readiness

What the app generates from a plan, and the reports that judge it. Users read `docs/DEPLOYMENT.md`.

Sources in `backend/internal/`: `stacks/` (the service registry) and `services/` (`deployment.go`, `compose_render.go`, `service_endpoints.go`, `network_config.go`, `network_names.go`, `traffic.go`, `backups.go`, `monitoring.go`, `provisioning.go`, `config_service.go`, `export_service.go`). In `frontend/src/features/`: `traffic/`, `backups/`, `builder/lib/readiness.ts`, `builder/lib/resilience/`.

## The service registry

- `internal/stacks/data.go` has one entry per catalog service that is not a game: the image at an exact tag, ports, volumes, environment templates, companions, a health check, metrics, and whether it holds data (`Stateful`). A test fails when a catalog service has no entry or an image has no exact tag.
- `guestService(vm)` finds a guest's entry by its name, then by `details.catalog_service_name`.
- In a template, `{{secret:NAME}}` becomes a variable the user fills in `.env.example`. `{{fqdn}}`, `{{url}}`, `{{host_ip}}`, `{{companion:NAME}}` and `{{find:SERVICE}}` are filled from the plan. One that resolves to nothing leaves the variable out, with the reason in a comment.

## One plan for every generator

- `PlanDeployments` decides which hosts get a compose file, which containers go in and which host ports they get. Compose, nginx, Traefik, DNS, traffic, monitoring and backup paths all read that plan, so they agree with each other.
- Host ports are given in this order: game servers first, then ports that cannot move (`Fixed`, and every port of a host-network service), then the rest, moved up to the first free one. A fixed port that is taken is dropped, with a comment in the file and a warning.
- `buildLabels` gives one DNS label to each device, guest and interface, unique in the build. DNS names, Ansible names and OpenTofu resources come from it. A compose key, which is also the container's name, is unique only on its host: take keys and folders from `PlanDeployments` (`DeployedGuest.Key`, `HostDeployment.Folder`).
- Labels, deployments and the traffic report are worked out once per bundle and handed on. A large build took twice as long when each generator asked again.
- Without hlbIPAM there is no address plan, so the network files are left out and the export says so in its manifest.

## Traffic

- Networks are separated unless a rule allows ports between them. Every network reaches the Internet unless blocked. Nothing comes in from the Internet unless allowed.
- A zone is a network of the address plan. With two or more sites, its name starts with the name of its site.
- The ports of a service come from the game registry and the service registry only. `ValidateNetwork` adds traffic errors and warnings only when `settings.traffic` exists; the traffic report always lists them.

## OpenTofu, backups and monitoring

- A guest with a `proxmox_vmid` already exists, so its resource gets an `import` block and `prevent_destroy` with `ignore_changes = all`. It is adopted and never replaced or changed.
- `settings.backups.jobs` holds the jobs. Backup errors and warnings appear only when `settings.backups` exists. A Proxmox Backup Server job covers VMs and LXC containers only. A copy is off site only on an external target that is marked so, or in another site (`addresses.md`).
- `settings.timezone` is checked with `time.LoadLocation`. The zone data is linked into the binary, because the image has none.

## Readiness and failure

- Every validation issue has a `code`. The readiness report (`lib/readiness.ts`) sorts issues into its sections by that code. Never parse a message; a new check needs a code and a place in the report.
- `blastRadius` walks power, then the network with and without the failed device, then the Internet. `singlePointsOfFailure` ranks the devices of `SPOF_TYPES` (pitfall 56).

## Change together

| Rule | Backend | Frontend |
|---|---|---|
| The address of a container (pitfall 48) | `deployment.go` (`isMacvlanGuest`), `compose_render.go`, `network_names.go`, `service_ports.go`, `service_endpoints.go`, `traffic.go`, `monitoring.go`, `backup_files.go`, `ipv6.go`, `internal/gaming/report_servers.go` | `features/setup-guide/lib/setup-plan.ts` (`reachableAt`), `features/gaming/lib/setup-steps.ts`, `features/address-plan/components/devices-table.tsx`, `features/address-plan/lib/plan-writes.ts` |
| Guests of a router are packages, not containers | `config_service.go`, `export_service.go`, `gaming_service.go` | `features/setup-guide/lib/setup-plan.ts` |
| Which guests hold data | `stacks/data.go`, `backups.go` | `features/backups/lib/holds-data.ts`; `holds-data.test.ts` fails when they differ |
| Traffic cells, and how a port is written | `traffic.go`, `build_settings.go` (`ParsePortToken`) | `features/traffic/lib/cells.ts`, `ports.ts` |

## Pitfalls

### Pitfall 48: A container answers on its host's address

A `container` guest is not a machine on the LAN. Its host's compose file publishes its ports, so it is reached at the host's address and the published port, which may differ from the port in the registry. Its DNS record points at the host, it gets no DHCP reservation, and its IPv6 mode is none by default. The exception is a macvlan container (`details.container_network: "macvlan"`, with an address in mode auto or static), which answers on its own address at its own ports. Code that reaches a guest has to follow this rule; the places are in the table above. VMs, LXC containers and other guests keep their own address.

### Pitfall 56: Single points of failure come from a dominator tree

One `blastRadius` per device is a full walk per device. `singlePointsOfFailure` builds the dominator tree of one walk instead and reads from it what each device cuts off. Only a device that feeds power, or a build where something already has no power, gets the full walk. A change to what the walk follows (kinds of cable, extra NICs, the Internet node, PoE) goes into `buildGraph`, which both use. `blast-radius.test.ts` compares the ranking with one walk per device and allows 300 ms for 1000 devices.
