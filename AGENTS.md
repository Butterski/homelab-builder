# HLBuilder - AI Agent Reference

This document is the canonical reference for AI agents working on this codebase.
It covers project architecture, testing infrastructure, known pitfalls, and the decisions behind them.

REMEMBER THAT THIS IS JUST TO BUILD AN MVP, NOT A PRODUCTION READY APP! 
SO YOU CAN WIPE THE DATABASE AND REBUILD IT FROM SCRATCH IF YOU WISH.
IF IT WOULD BE FASTER TO REBUILD THE APP FROM SCRATCH, THEN DO IT.
DO NOT MAKE ANY "todo later" OR "include in production" CHANGES.
EVEN THOUGH THIS IS NOT A PRODUCTION THIS NEEDS TO WORK LIKE IT.

Test things in docker since I wanna keep my windows environment clean.
Remember - I don't want migrations scripts or Legacy things support. If something needs to be changed in the database, just update the models and let the database be recreated.

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Monorepo Layout](#monorepo-layout)
3. [Backend Architecture](#backend-architecture)
4. [HLBIPAM Microservice](#hlbipam-microservice)
   - [LLM Access: MCP Server and Assistant](#llm-access-mcp-server-and-assistant)
   - [Gaming Builds](#gaming-builds)
   - [Inventory and Proxmox Import](#inventory-and-proxmox-import)
   - [Racks](#racks)
5. [Frontend Architecture](#frontend-architecture)
6. [Data Model](#data-model)
7. [IP Assignment Algorithm](#ip-assignment-algorithm)
8. [Helm Chart](#helm-chart)
9. [Testing Infrastructure](#testing-infrastructure)
10. [Running Tests](#running-tests)
11. [Common Issues & Pitfalls](#common-issues--pitfalls)
12. [Fixed Bugs (Historical)](#fixed-bugs-historical)
13. [Environment Variables](#environment-variables)

---

## Project Overview

**HLBuilder** is a full-stack web app that lets users visually design their home lab network - placing hardware nodes (routers, switches, servers, NAS, etc.), wiring them, and automatically receiving IP address assignments and service recommendations.

- **Backend**: Go 1.25, Gin, GORM v1.31.1, PostgreSQL 17
- **HLBIPAM**: Standalone Go microservice for IP Address Management
- **Frontend**: React 19, TypeScript, Vite, ReactFlow, Zustand, Vitest
- **LLM access**: built-in MCP server (`/mcp`) and an opt-in, bring-your-own-key chat assistant; both can only propose changes
- **Gaming (1.3)**: a build has a kind (`homelab`, `lan_party`, `game_server`); the gaming kinds add a plan (carrier-grade NAT and public address of the line, power circuits, event) and a report computed on the backend. The line's speed lives on the WAN device since 1.6
- **Canvas (1.3)**: Polish arranges the canvas with a layout engine of its own (`features/builder/lib/layout`); an LLM proposal is reviewed on the live canvas, not on a copy
- **Inventory**: the hardware a user owns belongs to the account, not to a build. An owned device dragged onto the canvas is that machine: it keeps its link to the item
- **Proxmox import**: a read-only connection to Proxmox VE, or a pasted export, says what really runs on that hardware. What differs from a build becomes a proposal the owner reviews; nothing is imported by itself
- **Address plan**: every networked device and guest has an address mode (Auto, Static, DHCP, None), and every network an owner plan (role ranges, host blocks, DHCP range, reservations). Nothing set means the same addresses as before. Owner only: LLMs can read it, never change it (see [Address Plan](#address-plan))
- **Routers host services**: a `router` may carry guests, meant as packages on the router itself (WireGuard, adblock on OpenWrt). An auto guest answers on the router's address
- **App pages**: every screen outside the canvas follows one design contract, `frontend/DESIGN.md` (see [App Pages](#app-pages))
- **Version history**: a checkpoint of a build at most every 15 minutes of saving, before every proposal Apply and every restore (newest 50 kept), plus up to 100 named versions; any two can be compared on the canvas and any one restored (see [Versions, Network Files and Traffic](#versions-network-files-and-traffic))
- **Network files and traffic matrix**: DNS records, DHCP reservations and firewall rules for OpenWrt, MikroTik, Pi-hole, AdGuard Home, OPNsense and pfSense, from the address plan and the build's local domain; which network may reach which, checked against the services planned there. Owner only; LLMs read them
- **What's new (1.4)**: once per account per release, a dialog with the release notes and what an upgrade changed in the user's builds; "Show me" takes the user to the feature in their own project (see [What's New](#whats-new))
- **Deployment files (1.6)**: a registry of 35 services with exact image tags (`internal/stacks`) gives every Docker host its own compose file and `.env.example` with companions, free host ports and the secrets to fill in; an Ansible inventory and playbook, nginx and Traefik labels follow the build's DNS labels and local domain. A container answers on its host's address unless it is macvlan (see [Deployment, Hardware and Resilience](#deployment-hardware-and-resilience); user guide `docs/DEPLOYMENT.md`)
- **Internet node, lines and sites**: an `internet` node (one per build) stands for the outside world; the speed of a line is `uplink_down_mbps` / `uplink_up_mbps` / `uplink_kind` on the device cabled to it (the WAN device). Each network behind a line of its own is a site, derived from the graph and outlined on the canvas. Path to another device shows every hop and the slowest link
- **Several NICs, BMC and bonds**: servers, NAS, PCs, mini PCs and SBCs take up to 4 NICs (`nic-N` handles) and a `bmc` handle; each cabled interface gets an address in the network it is cabled to, and bonds carry traffic on their first member
- **PoE, UPS runtime and heat**: a switch, router or firewall with `poe_budget_w` powers devices on its ports; a UPS reports its runtime at the load it carries; the power panel and racks show heat in BTU/h
- **Racks (1.7)**: a rack is an elevation drawn to scale (1U = 36 px), 19-inch or 10-inch, seen from the front and, when something is mounted at the back, from the rear beside it. Every mounted device is a front panel of its units; accessories (patch panel, blanking panel, shelf, cable manager, brush panel), half-width devices and vertical PDUs take their place too. U1 is at the bottom unless the rack is numbered from the top. The rack view splits the builder: the canvas on the left, one rack zoomed in on the right, edited by dragging, a "+" on free units and the keyboard. Racks made before the elevation stay classic (the old column of cards) until their owner switches them (see [Racks](#racks))
- **Storage pools**: disks of a host grouped into pools (single to RAID-Z3, RAID 10) with usable size and tolerance; guests sit on a pool
- **Backup plan**: `settings.backups` holds jobs (restic, Proxmox Backup Server, other); a report checks every holder of data against 3-2-1, and the export writes the jobs
- **Monitoring and dashboard files**: Prometheus, Gatus and Homepage files for everything planned
- **Blast radius and single points of failure**: what a failed device takes down (power, network, Internet, guests, DNS), on the canvas; the readiness report ranks single points of failure
- **Readiness report on the real checks**: six sections (topology, addresses, capacity, power, resilience, deployment) scored from the validation issues by code, the single points of failure and the backup report
- **Paste imports**: nmap XML, a Compose file, an OPNsense or pfSense `config.xml` become one proposal (source `import`)
- **OpenTofu and drift checks**: `provisioning/proxmox/` creates the planned VMs and LXC containers with `bpg/proxmox` and adopts existing ones; a Proxmox API connection may re-read the cluster every 6 hours and record how far each build drifted
- **IPv6**: `settings.ipv6` gives every network a /64 from a ULA or delegated prefix; a device's address mirrors its IPv4 host part (`prefix::150`), by SLAAC, DHCPv6, static or none; the network files carry AAAA records and IPv6 firewall lines
- **Table view**: devices, interfaces, cables and guests as rows to sort, search, edit, export and import as CSV
- **Generic device**: type `device` with a category (camera, doorbell, TV, phone ...) and its icon
- **Simple mode**: new accounts start with `interface_mode: simple`, which hides the advanced controls and keeps their data; existing accounts keep the full interface
- **Gallery and link previews**: shared links carry an Open Graph picture of the build; owners submit a sanitised snapshot to a moderated gallery, and anyone signed in copies it with fresh ids
- **Shopping list and electricity rate**: owned hardware leaves the shopping list for `hardware/owned-hardware.csv`; the electricity rate is an account preference
- **Browser tests**: Playwright specs in `frontend/e2e/` against the whole stack (`make test-e2e`)
- **Infrastructure**: Docker Compose (postgres + backend + hlbipam + frontend)

---

## Monorepo Layout

```
homelab-builder/
├── docker-compose.yml          # running your own copy: postgres + hlbipam + backend + frontend, from the published images or built from the checkout
├── docker-compose.test.yml     # test-specific compose overrides
├── docker-compose.e2e.yml      # the stack of the browser tests (project hlb-e2e), layered on docker-compose.yml
├── Makefile                    # dev and test commands
├── AGENTS.md                   # this file
├── charts/homelab-builder/     # Helm chart, published to ghcr.io as an OCI artifact (see Helm Chart)
├── backend/
│   ├── cmd/
│   │   ├── server/main.go      # HTTP server entrypoint
│   │   ├── fakellm/main.go     # scripted stand-in for a model provider (development only, not in the image)
│   │   └── fakepve/main.go     # made-up Proxmox VE API over TLS (development only, not in the image)
│   ├── internal/
│   │   ├── assistant/          # LLM tool registry, chat agent, instructions
│   │   ├── config/config.go    # env var loading
│   │   ├── gaming/             # build kinds, gaming plan, game registry, sizing, report, game compose
│   │   ├── handlers/           # Gin route handlers (one file per domain)
│   │   ├── importers/          # pasted nmap XML, Compose files, OPNsense / pfSense config.xml as plain values; vendor to device type (pure)
│   │   ├── inventory/          # owned hardware: kinds, figures, how an item reads as in use, an item as a node
│   │   ├── llm/                # provider adapters (Anthropic, OpenAI-compatible); llmtest/ is the scripted provider
│   │   ├── mcpserver/          # /mcp endpoint: token auth, rate limits
│   │   ├── middleware/         # auth, admin, rate limiter, security headers
│   │   ├── models/models.go    # ALL GORM models in one file
│   │   ├── netguard/           # which addresses the server may call for a user (the LLM and the Proxmox client)
│   │   ├── preview/            # the 1200×630 PNG link preview of a build (pure)
│   │   ├── proxmox/            # read-only Proxmox VE client, pasted exports, host matching, plan against reality; pvetest/ is the made-up cluster
│   │   ├── rack/               # rack geometry, unit numbers and occupancy, classic racks too (pure); features/builder/lib/rack is the same in TypeScript
│   │   ├── secrets/            # AES-256-GCM sealing of stored provider keys
│   │   ├── services/           # business logic; most tests live here
│   │   ├── stacks/             # the service registry: image at an exact tag, ports, volumes, environment, companions, checks (pure)
│   │   ├── testutil/           # Postgres transaction helper for packages outside services
│   │   ├── version/version.go  # release number; a frontend test keeps package.json in step
│   │   └── wiring/             # power cables, port settings, VLANs: loads and warnings (pure)
│   ├── pkg/database/database.go # connection, AutoMigrate, Models() (every table)
│   ├── go.mod
│   ├── Dockerfile              # multi-stage: Go builder → alpine runtime
│   └── Dockerfile.test         # test runner image
├── hlbipam/                    # standalone IPAM microservice
│   ├── cmd/server/             # entrypoint
│   ├── internal/
│   │   ├── api/                # HTTP handlers
│   │   ├── core/               # allocator, subnet and address math (ip.go), types, validator
│   │   └── models/             # request and response DTOs
│   ├── Dockerfile
│   └── go.mod
├── frontend/
│   ├── src/
│   │   ├── features/           # domain-sliced feature modules
│   │   │   ├── address-plan/   # the Address plan panel: devices, networks, role ranges, DHCP range, reservations
│   │   │   ├── admin/          # admin dashboard & management
│   │   │   ├── assistant/      # in-app chat panel (SSE client, store, components)
│   │   │   ├── auth/           # authentication (Google OAuth, profile)
│   │   │   ├── backups/        # the backup plan: jobs, holders of data, the 3-2-1 report
│   │   │   ├── builder/        # visual network builder (main feature); lib/resilience/ is the blast radius and single points of failure
│   │   │   ├── catalog/        # hardware & service catalog browsing
│   │   │   ├── donate/         # donation page
│   │   │   ├── gallery/        # the public gallery, an entry page, the publish dialog, admin moderation
│   │   │   ├── gaming/         # game plan dialog and report, game server / LAN table / console fields
│   │   │   ├── guides/         # the homelab guide (an article) and the diagrams of the static docs
│   │   │   ├── imports/        # the Import devices dialog: nmap, Docker Compose, OPNsense, pfSense
│   │   │   ├── integrations/   # Proxmox: connection, hosts matched to the inventory, compare and import, drift
│   │   │   ├── inventory/      # owned hardware: the panel beside the canvas, the inventory page, the item form
│   │   │   ├── landing/        # landing page for guests: demo on the real planners, prerendered into index.html
│   │   │   ├── legal/          # privacy policy, terms of service
│   │   │   ├── settings/       # settings page: appearance, AI assistant, MCP access
│   │   │   ├── setup-guide/    # the setup guide of a build: cables, addresses, hosts; ticked off and printed
│   │   │   ├── survey/         # beta survey
│   │   │   ├── table-view/     # the table view: devices, interfaces, cables, guests; CSV out and in
│   │   │   ├── traffic/        # the traffic matrix: zones, rules per pair of networks, issues
│   │   │   ├── versions/       # version history: timeline, compare on the canvas, restore
│   │   │   └── whats-new/      # the What's new dialog: release notes, what an upgrade changed, "Show me"
│   │   ├── components/         # shared UI components
│   │   │   ├── auth/           # auth guards (RequireAuth)
│   │   │   ├── icons/          # icon components
│   │   │   ├── layout/         # sidebar with the project card; page.tsx is the frame of every page
│   │   │   └── ui/             # design system primitives (button, dialog, tick box, avatar, etc.)
│   │   ├── lib/                # shared utilities
│   │   │   ├── api.ts          # the one HTTP client (fetch): api.get/post/put/patch/del, ApiError, authHeaders()
│   │   │   ├── api-base.ts     # base URL of the backend (VITE_API_URL, or :8080 in dev)
│   │   │   ├── asset-link.ts   # which inventory item a node or component stands for
│   │   │   ├── format.ts       # formatMemory, plural: shared by the features
│   │   │   ├── prerender.ts    # the landing page copy in index.html: release, shared keys
│   │   │   ├── site.ts         # public site or somebody's own instance (decides landing page vs welcome screen)
│   │   │   ├── utils.ts        # cn, errorMessage
│   │   │   └── version.ts      # app version, taken from package.json at build time
│   │   ├── types/index.ts      # shared TypeScript types
│   │   ├── App.tsx             # root component with routing
│   │   ├── main.tsx            # React entry point
│   │   └── prerender.tsx       # landing page as HTML, built with `vite build --ssr`
│   ├── e2e/                    # Playwright specs and their helpers (make test-e2e); checked with tsconfig.e2e.json
│   ├── playwright.config.ts
│   ├── scripts/prerender.mjs   # last build step: writes that HTML into dist/index.html, and dist/meta-shell.html
│   ├── DESIGN.md               # the design contract of every screen outside the canvas
│   ├── nginx.conf              # "/" is index.html, app routes are app.html, the rest is 404
│   ├── vite.config.ts
│   └── package.json
└── docs/
    ├── MCP.md                  # connecting LLM clients over MCP
    ├── GAMING.md               # user guide: LAN party and game server builds
    ├── INVENTORY.md            # user guide: inventory and Proxmox import; how the token is handled
    ├── VIRTUAL-NETWORKS.md     # user guide: a host's virtual network editor
    ├── DEPLOYMENT.md           # user guide: the exported files (compose stacks, Ansible, proxy, OpenTofu, monitoring, backups, macvlan)
    └── AI-ASSISTANT-SECURITY.md # how provider keys and chat data are handled
```

---

## Backend Architecture

### Layers

```
HTTP Request → Gin Router → Middleware → Handler → Service → GORM → PostgreSQL
```

- **Handlers** (`internal/handlers/`): HTTP parsing, auth extraction, response shaping. No business logic.
- **Services** (`internal/services/`): All business logic. Receive `*gorm.DB` (or a transaction). Are the only layer covered by automated tests.
- **Models** (`internal/models/models.go`): GORM structs. All models are in a single file.

### Middleware

| File | Responsibility |
|---|---|
| `auth.go` | JWT-based `AuthMiddleware` and `AuthMiddlewareWithUser` (loads full user model) |
| `admin.go` | `AdminRequired()` - checks `IsAdmin` flag on loaded user |
| `rate_limiter.go` | Per-IP rate limiting for sensitive endpoints (login) |
| `security.go` | `SecurityHeaders()` - standard security response headers |

### Handlers

| File | Responsibility |
|---|---|
| `context.go` | `currentUser` and `uuidParam`: the caller and a UUID path parameter; each writes its own 401 / 400 |
| `auth.go` | Google OAuth login, dev login, get current user, update preferences (an invalid `energy` or `interface_mode` is a 400) |
| `build_handler.go` | Build CRUD, rename, duplicate, share links, topology save, validate-network, `GET /builds/:id/address-plan` (owner, session only) |
| `hardware_handler.go` | Public hardware catalog, favorites, community submission + admin CRUD, bulk import, approve |
| `hardware_blueprint_handler.go` | Hardware blueprints: own list, create, import/export, share code, submit for review; admin moderation |
| `services.go` | Service catalog, own services and their submission to the community, admin create |
| `selections.go` | User service selections CRUD |
| `admin_handler.go` | Admin dashboard, user list, service management, anonymized topology export |
| `config_handler.go` | Config generation for builds |
| `catalog_component_handler.go` | Catalog component CRUD (admin) |
| `survey_handler.go` | Beta survey CRUD |
| `health.go` | Health check endpoint (also reports the version) |
| `gaming_handler.go` | Gaming report of a build (`GET /builds/:id/gaming-report`) |
|`proposal_handler.go`|Sync state poll, proposal get / preview of a subset / apply (whole, partial, automatic) / reject|
|`api_token_handler.go`|Personal access tokens for MCP clients (JWT only); `GET /tokens/tools` lists the tools a token can be limited to|
|`assistant_handler.go`|Assistant settings, provider test, chat thread, chat stream (SSE), steer (409 `not_running` when no turn runs), skills, per-build settings (`/assistant/builds/:buildId/settings`), AI activity|
| `inventory_handler.go` | Inventory CRUD (`/api/inventory`); session only |
| `integration_handler.go` | Proxmox integrations (`/api/integrations`): test, save, read again, link hosts to items, compare with a build, import, `PATCH /:id` (`auto_sync`); records the drift after every reading; session only |
| `whats_new_handler.go` | The What's new dialog: `GET /api/whats-new` (last release seen, notices), `POST /api/whats-new/seen` |
| `build_versions_handler.go` | Versions (`/builds/:id/versions`: list, name, rename, delete, compare, restore), `GET /builds/:id/traffic` and `GET /builds/:id/backups`; session only |
| `paste_import_handler.go` | `POST /builds/:id/import-paste`: pasted nmap, Compose, OPNsense or pfSense text to a proposal; body capped at 2 MB + 64 KB (nginx allows 3 MB on `/api/`); session only |
| `gallery_handler.go` | Gallery: a build's entry (`POST`/`GET`/`DELETE /builds/:id/gallery`), fork (`POST /gallery/:id/fork`), the public list and entry, admin queue and moderation (`/admin/gallery`). `SharePreviewHandler`: the PNG of a shared build and of a gallery entry, and `GET /api/share-meta`, the `<head>` tags nginx includes |

### Key Services

| File | Responsibility |
|---|---|
| `build_service.go` | CRUD for builds; saves the submitted graph into the relational `nodes`/`edges` tables and recalculates IPs; stores the build kind and gaming plan |
| `build_snapshot.go` | `BuildToSyncInput`, `GetOwned`, `PreviewTopology` (dry run) |
| `proposal_service.go` | LLM proposals: propose, refresh, apply, reject, sync state |
| `topology_ops*.go`, `topology_ports.go`, `topology_layout.go`, `topology_diff.go` | Change-set engine behind proposals |
| `api_token_service.go` | Personal access tokens |
| `assistant_settings_service.go`, `assistant_thread_service.go` | Assistant settings with the encrypted key; stored chat |
| `ip_service.go` | Graph-aware BFS IP assignment per subnet; sends DHCP demand to hlbIPAM and stores each gateway's pool |
| `gaming_service.go` | Turns a build into `gaming.ReportInput`: gaming report, per-host game compose files, the `gaming/` files of the export bundle |
| `topology_gaming.go` | Rules for `console` and `lan_table`, the Wi-Fi association rule, table defaults, the `set_plan` operation, DHCP demand per node |
| `hardware_seed.go`, `default_service_seed.go`, `catalog_seed.go` | Startup seed of the hardware catalog (`hardware_seed.json`) and the service catalog; `SeedCatalog` runs both |
| `legacy_power_cables.go` | Startup conversion of cables saved before power wiring: a non-power edge with a UPS, PDU or outlet at one end becomes a power cable (`ConvertLegacyPowerCables`); see [Power](#power) |
| `address_plan.go` | Address modes, network plans: save validation (`validateAddressSettings`), the plan hlbIPAM gets per network, `IPService.AddressPlan` for the panel (computed on the stored build, writes nothing) |
| `legacy_address_modes.go` | Startup conversion (`ConvertLegacyAddressModes`): `dhcp_locked: true` becomes `address_mode: "static"`, a guest with a `static_ip` and no mode becomes static; changed builds get a new revision |
| `auth_service.go` | Google OAuth token verification, JWT issuance |
| `hardware_service.go` | Hardware catalog queries + admin operations |
| `recommendation_service.go` | Hardware tiers for a set of services (the assistant's `recommend_hardware` tool) |
| `service_service.go` | Service catalog CRUD, own services, community submissions |
| `selection_service.go` | User service selections |
| `config_service.go`, `export_service.go` | `ConfigBundle` (per-host deployment files, Ansible inventory and playbook, nginx, Traefik labels, game compose, network, monitoring, backup and provisioning files) and the export bundle; each loads the build and computes the address plan once |
| `deployment.go`, `compose_render.go` | `PlanDeployments`: which hosts get a compose file, which containers go in, macvlan, host ports (fixed ports dropped, others moved up, game ports kept free); `renderHostCompose`: the compose file and `.env.example` of one host |
| `service_endpoints.go` | `serviceEndpoints`: where the web page of each planned service answers; nginx, Traefik and Homepage use it |
| `monitoring.go` | `monitoringFiles`: `monitoring/prometheus.yml`, `monitoring/gatus.yaml`, `dashboard/services.yaml`, and their copies in the stack folders |
| `provisioning.go`, `vmids.go` | OpenTofu files for the VMs and LXC containers of Proxmox hosts; `plannedVMIDs` (a guest's `proxmox_vmid`, else the next free id from 200) |
| `backups.go`, `backup_files.go` | `BackupReportFor` (holders of data, copies, other machine, off site, issues) and the backup files of the export |
| `storage.go` | Storage pools: capacity parsing, pool math, save validation (`validateStoragePools`), `pool_full` / `pool_no_redundancy` |
| `host_interfaces.go` | Extra NICs, BMC and bonds: save validation (`validateHostInterfaces`), handles, `bond_lacp_split` / `bond_member_uncabled` |
| `internet_node.go`, `wan.go`, `sites.go` | Device categories and the Internet node's rules; `wanLines` / `primaryLine`; `sitesOf` |
| `ipv6.go` | `settings.ipv6`, subnet ids, the /64 of each network, the mirrored address, `applyIPv6` on the address plan |
| `paste_import.go` | `PasteImportService.Import`: pasted text to one proposal (source `import`) |
| `gallery_service.go`, `share_preview.go` | Gallery entries: submit a sanitised snapshot, list, fork with fresh ids, moderate; preview PNGs (LRU of 256) and the Open Graph tags of `/shared/<token>` and `/gallery` pages |
| `integration_drift.go`, `integration_watch.go` | `RecordDrift`: differences of each build on an integration's hosts; `WatchIntegrations`: the six-hourly re-reading of API connections with `auto_sync` |
| `user_preferences.go` | `normalizeUserPreferences`: `energy` and `interface_mode` |
| `text_safety.go` | Names with control characters are refused on save (`validateGraphNames`); `oneLine` flattens names written into generated files |
| `catalog_component_service.go` | Catalog component CRUD |
| `inventory_service.go` | Owned hardware per account; where each item is planned (read from the builds) and what its integration reports |
| `integration_service.go` | Proxmox connections: encrypted token secret, trusted certificate, the last snapshot, host-to-item links, outbound rate limit |
| `proxmox_import.go` | Compares a snapshot with a build (`Plan`) and turns the owner's choices into a proposal, or into a new build (`Import`) |
| `whats_new_service.go` | The release an account saw last (`users.whats_new_seen`) and its `UserNotice`s; `MarkSeen` never moves the seen release back |
| `build_versions.go` | Checkpoints taken on save (`maybeCheckpointTx`), before Apply and before a restore; `BuildVersionService`: list, name, compare (`DiffBuilds` of two snapshots), restore through `SaveAndCalculateTx` |
| `build_settings.go` | `settings.local_domain`, `settings.traffic`, `settings.timezone`, `settings.backups` and `settings.ipv6` of a build: validation on save, `ReadNetworkSettings`, `ReadDeploySettings`, port tokens |
| `traffic.go`, `service_ports.go` | `TrafficReportFor`: zones (the address plan's networks and the Internet), cells, issues; the ports a guest listens on |
| `network_config.go`, `network_names.go` | The network files of the Config Generator and the export bundle (`network/`) |

### Build Save Flow

Builds are stored as relational rows (`nodes`, `edges`, `virtual_machines`, `internal_components`), not as a JSON blob.

Every write goes through one path: `PUT /builds/:id/topology` -> `BuildService.UpdateAndCalculate` -> `SaveAndCalculateTx`:
1. Locks the build row and checks the revision the client sent (a stale revision returns 409 with the current build).
2. `syncGraph` replaces the build's nodes, edges, VMs and components with the submitted `SyncGraphInput`. Node, VM and component UUIDs sent by the client are kept; **edge IDs are regenerated on every save**, so nothing may refer to an edge by ID.
3. Runs the IP calculation (hlbIPAM) in the same transaction and bumps the revision.
4. IMPORTANT: `Preload("Nodes.VirtualMachines")` is required on all build fetches or VMs disappear from responses.

The same save carries the build's `kind` and `gaming_plan` (`applyKindAndPlan`). Both are optional in `SyncGraphInput`: an empty kind and a nil plan leave the stored values alone, so a client that does not know about them cannot wipe them. A save through a share link (`UpdateByShareToken`) never changes them, and whatever a share link gets back goes through `asSharedView`, which leaves out `gaming_plan.uplink.public_host` and the owner's id (`user_id` is the zero UUID).

`BuildService.PreviewTopology` runs the same steps and then rolls the transaction back (sentinel `errDryRun`). It is how a proposal is checked without touching the build.

`syncGraph` writes each table in one batched INSERT and `CalculateNetwork` writes the addresses that changed in one `UPDATE ... FROM (VALUES ...)` per thousand rows (`writeAddresses`). Every inserted row gets its own `created_at`, a microsecond apart in input order (`rowClock`), because the topology is read back by `created_at` (pitfall 18 and 47). A save of 1000 devices takes about 0.2 s in the service and 0.33 s over HTTP; `scale_bench_test.go` measures it (see Running Tests).

`writePowerLoads` takes the topology `CalculateNetwork` loaded instead of reading it again, and writes `power_load` and `poe_load` only where they changed, in one batched UPDATE. The PUT handler validates the saved build before it answers: `ValidateNetwork` reads the topology once and hands the same nodes and edges to the wiring, interface, storage, backup and traffic checks. Within one request a node's or guest's `details` is decoded once into `Decoded` (`gorm:"-" json:"-"`); the read-only helpers take that map instead of unmarshalling again. The generators work out labels, deployments and the traffic report once per bundle (`configBundle`, `GenerateCompleteExport`).

`BuildService.ListByUser` returns each build with its nodes and its edges, and without guests: that is what the projects page needs to draw every build in miniature.

---

## HLBIPAM Microservice

A standalone Go microservice (`hlbipam/`) responsible for IP Address Management. Runs as a separate Docker container on port 8081.

### Structure

```
hlbipam/
├── cmd/server/          # HTTP server entrypoint
├── internal/
│   ├── api/             # HTTP route handlers
│   ├── core/            # Core logic
│   │   ├── allocator.go # IP allocation engine
│   │   ├── ip.go        # IPv4 and CIDR helpers
│   │   ├── subnet.go    # Subnet calculations
│   │   ├── types.go     # Data types for network topology
│   │   └── validator.go # Network validation rules
│   └── models/          # Request and response DTOs
```

The backend communicates with HLBIPAM via `IPAM_URL` (default: `http://hlbipam:8081`).

A node may announce `dhcp_clients`: devices behind it that will ask for a lease (the seats of a `lan_table`, the Wi-Fi devices of an access point). The allocator adds them up per subnet, sizes the DHCP pool for the sum with a quarter of headroom (`DHCPHeadroom`), and returns the pool with each router result (`dhcp_start`, `dhcp_end`, `dhcp_size`, `dhcp_clients`). It warns when the demand does not fit the subnet or DHCP is off. With no demand the pool is the same as before 1.3.

Since the address plan, a node and a guest carry a `mode` (`auto`, `static`, `dhcp`, `none`; empty is auto) and a router a `plan` (role ranges per type, `host_start`, `host_block`, a custom DHCP range, reservations). `static` uses `existing_ip`; `dhcp` takes no address and adds one lease to its network's demand; `none` takes no address but still carries traffic, so devices behind an unmanaged switch are still reached. A router node's own guests belong to its network: an auto guest shares the gateway address. Every reachable node comes back with `router_id`, and every router result with `capacity`, `assigned`, `host_start` and `host_block`. `GET /api/v1/zones` returns the default zones for the panel. No modes and no plan give exactly the addresses of before (`address_plan_test.go` pins it).

---

## LLM Access: MCP Server and Assistant

Two ways for an LLM to work with a user's builds. Both use the same tool registry and the same rule: **an LLM never writes to a build**. It creates a proposal, and only the owner's Apply in the web UI saves it.

User-facing docs: `docs/MCP.md` (client setup) and `docs/AI-ASSISTANT-SECURITY.md` (key handling, threat model).

### Pieces

| Package / file | Responsibility |
|---|---|
|`internal/assistant/tools*.go`|Tool registry shared by MCP and the chat: `list_builds`, `get_build`, `validate_build`, `generate_configs`, `gaming_report`, `search_hardware`, `list_services`, `recommend_hardware`, `get_proposal`, `propose_changes`, `load_skill`, `create_build` (MCP only), `ask_user` (chat only). `Registry.Call` validates arguments against the tool's JSON schema, enforces the actor's scope, build restriction and tool list (`Actor.Tools`, from the token), and audits state-changing calls.|
|`internal/assistant/instructions.go`|The fixed domain primer: MCP server instructions and the chat system prompt. Computed once at startup with the skill index, so it stays byte-stable.|
|`internal/assistant/skills.go`, `skills/*.md`|Built-in skills: Markdown guides with `name:`/`title:`/`description:` front matter, embedded and parsed at startup (a malformed file panics). Read with `load_skill`, picked in the chat with `/`, offered to MCP clients as prompts. Users cannot write skills.|
|`internal/assistant/agent.go`|Chat loop for the in-app assistant: one turn per user at a time, at most 12 model calls per message, history stored append-only. Streams what it does as events (see Chat events). Adds the owner's rules to the system prompt (`Turn.system`), takes messages sent mid-turn (`Steer`), ends a turn on `ask_user`, stops at the turn token limit, and runs the read-only calls of one step concurrently (one after another inside a transaction).|
|`internal/assistant/outline.go`|The build outline that rides with a user message when the model has not seen that revision (`PartContext` with `Revision`), so a turn rarely needs `get_build`.|
|`internal/assistant/opstream.go`, `drafter.go`|Live drafting: `opScanner` picks complete operations out of a `propose_changes` call while it streams (`StreamHandlers.ToolDelta`); the drafter applies them with `ProposalService.DraftTopology` (no addresses, no store) and emits `draft` events, at most every 300 ms. Every draft is out before the call's `tool_call` event.|
| `internal/mcpserver/` | `/mcp` endpoint (official `modelcontextprotocol/go-sdk`, stateless streamable HTTP). Authenticates a personal access token, rate-limits per token, and builds a per-request server exposing only the tools the token's scope allows. |
| `internal/llm/` | Provider adapters behind one `Provider` interface: Anthropic (official SDK) and OpenAI-compatible (OpenAI, Gemini, OpenRouter, Ollama, custom). `Stream` takes `StreamHandlers`: text as it is written, the start of a tool call, and how many bytes of its arguments exist so far. `ssrf.go` checks a base URL and builds the HTTP client that dials through `netguard`. |
| `internal/llm/llmtest/`, `cmd/fakellm/` | A scripted OpenAI-compatible provider. Go tests run the real adapter against it; `go run ./cmd/fakellm` serves it so the chat can be driven in a browser without a key (see Running Tests). |
| `internal/secrets/` | AES-256-GCM sealing of provider keys, bound to the owner through the AAD. |
|`services/proposal_service.go`|Propose (dry run + diff), Refresh (also fills `op_list`), Apply (replays the operations on the latest revision; `ApplyProposalOptions{Exclude, Auto}`), `PreviewSubset`, Reject, SyncState, `DraftTopology`, `AutoApplyCheck`.|
|`services/proposal_ops.go`|`DescribeProposalOps`: one label, the touched nodes and the operations it needs per stored operation; `DependencyClosure`. The frontend repeats the closure in `features/builder/api/proposals.ts`.|
|`services/assistant_build_settings_service.go`|Per build: the owner's rules and `auto_apply` (`assistant_build_settings`).|
|`services/assistant_activity.go`|`ListAIActivity`: the audit events behind Settings → AI activity.|
| `services/topology_ops*.go`, `topology_gaming.go` | Applies a change set (`add_node`, `connect`, `add_vm`, `set_plan`, ...) to a `SyncGraphInput` in memory. Mirrors the canvas rules: port handles, port counts, cable orientation, loop rejection, rack slots, Wi-Fi association, auto layout. |
| `services/topology_diff.go` | Diff between two builds, shown during a review: on the canvas and in the list of changes. Covers the gaming plan and the game settings of a guest, so a proposal that changes only those still counts as a change. |
| `services/api_token_service.go` | Personal access tokens (`hlb_...`): only the SHA-256 is stored; scopes `read` / `propose`; optional single-build restriction. |
|`services/assistant_settings_service.go`|Per-user provider, model, encrypted key, rules for every build and the turn token limit (default 400000, 0 = none). `LoadKeyring` picks the master key (`SECRETS_KEY`, or a generated one kept in `system_settings` on instances without login).|
| `services/assistant_thread_service.go` | Stored chat messages: provider-neutral parts plus the provider's native message for replay. A tool result part also keeps `summary` and `duration_ms` for display. NUL characters are taken out before a row is stored (pitfall 27). |

### Proposal flow

```
propose_changes (MCP tool or chat tool)
  -> ApplyTopologyOps(current build, ops)      in memory, new entities get their final UUIDs
  -> BuildService.PreviewTopology              dry run: save + IPAM + validation, rolled back
  -> DiffBuilds                                stored with the proposal (status: pending)
builder polls GET /builds/:id/sync-state every 4s
  -> from an MCP client: a banner; from the chat: opens by itself
  -> reviewed on the live canvas (see Frontend Architecture)
POST /builds/:id/proposals/:pid/apply          replays the ops on the latest revision, then saves
```

- One pending proposal per build: a new one supersedes the older.
- Partial apply: `POST .../apply` takes `{exclude?: number[], auto?: bool}`. Excluded operations take the operations that need them along (`DependencyClosure`); the rest replay as usual. A subset that does not fit returns 422 `subset_invalid` and leaves the proposal pending; a full replay that does not fit is still a `conflict`. `POST .../preview` with `{exclude}` shows the subset without storing anything. The applied proposal keeps `excluded_ops`, and the next chat turn is told what was left out.
- Auto-apply: a build's owner may switch it on (`assistant_build_settings.auto_apply`). Only chat proposals without removals, without validation errors and with at most 25 changes qualify (`AutoApplyCheck`). The browser applies with `auto: true`; the server checks both again inside the lock (409 `not_auto_eligible` otherwise) and records `proposal.auto_applied`.
- A proposal says where it comes from (`source`): `mcp`, `chat` or `import` (a Proxmox import, see [Inventory and Proxmox Import](#inventory-and-proxmox-import), or a pasted nmap scan, Compose file or firewall config, `paste_import.go`). All three are reviewed and applied the same way; only an `import` may set `port_config` (`ApplyOptions.OwnerOps`).
- Apply rebases: edits saved after the proposal was created are kept. If the operations no longer fit, the proposal becomes `conflict` (409).
- Connections are addressed by their unordered node pair, never by edge ID.
- New entities keep their UUIDs in the stored operations, but a canvas position the server chose is not stored with them: `placeNodes` runs again on refresh and on apply, against the canvas as it is then. A position the model gave explicitly stays.
- `set_plan` is a JSON merge patch on the gaming plan (plus an optional kind), so it replays on a newer revision like any other operation. The answer to `propose_changes` carries the gaming report of the dry run (`gaming: {status, issues}`).
- The tools and `assistant.Instructions` do not vary by build kind: the instructions are byte-stable for prompt caching. The kind reaches the chat model through the per-turn context note in `agent.go`.

### Chat events

`POST /api/assistant/chat` answers with server-sent events (`agent.go`, consumed by `features/assistant/api/chat.ts`):

| Event | Carries |
|---|---|
| `turn_start` | thread and message id, provider, model |
| `text_delta` | a piece of the visible reply |
| `tool_pending` | `step`, `index`, `name`, `title`, `bytes`: the model has begun a tool call and is still writing it. Sent at the start and then at most every 300 ms. |
| `tool_call` | `id`, `name`, `title`, `detail`, `step`, `index`: the call is complete and about to run. `step`/`index` match the `tool_pending` before it. |
|`tool_result`|`id`, `name`, `ok`, `duration_ms`, and `error` or `summary` with `focus` (node ids the call was about)|
|`draft`|`step`, `index`, `operations`, and `diff` + `build` (the build as the operations so far make it, without addresses) or `error`. Only while a `propose_changes` call is being written|
|`proposal`|the proposal summary, `auto_apply`, and `auto_apply_reason` when auto-apply is on but the proposal needs a review|
|`question`|`id`, `question`, `options` (`label`, `description`), `multiple`: an `ask_user` call. The turn ends after it|
|`steer`|`message_id`, `text`: a message sent mid-turn (`POST /api/assistant/steer`), at the point the model reads it. Later events belong to a new reply|
|`usage`|`step`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `turn_tokens`, `limit`; only when the provider reported usage|
| `notice` | `text` for the user, for example that the step limit was reached |
|`error`|`code`, `message`; ends the turn. `budget` when the turn token limit was reached|
| `done` | `full`: the conversation reached its length limit |

- `detail` comes from `Registry.Describe` (per tool, from the arguments: "2.5G switch", "5 operations"), `summary` and `focus` from the tool's `Result`. MCP clients get `Result.Data` only.
- A request may carry `selection`: node ids selected on the canvas. `selectedNodes` keeps only nodes of that build, and the context note names them from the build's own data.
- When a model call fails or is stopped after text was written, that text is stored as an interrupted assistant row, so the transcript and the next turn agree on what was said.
- `GET /api/assistant/threads/:buildId` returns `running` while a turn on that build is still being worked on.

### Rules that must not be broken

- A provider key is write-only. `AssistantSettings` key fields are `json:"-"`; only `AssistantSettingsService.ResolveCredentials` decrypts, for one request. Never log, return or store the plaintext.
- Changing the provider or base URL wipes the stored key unless a new key comes in the same request.
- Provider SDK clients are built with explicit options only (`NewBetaMessageService`, `NewChatCompletionService`, ...). The SDKs' default clients read credentials from the server's environment, which must never be used for a user's request.
- All provider calls use `AssistantSettingsService.HTTPClient()` (`llm.SafeHTTPClient`): it checks the resolved address on every dial.
- `/mcp` always requires a token, also when `AUTH_DISABLED` is on. JWT routes never accept an access token, so a token cannot mint tokens.
- The SQL logger runs with `ParameterizedQueries: true`: statement values (chat text, ciphertext) never reach the log. Keep it that way.
- Model output is untrusted: the chat renders Markdown without raw HTML and without images.
- The short texts next to a step (`detail`, `summary`, a tool name) are built from what the model wrote. The server cuts them to one line of 80 characters (`brief`); the client shows them as plain text, never as Markdown.
- A proposal under review is drawn from `proposalPreview`. The store's live `nodes` and `edges` are not replaced, so autosave cannot see a proposal (pitfall 23).

---

## Gaming Builds

Since 1.3 a build has a **kind**: `homelab` (the default), `lan_party` or `game_server`. A homelab build behaves as before. The gaming kinds add a plan and a report. User guide: `docs/GAMING.md`.

### Pieces

| Package / file | Responsibility |
|---|---|
| `internal/gaming/kind.go`, `plan.go` | `Kind` and `Plan` (uplink, power circuits, event). Stored as `builds.kind` and `builds.gaming_plan` (jsonb). `Plan.Normalize` validates and never adds defaults, so the server returns a plan exactly as it was saved. |
| `internal/gaming/profiles*.go` | The game registry: one `Profile` per game or tool (ports, image, env, per-player figures). Attached to catalog services as the transient `Service.Game` in `Service.AfterFind`; it is not a column. |
| `internal/gaming/instance.go`, `sizing.go` | A game server is a guest with `details.game = {profile, players, exposure, port_offset}`. `SizeServer` is base plus per player; `ResolvePorts` adds the offset. |
| `internal/gaming/report*.go` | `ComputeReport`: pure functions over a flat `ReportInput`. Server checks run for every build; party checks run for `lan_party` and for any build with a `lan_table`. Every `Issue` has a stable `Code`. |
| `internal/gaming/compose.go` | One compose file and `.env.example` per host for its game servers. |
| `internal/gaming/merge.go` | `MergePlan` (the merge patch behind `set_plan`) and `DiffPlans`. |
| `services/gaming_service.go` | Build to `ReportInput`; serves `GET /api/builds/:id/gaming-report`; `GameComposeFiles`; the `gaming/` files of the export bundle. |
| `services/topology_gaming.go` | Rules for the two gaming node types, shared by the save path and the change-set engine. |
| `frontend/src/features/gaming/` | Game plan dialog (report and plan details), game server settings on a guest, table / console / circuit fields. `lib/sizing.ts` and `lib/table.ts` repeat the backend's arithmetic for instant feedback; the report always comes from the backend. |
| `frontend/src/features/builder/lib/planner/` | Pure plan builders behind `/planner`: `homelab-plan.ts`, `lan-party-plan.ts`, `game-server-plan.ts`. |
| `frontend/src/features/builder/lib/connection-rules.ts` | `checkConnection`: the canvas copy of the connection rules. |

`internal/gaming` imports nothing internal, so `models`, `services` and `assistant` can all use it.

### Node types

- `console`: a leaf with one link, cabled or Wi-Fi. IP zone offset 30. No guests, no components, not rack-mountable.
- `lan_table`: N seats and their table switch as one node (`details.seats`, `seat_watts`, `switch_ports`, `switch_speed`). It has no address; one cabled uplink to a switch or router. `power_draw` is seats x seat_watts + 10 unless set by hand. A `pc` or `console` drawn on its own counts as one seat.
- `details.circuit` on any powered node names a circuit of the plan. `details.wifi_clients` on an access point counts devices that are not drawn.

### DHCP demand

Table seats and `wifi_clients` are sent to hlbIPAM as `dhcp_clients`. The pool of a subnet grows to `max(default, ceil(demand x 1.25))`; with no demand it is unchanged, so homelab allocations do not move. The backend stores the result as `details.dhcp_pool {start, end, size, clients}` on the gateway. That key is derived (see pitfall 15).

### Rules that exist in more than one place

Change them together.

| Rule | Backend save | Change-set engine | Canvas |
|---|---|---|---|
| Wi-Fi association: `access_point` to `pc` / `minipc` / `sbc` / `console` is always wireless, needs no hub and does not take the access point's port | `build_service.go` (`validateEdgeEndpoints`) | `topology_ops_connections.go`, `topology_ports.go` | `connection-rules.ts` |
| A `lan_table` has one cabled uplink; floor types (`console`, `device`, `lan_table`, `power_outlet`, `internet`), racks and VPS cannot sit in a rack | `build_service.go`, `rack_validation.go` | `topology_ops.go`, `topology_ops_rack.go` | `connection-rules.ts`, `lib/rack/geometry.ts` (`isRackable`) |
| Table defaults: switch size for the seats, power draw | `topology_gaming.go` | `topology_gaming.go` | `features/gaming/lib/table.ts` |
| Game server sizing and ports | `gaming/sizing.go` | `topology_ops_guests.go` | `features/gaming/lib/sizing.ts` |

A new node type has to be added in: hlbIPAM `core/types.go`; backend `build_service.go` (known types), `ip_service.go` (`nonNetworkTypes` if it has no address), `topology_ops.go` (addable types, default names), `taxonomy.go`, `testutil/pgtest.go` (the IPAM stub); `assistant/instructions.go` and `tools_proposals.go`; frontend `types/index.ts`, `lib/hardware-config.ts`, `lib/hardware-taxonomy.ts`, and in `features/builder`: `hardware-node.tsx`, `hardware-toolbox.tsx`, `lib/layout/structure.ts` (`UPSTREAM_RANK`, `TYPE_ORDER`) and, if its card is built differently, `lib/layout/from-flow.ts` (`estimateNodeSize`). If it can be mounted in a rack: its height and depth in `lib/rack/geometry.ts` (`DEFAULT_DEVICE_U`, `FULL_DEPTH_TYPES`) and in `backend/internal/rack` (the same tables; regenerate the vectors, see [Racks](#racks)).

---

## Inventory and Proxmox Import

Two connected things. The **inventory** is what a user owns; a **Proxmox import** is what really runs on it. User guide: `docs/INVENTORY.md`.

### Pieces

| Package / file | Responsibility |
|---|---|
| `internal/inventory/` | Pure rules: kinds (`device`, `component`, `accessory`) and their types, `Specs`, `Item.Normalize`, `State` (how an item reads), `Item.NodeDetails` (an item as a node). Imports nothing internal. |
| `services/inventory_service.go` | `inventory_items` per account. `List` adds to each item its placements (read from `nodes` and `node_components` of the user's builds), what its integration last reported, and the derived `state`. |
| `internal/netguard/` | Which addresses the server may call for a user. `llm/ssrf.go` and the Proxmox client both use it: one policy. |
| `internal/proxmox/` | `client.go` reads a cluster (GET only); `payload.go` parses the API's resources and a pasted export; `match.go` suggests which inventory item a host is; `reconcile.go` compares hosts and guests with a plan. Everything but the client is pure. |
| `internal/proxmox/pvetest/`, `cmd/fakepve/` | A made-up cluster. Go tests run the real client against it; `go run ./cmd/fakepve` serves it over TLS for a browser (see Running Tests). |
| `services/integration_service.go` | `integrations` per account: address, token id, encrypted secret, trusted certificate, the last snapshot. `Test`, `Sync`, `LinkItem`, `CreateItemFromHost`. |
| `services/proxmox_import.go` | `Plan` (the comparison; changes nothing) and `Import` (a proposal for an existing build, a new build otherwise). |
| `frontend/src/features/inventory/` | The panel beside the canvas, the inventory page and dialog, the item form, the "Physical machine" block of a selected device. `lib/place.ts` puts an item on the canvas. |
| `frontend/src/features/integrations/` | The Proxmox dialog (connection, hosts and inventory, compare and import) and the Integrations section of the panel and of the inventory page. |
| `frontend/src/lib/asset-link.ts` | Reads and removes the link between a node or component and an inventory item. |

`internal/inventory` and `internal/proxmox` import nothing of `services`, so the rules can be tested without a database.

### An item on the canvas

- The inventory belongs to the account. A build does not own an item, it points at one: `details.inventory_item_id` on a node or an internal component, with `details.inventory_label` (the item's name, so a build still says what the machine is on a share link, or after the item was deleted) and, for a component, `details.inventory_quantity`.
- The node's name is its role in the build ("proxmox-01"); the item keeps its own ("Lenovo M75q #1"). Renaming one does not touch the other.
- One device is one node on a canvas: placing it again selects the node it is. The same item may be planned in several builds, which may be variants of each other.
- Where an item is planned is never stored with the item. `InventoryService.placements` reads it from the builds.
- `status` is what the owner set; `state` is what lists show. `inventory.State` makes an available item "in use" when a build plans every unit of it, or when it is the machine behind a host an integration reads. Broken and sold stay as set.
- Memory is an internal component of type `ram` (`ComponentType = HardwareType | 'ram'`); a host's capacity stays `details.ram`. A kit at least as large as what is fitted takes its place, a smaller one is added (`ramAfterInstall`). `lib/upgrade-hints.ts` offers spare memory to a host that is short of it, in the device's panel and in the readiness report.
- A copy is not the same machine: duplicating a node, or saving it as a blueprint, drops the link and the MAC address (pitfall 39).

### Proxmox: reading

- A connection is an address, a token id (`user@realm!name`) and the token's secret. Nothing is ever written to a cluster: the client sends GET only.
- The first calls (`/version`, `/cluster/resources`) must succeed. The rest (`/cluster/status`, each host's `status` and `network`, each guest's `config`, the addresses of running guests) is read where the token may, and left out with a line in `Snapshot.Notes` where it may not.
- What was read is stored with the integration (`integrations.snapshot`, jsonb). Comparing and importing work on the stored snapshot; only Test, Save and "Read again" call the cluster.
- An instance that may not call private addresses, or has no master key, reads a pasted export instead: the output of `pvesh get /cluster/resources --output-format json`. It lists hosts, guests and storage with their sizes; processor models and addresses are not in it.
- `match.go` scores an inventory device against a host (processor model, memory, threads, name; a MAC address or an existing link decides). The owner links; nothing is linked by itself.

### Proxmox: importing

```
POST /api/integrations/:id/reconcile  {build_id?, hosts?}   -> ImportPlan    (changes nothing)
POST /api/integrations/:id/import     ImportDecision        -> ImportResult
  existing build: change set -> ProposalService.Propose (source "import") -> reviewed on the canvas
  no build:       a router at the hosts' gateway, a switch, the chosen hosts and guests, written directly
```

- A host is paired with a planned device by the owner's choice, then by `details.proxmox_node`, then by the inventory item both point at, then by name (`PairHosts`). A guest is paired by `details.proxmox_vmid`, then by name.
- An import into an existing build never writes. It is a proposal like an LLM's, with the same review, Apply and undo, and it is one proposal: at most `MaxTopologyOps` changes.
- Guests that are stopped are left out unless ticked; a planned guest that is not on the cluster stays unless the owner removes it. Proxmox does not see inside its guests, so "only in the plan" may well be a container inside a virtual machine.
- Real addresses are taken over only where the address plan keeps them: inside the network of a router of the build, unused, and outside that router's DHCP range (pitfall 38). `ImportResult` says how many were left to the plan.
- A second import of the same cluster changes nothing: imported guests carry `proxmox_vmid`, imported hosts `proxmox_node`.

### Rules that must not be broken

- The token secret is write-only. The secret fields of `Integration` are `json:"-"`; only `IntegrationService.openSecret` decrypts, for one reading. It is sealed with the same keyring as provider keys (`SECRETS_KEY`) and bound to the owner and the integration through the AAD. Never log, return or store the plaintext.
- A stored secret is used only for the address and token id it was stored for. Changing either wipes it unless a new secret comes in the same request; a changed address also forgets the trusted certificate.
- A certificate no public authority signed is not accepted silently. `Client.verify` reports its SHA-256 before anything is sent; the owner trusts it, and from then on only that certificate is accepted (`tls_fingerprint`). There is no switch that ignores certificate errors.
- Every dial goes through `netguard.DialControl`. The client follows no redirect and takes no proxy from the environment.
- Inventory and integration routes take a session only, never an access token, and are not LLM tools.
- The server calls out for one user at most 6 times a minute (burst 12), whichever route asks.

### Rules that exist in more than one place

Change them together.

| Rule | Backend | Frontend |
|---|---|---|
| An item as a node: which details it brings | `inventory.Item.NodeDetails` | `inventoryItemToDragData` in `features/inventory/lib/inventory.ts` |
| Kinds, types, places | `internal/inventory/inventory.go` | `features/inventory/lib/inventory.ts` (`TYPES`, `LOCATIONS`) |
| The details that name the asset | `inventory.DetailItemID`, `DetailLabel`, `DetailQuantity`; `services.DetailProxmoxNode` | `lib/asset-link.ts` (`ASSET_DETAIL_KEYS`) |
| What an import counts as one change | `proxmox_import.go` (`buildOps`) | `features/integrations/lib/import-selection.ts` (`countChanges`) |

---

## Power, Ports and VLANs

Three things a cable can say besides its speed: where a device gets its power, what a router port is for, and which VLANs a switch port carries. The rules are pure and exist twice, in `backend/internal/wiring/` (imports nothing internal) and in `frontend/src/features/builder/lib/power-ports.ts` and `port-config.ts`.

### Power

- `ups`, `pdu` and `power_outlet` are power sources: no network handles, no address, only sockets (`details.outlets`; defaults 6, 8, 2). A power outlet is the wall: it has no input; a UPS and a PDU have one.
- Every other powered device has `details.psu_count` power inputs (default 1, 0..4). Racks, components and VPS have none.
- A power cable is an edge of type `power` that always runs **from** a socket `pwr-out-N` **to** an input `pwr-in-N` (0-based). The store, the shared page and the change-set engine turn a drag the other way round. It takes no network port, and two power cables between one pair are allowed (a dual PSU on one PDU). Power cables may not loop.
- `details.power_load` `{load_w, capacity_w, sockets_used, sockets}` on every power source is derived: `writePowerLoads` (`services/power_service.go`) writes it at the end of every save. A device's draw (its own plus its components') is split evenly over its plugged-in inputs. Capacity: UPS `capacity_w`, else 60% of `capacity_va`; PDU `amps` × the voltage of the outlet above it (230 by default); outlet `breaker_amps` × `voltage` (16 A, 230 V).
- `wiring.Warnings` adds to `ValidateNetwork`: an overloaded source, a source with every socket used, a device with some of its power supplies unplugged, two power supplies that depend on the same source or circuit (`details.circuit`).
- Before power wiring a UPS had network ports, and any cable with a UPS at one end was its feed, stored as an `ethernet` edge between `ethN` and `target-0`. The canvas cannot draw such an edge on a UPS any more, and the save validation refuses it, so `ConvertLegacyPowerCables` (`services/legacy_power_cables.go`) runs at every startup and rewrites them: the power source feeds the other end (outlet, then UPS, then PDU when both are sources) from its first free socket into the first free input. A cable is dropped when the device has no power input or none free, when a power cable already joins the two, or when it would close a loop; a source with too few sockets gets more (up to 48). Each changed build gets a new revision, so an open canvas loads it again; `updated_at` is left alone. A build without such cables is not touched. The owner is told in the What's new dialog: one `UserNotice` (kind `power_cables`) per changed build lists every cable by the names its devices had, converted or removed and why (`PowerCablesNotice`).

### Ports of a router, firewall or switch

- `details.port_config` holds per-port settings keyed by handle (`target-0`, `ethN`): `role` (`wan`, `lan`, `dmz`, `vpn`, `unused`; `target-0` is WAN and `ethN` LAN unless set), `address` (a CIDR such as `192.168.10.1/24`), `dhcp`, `untagged_vlan`, `tagged_vlans` (switch only), `comment`. A switch defines its VLANs in `details.vlans` (`id`, `name`, `color`, `subnet`). `validateWiringDetails` refuses anything else on save; LLM operations cannot write these keys.
- The port count and `port_config` change together: `withPortCount` never drops below a cabled port and prunes settings of ports that are gone.
- A LAN or DMZ port with an address is a gateway of its own: `planIPAM` sends it to hlbIPAM as router `<node>:<handle>`, devices behind that port take addresses from its subnet, and the result is stored in `details.port_networks` (derived, like `dhcp_pool`).
- A cable whose ends share a VLAN with a colour is drawn in that colour (speed stays in the badge); ends with no VLAN in common draw amber and are a warning.

### Rules that exist in more than one place

|Rule|Backend|Frontend|
|---|---|---|
|Power handle counts and geometry, orientation of a power cable|`wiring/power.go`, `build_service.go` (`validateEdgeEndpoints`), `topology_ops_connections.go`|`lib/power-ports.ts`, `connection-rules.ts`, `hardware-node.tsx`, `lib/layout/units.ts`|
|Port settings and VLANs: validation, VLAN set of a port, the colour of a cable|`wiring/ports.go`, `wiring/checks.go` (`CableVLAN`)|`lib/port-config.ts`|

---

## Racks

A rack is an elevation drawn to scale: 1U is 36 px and the equipment of a 19-inch rack 360 px, close to a real rack's proportions, so a 24U rack with its rear is about 980 × 970 px. Every mounted device is a front panel exactly the height of its units, with its ports and sockets on the panel. When something is mounted at the back, or the owner asks for it, the rear stands beside the front. One rack at a time can be opened in the rack view beside the canvas. A rack made before the elevation is a classic rack (see [Classic racks](#classic-racks)).

### Pieces

|Package / file|Responsibility|
|---|---|
|`features/builder/lib/rack/geometry.ts`|Stored keys, limits and defaults; unit numbers and labels (`unitLabel`: "U12", "U12–U13"); the drawing (`rackBox`, `mountRect`, `stripRect`); where a pointer lands (`mountTargetAt`); the handles of a panel (`panelHandles`)|
|`lib/rack/occupancy.ts`|What takes which units (`rackContents`), clashes, free slots, placing devices without a unit (`placeUnplaced`), a resize that keeps unit numbers (`slotsAfterResize`), units used per face, the faces drawn (`facesOf`)|
|`lib/rack/canvas.ts`|The one React Flow node of a device, rack or mounted device (`flowNodeOf`, `flowNodesOf`); the load step (`settleRacks`, `repairClashes`); `relayoutRacks` after a rack changes|
|`lib/rack/view.ts`, `drop.ts`, `edits.ts`, `library-drag.ts`|What a rack card shows, worked out once per graph (`rackCanvas`); where a drag lands and why it cannot; the rack edits behind the store actions; what is dragged from the library|
|`lib/rack/cables.ts`|The route of a cable with a mounted end: inside the rack and out of it. The canvas (`lib/cable-path.ts`) and the layout engine use the same function|
|`components/rack-art.tsx`, `rack-art-data.ts`|The pictures, free of React Flow and the store: a face's elevation (`RackBackdrop`, `RackElevation`), accessories (`RackItemPlate`), depth shadows, the drop outline (`RackDropArt`), the header figures (`RackFigures`, `rackFigures` drops BTU/h, then watts, when the line would not fit), a device's front (`DeviceFace`, `PanelFace`, `StripFace`) and `panelGeometry`. The canvas and the rack view draw the same pictures|
|`components/rack-node.tsx`, `rack-panel.tsx`, `rack-fields.tsx`|The rack card (art, accessory drag, drop preview, the "Open in the rack view" button and header double-click); a device panel or vertical strip (`DeviceFace` plus its React Flow handles, which are transparent hit areas); the rack blocks of the properties panel|
|`components/rack-view/*`, `store/rack-view.ts`|The rack view (see [The rack view](#the-rack-view)); `useRackView` holds which rack it shows|
|`components/side-panel-shell.tsx`|`ResizableAside`: the docked, resizable column beside the canvas (divider by pointer and keyboard, width remembered); the side panel and the rack view are both one|
|`components/classic-rack-node.tsx`, `lib/rack/switch-view.ts`|The classic rack card (its "Redraw to scale" pill is a `NodeToolbar`, above the cables) and `RackCardNode`, which picks it or the elevation; `redrawToScale` / `redrawAllToScale` with their toast|
|`backend/internal/rack/`|The same rules in Go, importing nothing internal; `classic.go` is the classic geometry|
|`services/rack_validation.go`, `topology_ops_rack.go`, `classic_racks.go`|Save validation; `rack_u`, `rack_face` and `rack_half` of the change-set engine; `MarkClassicRacks`|

### Data

- **Rack:** `rack_size` (1..60, default 24), `rack_width` (19 or 10), `rack_numbering` (`top` puts U1 at the top; U1 is at the bottom otherwise), `rack_show_rear`, `rack_items`.
- **Accessories** (`rack_items`): `{id, kind, label?, position, units, face?, half?, ports?}`, kinds `patch_panel`, `blank`, `shelf`, `cable_manager`, `brush`. An accessory is not a node: it takes units and has no cables. Only the owner writes them.
- **A device taken out** keeps `rack_half`, so it goes back into a half when mounted again; the save checks rack keys only on mounted devices.
- **A mounted device:** `parent_id` is the rack. `details.rack_position` is the unit row its top takes, 0-based from the top of the rack whatever the numbering. Then `rack_units` (else `DEFAULT_DEVICE_U` of its type), `rack_face` (`front` or `rear`), `rack_half` (`left` or `right`), `rack_depth` (servers, NAS, UPS and PCs fill the depth unless they say `half`), and for a PDU `rack_mount: 'side'` with `rack_side`: a vertical strip in a side channel that takes no units, `rack_units` being its length.
- **The x/y of a mounted device are derived.** The canvas places it at `mountRect` and ignores what is stored; the backend works them out with the same rules. React Flow needs a rack before its devices in `nodes`, and a mounted device has no `extent`, so it can be dragged out.
- **Not mountable:** floor types, racks, VPS and parts (CPU, GPU, disk, HBA, PCIe card, RAM).
- **Classic rack:** `rack_style: 'classic'`, the only value it may have. A rack without it is an elevation. Owner only: the change-set engine neither writes nor removes it.

### Rules

- **Clashes.** Two things clash when their rows overlap, they overlap sideways (a half-width device takes one half), and they are on the same face or one of them fills the depth. Strips clash only with strips in the same channel of the same face.
- **Shelves.** A shelf is a surface: a device stands on it, sharing its units, when it is on the same face, within the shelf's width and with its bottom at or above the shelf's lowest unit (it may reach above); any other accessory clashes with a shelf. `Want.kind` says whether a device or an accessory is being placed (`wantOf`, `itemWant`). A device dropped or added next to a shelf goes to the nearest empty units unless it is put on the shelf itself (`nearestFreeSlot`); it stands on a shelf otherwise only when no empty units are left.
- **Grabbing.** A thing being moved keeps the point where it was grabbed (`anchorY` and `anchorX` in `mountTargetAt` / `dropTarget`), so it moves only when the pointer has gone half a unit, and a half-width panel or a strip changes side by its own middle, not the pointer's; something new from the library or a tray is placed by its middle. A small device (mini PC, SBC, modem, router, firewall, switch, AP) dropped on a free half beside a half-width device takes that half (`canTakeHalf`).
- **Widths.** `deviceWidthOf` reads a device's form factor: "1U rack", "2U rack" are 19-inch, one that names 10 inches is 10-inch, anything else says nothing. A 19-inch device is refused in a 10-inch rack ("<device> is 19-inch; <rack> is 10-inch") on the canvas, in the rack view and by the change-set engine, which also refuses narrowing a rack that holds one; a strip in a side channel is exempt. One already stored is a validation warning (`rack_width_mismatch`).
- **Unit labels** come from `unitLabel` everywhere: canvas, properties panel, setup guide, table view, `rack-plan.csv`, the proposal diff and the LLM tools. `rack_u` in a tool call is the lowest unit as printed on that rack.
- **Resizing** keeps every unit number: with U1 at the bottom everything moves by the units added. A resize that would push something out is refused with its name.
- **A device without a unit** goes into the first free gap from the top; a UPS or a PDU from the bottom. Empty units come before shelves.
- **Save.** Keys, accessories, bounds and the VPS rule are checked strictly. A clash is refused only when the save adds it: clashes a build already holds (the old canvas let a full rack take a device) are kept, so such a build still saves and takes proposals. The canvas repairs them when it opens the build: the first device in node order keeps its units, a later one moves to the nearest free units or out beside the rack, and the repair is saved once.
- **LLM tools.** `add_node` and `update_node` take `parent`, `rack_u`, `rack_face` and `rack_half`; `parent: ""` takes a device out, beside the rack. `get_build` shows `rack_u` on mounted devices and `rack_info` (size, width, numbering, free units per face, accessories) on racks.

### On the canvas

- **Panels.** Inputs sit on the ears: the uplink, extra NICs and BMC on the left, power inlets on the right; a half-width panel has both on its outer ear. Outputs sit along the bottom edge. A strip takes power at its top and has its sockets on the side facing the equipment.
- **Cables in a rack** run only in the seam under a panel, in a side channel (4 lanes; a device's cables share lane `slot % 4`) and in the trays under the header and above the plinth. A cable never crosses a panel, and it leaves the rack on the side that faces its other end: straight out of an outer channel on that side, else along the nearer tray to that side.
- **Mounting.** Drop a device from the library, or drag a card onto a face: the preview outlines the units it will take, red when nothing fits. Drag a panel out of the rack to take it out; ArrowUp and ArrowDown move it to the next free units. When several cards are dragged together, mounted devices go back to their units. A drag starts after 4 px (`nodeDragThreshold`), and below `FAR_ZOOM` a mounted panel cannot be dragged at all (a drag pans). Every rack action is one undo step and is refused during a review. Deleting a rack deletes what is in it, as before, and says so: "Deleted Main rack and the 10 devices in it." with Undo.
- **Room around a rack.** When a rack's box grows (its rear appears, it is redrawn to scale, resized or made wider), `relayoutRacks` moves each card it would cover just clear of it (24 px): right when the rack grew wider, down when it grew taller, the shorter way only when it grew both; a card it pushes passes the push on in the same direction. It happens in the same undo step and without drift when the rear is toggled. The change-set engine does the same on the server (`pushFromGrownRacks`, `topology_layout.go`), so a proposal that puts something at a rack's rear never saves the rack over its neighbour. Whatever is set down beside a rack (take out, repairs, the redraw) goes to free room found by `freeRoomNear` / `setDownBeside` (`lib/rack/canvas.ts`), never onto another card.
- **Far out.** Below `FAR_ZOOM` a panel shows only its name, shrunk to fit (on two lines on a panel of 2U or more) rather than cut, the rack its name large, and the rails U1 and every fifth number. "Rack view" is then a `NodeToolbar` pill of constant size, shown while the rack or one of its devices is selected, or the rack or one of its devices is hovered (`useRackHover`, kept 250 ms so the pointer can reach the pill); a double-click anywhere on a rack opens the view.
- **Port tooltips.** `portInfoOf` (`rack-art-data.ts`), worked out once per graph, labels every cabled handle of a panel with its other end: "eth5 → pve2 NIC 2 · 10 GbE · VLAN 20", "PSU 1 ← Vertical PDU socket 3"; the canvas, shared canvases and the rack view use it.
- **A rack card** reads the store only for its own drop preview and selected accessory; what it shows (faces, units used, power, heat, depth shadows, clashes) comes from `rackCanvas`, once per graph.
- **Zones.** A zone outline counts a device mounted in a rack with the rack's whole frame (`buildZone`), so the outline and its label stay outside the rack; a rack holding devices of two zones lies in both. Zone labels are drawn in a layer of their own above every card and rack (`.network-zone-label-layer`, no pointer events), so no label hides behind a rack at any zoom; the labels of zones whose outlines start at one corner stack upward above the outline (`labelRow`).
- **Text.** Names at 14 px on full-width 19-inch panels (an ellipsis when too long), at 13 px or two lines of 11 px on half-width and 10-inch panels, the full name on hover; unit numbers on both rails. Drive bays take only the room the name leaves ("+N" for the rest). A 48-port switch draws its ports in two staggered rows, each port above its own handle. A device standing on a shelf has no ears, and one resting on the ledge draws the ledge under itself (`shelvedDevices`, worked out once per graph).
- **Cables.** Cables from an ear run down to the seam under the panel before they cross the rail, so no cable strikes through a unit number. The badge of a cable that leaves the rack stands outside it where no other cable of the rack runs through it (`badgeOfExit`): over the uplink of the card it goes to; for a cable into another rack, at the rack of the device it feeds, just above that cable's own way in; else just above its own exit line beyond the column where the cables of that side turn. Rack badges are drawn above the rack's cables. The badge of one that stays inside a rack shows only while the cable or one of its devices is hovered or selected (`rackCableLook` in `lib/cable-path.ts`, hover from `lib/hovered-node.ts`); then it stands beside the rack at the height of the far device and names it ("10 GbE · NAS · VLAN 20", at most 132 px wide). Only the name is shortened, or left out when there is no room for it; speed and VLAN are never cut, and the whole text is the badge's title (`RackBadgeBody`). With one face shown it stands on the side of the device's half, or of its nearer handle when the device is full width; with both faces shown, on its face's side (front left, rear right), the two halves of one unit stacked inside that unit. A strip's badge stands above or below the rack, never beside it. Parallel cables between two devices (uplink, second NIC, BMC) take one column each, further out (`parallelRanks` in `withRackCables`, once per graph). So no two badges of one device overlap (`endMark` in `lib/rack/cables.ts`). A power cable inside a rack is faint until it or one of its devices is selected, and a second power feed (`pwr-in-1` and up) is dashed everywhere, so feeds A and B differ.

### The rack view

- **Opening.** The "Rack view" pill and a double-click on the rack, "Open rack view" in the rack's properties panel, "Open rack view: <rack>" in the command palette, the `R` key (the selected rack, the rack of the selected device, or the only rack; not while typing). It closes with its button, a second Escape, when its rack is deleted, when another build opens and when the builder unmounts.
- **Layout.** `[canvas][rack view][side panel]`. Default width: half of the room left of the side panel, at least 420 px, and the canvas keeps at least 360 px; below 1024 px, or without that room, it covers the canvas. The width is remembered (`hlb-rack-view-width`).
- **Drawing.** The same art as the canvas, in rack-card px, under one CSS `scale()` cropped to the faces shown; only the faces shown are drawn, and the face follows the selection. It opens showing the whole rack when that is at least 0.9× both ways (the smaller of the two fits), else fitting the width up to 100%, with the rack centred in the pane; the zoom and faces chosen for a rack are kept for the session (`useRackView.choices`). Fit width, fit height, 100%, + and −, Ctrl+wheel, 0.25× to 3×; the zoom is frozen while something is carried. Both faces when they fit, with a Front / Rear / Both switch. The elevation area never scrolls by itself (`overflow: clip`); only `.rack-view-scroll` does. `DeviceFace` gets a `detail` level from the zoom (far, normal, large: model and watts too). No React Flow in the pane, and its selectors do no work while the device list is the same array, so a drag on the canvas does not render it.
- **Editing.** A pointer position is divided by the zoom and handed to the canvas's own `dropTarget`, so the preview and the refusal text are the canvas's. Drag a panel, accessory or strip to move it; drop it on the tray to take it out; drag from the tray ("Not in a rack", "Accessories") to mount or add. A drag scrolls the pane only after the pointer has rested 300 ms at its edge. On a touch screen a thing is picked up only after a hold of 400 ms that moves less than 8 px; a swipe scrolls the pane (`touch-action: pan-x pan-y`) and moves nothing. A tap finds its unit from the click itself (a finger has no hover): a tap on a chip arms it and a tap on a free unit puts it there ("Tap a free unit to put <name> there."), a tap on a free unit with nothing armed shows its "+". With a chip armed, a tap or click on a taken unit or on a panel says what holds it, naming a full-depth device seen from the other face ("U9 is taken by Proxmox 1 (full depth): choose a free unit."), and a refused placement keeps the chip armed. A "+" on a free unit adds an accessory, mounts a tray device, or adds a new device of a common type already mounted (`addHardware` with its place: one undo step). A device dropped into the pane is selected. The elevation is one tab stop: arrows move the selection one unit (Shift: five, or on to the next free units), Left / Right change the half, the channel or the face, Delete takes a device out (never deletes it) or removes an accessory, Enter selects or opens the "+" menu; the cursor scrolls into view and is drawn above the panels. A chip armed from the keyboard starts the cursor at the first unit where it fits, worked out once when it is armed and scrolled into view, so an autosave that lands while the arrows walk does not move it ("Use the arrow keys, then Enter, …"), and Enter on a taken unit says what holds it. Keys pressed in the pane do not reach the canvas, except undo, redo and save.
- **Selection.** A device picked in the view is the canvas selection, so the properties panel shows it; the one-line strip under the elevation has its unit label, size and quick actions. A device is announced as "Proxmox 1, 192.168.1.151, U7–U8, front" (the address when it has one, right after the visible name). Below 640 px of pane the strip drops the words of the place, below 480 px its face and width buttons go behind "…". "Show on canvas" closes the view when it covers the canvas.
- **The foot of the pane** has a fixed height whatever is selected, so selecting never changes the zoom or moves the rack under the pointer. Its tabs: "Not in a rack (n)", "Accessories" and "Cables (n)". Selecting a device with cables shows its cables, one row per cabled handle ("eth24 → Camera 1 NIC 1 · 1 GbE · VLAN 20", from `portInfoOf`); clearing the selection goes back to the tab shown before. A device placed from the tray is selected but the foot stays on the tray. On a pane under 520 px tall the foot shrinks to its tabs and one row. The list is one Tab stop (arrows, Home, End), and the row pointed at or focused lights that cable and its far end. In the elevation the selected device's cables are routed with the canvas's `rackCableRoute`, and the cables that leave the rack get one label per side ("9 cables → Camera 1, Camera 2, +7"), kept clear of the selected device's name.
- **Locked** during a review and before the build is ready; a classic rack shows a notice with the switch instead of the elevation.

### Classic racks

The owner asked to keep the racks people made before the elevation. A classic rack is drawn and edited as before: a column 280 px wide with 90 px per unit, numbered from the top, holding the devices' full cards (`parentId` with `extent: 'parent'`, capped to `units × 90 − 6` px), without a rear, halves, strips or accessories; a VPS and parts may sit in it, as before. It is the one deliberate legacy path in the code; nothing makes a new classic rack.

- **Marking.** `services.MarkClassicRacks` runs once at startup (the `system_settings` key `classic_racks_marked` records it): every rack in `nodes`, in `build_versions.snapshot` and in `gallery_entries.snapshot` without `rack_style` gets `rack_style: 'classic'`; each changed build gets a new revision and its owner a `UserNotice` of kind `classic_racks` (`{racks: [{id, name}]}`), which the What's new dialog lists with Show. Racks made afterwards stay elevations, a copy of a classic rack included.
- **On the canvas** (`RackCardNode` picks `classic-rack-node.tsx`): a card lands on the nearest free row when dropped on the rack (rows may overlap when it is full, as before), is taken out by dragging it off, and moves a row with the arrow keys. No load repair touches a classic rack, so opening one changes nothing. Its cables are ordinary card cables (`rackedEnds` skips it), and the layout engine moves it as one unit with its cards.
- **Redraw to scale** (`migrateRack`, `migrateAllRacks`, one undo step each, refused during a review): `rack_style` is removed and `rack_numbering` set to `top`, so every unit number stays as the owner saw it; each device keeps its row (`rack_position`, else its stored y) and gets an explicit `rack_units`, so no height changes; elevation-only keys go; a VPS or a part is set down beside the rack; then `repairClashes`, and the grown rack pushes its neighbours clear. The toast names what moved ("Proxmox 2 moved to U14–U15; GPU 1 was set down beside the rack."). It is offered in the pill above the classic card, in its properties panel, in the rack view, in the command palette ("Redraw every rack to scale") and from the What's new notice. There is no way back but Undo. The pill is never wider than its rack on screen: the whole line "Classic rack · Redraw to scale" from 240 px, the button alone from 140 px, a ruler icon below that, so the pills of racks side by side never overlap.
- **Save.** A classic rack is checked the old way (whole numbers, `rack_position` 0..59, no clash check); the elevation-only keys are refused on it and its devices (`<rack>: <key> needs the rack redrawn to scale`). The change-set engine mounts in it with `rack_u` numbered from the top and refuses `rack_face` / `rack_half`. The setup guide, table view, `rack-plan.csv`, pictures and `get_build` read it as one front column numbered from the top.

### Rules that exist in more than one place

|Rule|Frontend|Backend|
|---|---|---|
|Geometry, defaults, numbering, clashes, free slots, resizing; the classic geometry|`lib/rack/geometry.ts`, `occupancy.ts`|`internal/rack` (`classic.go`)|
|What the canvas writes and the save accepts|`lib/rack/edits.ts`, `components/rack-fields.tsx`|`services/rack_validation.go`|
|What a classic rack is and how the switch leaves it|`lib/rack/edits.ts` (`migrateClassic`), `canvas.ts`|`services/rack_validation.go`, `classic_racks.go`|

Both sides test against `backend/internal/rack/testdata/vectors.json`. `frontend/src/features/builder/lib/rack/vectors.test.ts` writes it when run with `RACK_VECTORS=write`; after a deliberate change, rewrite it, then make `go test ./internal/rack/` pass.

---

## Frontend Architecture

### State Management (Zustand)

The builder feature uses a single Zustand store at `features/builder/store/builder-store.ts`.

**One save path.** `reassignAllIPs` is the only action that saves. It sends `getBuildData()` and the revision to `PUT /builds/:id/topology`; the backend saves and calculates the addresses in one transaction, and the answer's addresses and derived details are merged into `nodes` and `hardwareNodes`. Saves, `openBuild`, `syncWithServer` and `applyProposal` run one after another through one queue (`enqueueTopologyMutation`), so a reload never overtakes a save.

**Which build is open:**
- The browser keeps only `currentBuildId`, `projectName` and `buildKind` (`store/workspace-storage.ts`, key `hlb-workspace`, forgotten when the session ends). The canvas is read from the server again: a copy kept in the browser went stale and was shown by pages that never loaded a build.
- `buildStatus` (`idle`, `loading`, `ready`, `error`) says whether the graph in the store belongs to `currentBuildId`. After a page reload it is `idle`: the id is known, the graph is not. Nothing is saved, compared with the server or reviewed before it is `ready`.
- `openBuild(id)` empties the graph before it loads another build, so the previous one is never shown or saved under the new id. The builder and the Config Generator call it. Setup Guide uses `hooks/use-current-project.ts`, which loads the build when only its id is known and clears it on a 404 or 403; the sidebar reads the same hook without loading.
- `loadBuild` keeps `measured`, `width`, `height` and `selected` of the nodes that stay (pitfall 21), drops the validation issues and an open proposal preview, and sets `lastSyncedFingerprint`.

**Saving:**
- `saveState` (`saved`, `unsaved`, `saving`, `error`), `lastSavedAt` and `saveError` live in the store. The canvas header (`save-state-chip.tsx`) and the sidebar's project card show the same state.
- Every save carries the project's name, so a rename on the canvas (`project-menu.tsx`) is `setProjectName` and a save, and goes back to the old name when that save fails. There is no "reassign IPs": every save recalculates the addresses, and "Save now" (Ctrl+S) is the way to ask for one.
- `store/autosave.ts` (`startAutosave`, started by the builder) watches the store, not React renders: comparing means serialising the whole build, which must not happen on every frame of a drag. 300 ms after the last change it compares the canvas with `lastSyncedFingerprint`; 2 s after the last edit it saves.
- A canvas equal to `lastSyncedFingerprint` is never saved. Without this, two open tabs would save in turns forever, because each reloads when the other's save bumps the revision.
- A save that got no answer, or a 5xx, is tried again after 2 s, 5 s and 15 s. A save the server refused (4xx) shows the server's reason and is not repeated until the canvas changes. Leaving the builder saves what is pending.
- A new connection saves at once: `onConnect` calls `reassignAllIPs` via `setTimeout(0)`. `addHardware`, `addVM` and `duplicateHardware` leave it to the autosave.

**A save conflict (409):**
- If the server already holds the save this session sent without getting an answer (`unconfirmedSave`: the next revision, the same graph), its revision is adopted and the save is repeated with the edits made since.
- Otherwise the server's build is loaded and the canvas as it was becomes one undo step. `BuildConflictError` tells the caller, and the toast says Undo brings it back.

**Changes from elsewhere:** `useSyncState` polls `GET /builds/:id/sync-state` every 4 s. `hooks/use-proposals.ts` calls `syncWithServer` on every poll result and whenever the save state changes, so a reload that had to wait for unsaved edits is not forgotten. Three failed polls in a row set `serverReachable` to false; a 404 closes the build.

**Camera:** `requestCanvasFocus(ids)` sets `canvasFocus {ids, nonce}`, and one effect in `visual-builder.tsx` fits the view to those nodes (to everything for `null`), clear of the floating panels (`paddingClearOfPanels`). An applied proposal, Polish, the Fit view button of the canvas controls and "Show" after a reload from another session use it. `minZoom` is 0.15, or a wide build could not be shown whole. To show something in a build that is not open yet, set `pendingFocus {buildId, ids | types, select?}` before navigating there: the fit-on-open effect calls `takePendingFocus` once that build is `ready` and its cards are measured, instead of fitting the whole canvas. It keeps the ids that still exist (or finds the devices of the types), and with `select` selects the first. `openBuild` leaves `pendingFocus` alone, so the switch to another build does not lose it; only `clearCurrentBuild` drops it. What's new uses it.

**Reviewing a proposal:**
- There is one React Flow. While `proposalPreview` is set it draws `proposalPreview.nodes/edges` (built by `lib/proposal-preview.ts`) instead of the live arrays, read-only, with the class `is-reviewing`. The live `nodes` and `edges` are never replaced, so a preview cannot be saved. Undo, redo and Polish do nothing during a review.
- React Flow still has to store the sizes it measures for the cards it draws: `applyPreviewNodeChanges` keeps those changes and nothing else. Preview nodes start with the `measured` of the live node with the same id.
- Each changed element carries `--reveal-index`, and `index.css` stages the reveal from it: what goes fades, what changed pulses, what is new scales in, new cables draw themselves. No timers are involved; reduced motion shows the end state.
- The camera moves to the changes only when they are not on screen already (`proposalPreview.focus`).
- `applyProposal` saves pending edits first, applies on the server, reloads, pushes one undo step that also restores the name, kind and plan, and sets `appliedGlow` so the canvas lights up what was applied.
- A proposal the chat made in this session opens by itself, and so does one an import just made (`reviewImported`). One from an MCP client shows `proposal-banner.tsx`, which leaves a chip when it is put aside. `proposal-review-bar.tsx` steps through the changes; the list of changes (`proposal-review-panel.tsx`) is a second tab of the side panel, next to the chat, which stays mounted.

**Canvas header:** what is used while editing, and nothing else: the project menu, Addresses, Traffic, Table, Polish and View (`canvas-header-actions.tsx` holds Addresses, Traffic and Table, which simple mode leaves out, and the chip "Some settings are hidden · Show all"). The project menu (`project-menu.tsx`) is the project's name with its save state and the number of validation errors or warnings, which opens the readiness report; its menu holds rename, History, Backups, Import devices…, the readiness report, the game plan (when the build has something for it), Publish to gallery…, Save now, export of the diagram and the guided tour. Simple mode leaves out Backups and Import devices…. The exported diagram leaves out what floats over the canvas: the library, panels, controls and the pills above cards (`.react-flow__node-toolbar`); anything else of that kind carries `data-hide-export="true"`. The assistant opens from a button at the bottom right of the canvas (`assistant-launcher.tsx`, hidden while the panel is open or a proposal is reviewed) or with Ctrl+J. Labels give way to icons when the canvas is narrower than 900 px (a container query in `index.css`); the header has to fit next to the resource dashboard with the assistant panel open on a Full HD screen. What floats over the canvas follows the canvas's width and the header's measured height, never the window's, because the rack view can leave the canvas 360 px wide: the header wraps before it reaches the resource dashboard, the library starts below the header and ends above the zoom buttons, at 767 px of canvas the library hides while the properties are open, and at 560 px the shortcut bar hides. The library is drawn where `libraryPlace` (`lib/library-place.ts`) puts it: wherever it is dragged or unfolded, at least 12rem of it stays in view below the header, also when the canvas gets smaller later; folded, only its header has to stay in view. Where it was put is not stored.

**Polish:** `polishLayout(style)` asks the layout engine (see below) and `applyLayout(positions)` writes the final positions in one update: one undo step, none when nothing moves, the existing node objects kept so `measured` survives, `hardwareNodes[].x/y` in step. The glide is only drawn (`layoutMotion` and the class `is-arranging`), so a save can never see a half-way position. `lib/polish.ts` adds the toasts and remembers the style used last (`hlb-polish-style`); the command palette calls it too.

**Kind, plan and settings:**
- `buildKind`, `gamingPlan` and `buildSettings` are loaded by `loadBuild` and are part of the autosave fingerprint. Each object is kept exactly as loaded and replaced only by a user edit (`setBuildKind`, `setGamingPlan`), because Postgres `jsonb` reorders keys and a rebuilt object would look like an unsaved change.
- `getBuildData` sends `kind` and `gaming_plan` only when they are set, and spreads the whole loaded settings object, so keys the store does not know (for example `settings.planner`) survive a save.

**Around the builder store:**
- The assistant has its own store (`features/assistant/store/assistant-store.ts`, not persisted). The transcript on screen is the server's: the thread is read again whenever a turn ends other than cleanly and when the panel opens, and a turn that is still running after a page reload is followed (`running`, status `following`). A message sent while a turn is being stopped waits (`queued`) instead of being refused.
- The list of builds is one query (`api/use-builds.ts`, key `['builds']`) shared by the Projects page, the project switcher, Settings and the profile, so a rename or delete in one place is right in the others. The Config Generator fetches its own list each time it opens.
- `buildSettings.setupDone` holds the steps ticked off in the Setup Guide. `setSetupDone` replaces the settings object, which is in the autosave fingerprint, so a tick is saved like an edit (see [App Pages](#app-pages) and pitfall 34).
- `components/layout/project-card.tsx` is the open project in the sidebar: a miniature of the canvas, name, kind, device count, save state (a failed save can be retried there) and a badge for a waiting proposal. It reads the store through selectors only; a sidebar subscribed to the whole store renders on every frame of a drag. Away from the canvas it asks for a waiting proposal every 20 s; on the canvas it reads what the builder polls anyway.

### Canvas Performance

The canvas is the one screen that can keep a processor busy for as long as its tab is open, so three rules hold on it. `features/builder/canvas-idle.test.ts` checks what can be checked in source.

- **An idle canvas draws nothing.** No cable, zone outline or status light runs an animation that never ends (pitfall 41). A cable is a dark line with still, coloured dashes; a selected cable, and the cables of a selected device, are thicker and lie on a wide faint line of the same colour. That line is a path, not a blur filter.
- **A drag renders what moves.** `Flow` takes what it needs from the store through one `useShallow` selector and hands React Flow, for a node that did not change, the object it handed it before (`drawnNode`), so `HardwareNode` (`memo` on `id`, `data`, `selected`) renders for the dragged card only. A cable reads all devices only when smart routing is on; its speed badge is mounted when there is something to show, its buttons and settings while it is hovered, selected or open. What hangs below `Flow` and does not depend on where the cards are is `memo`: the library, the dialogs, the panels (pitfall 42).
- **A pan moves a picture.** `CanvasGrid` (`components/canvas-grid.tsx`) stands in for React Flow's `<Background>`: a tiled CSS background on a layer of its own, moved by the remainder of one grid step and painted again only when the zoom changes; zoomed out its dots fade instead of crowding. `useCanvasMoving` (`hooks/use-canvas-moving.ts`) marks the canvas while the view moves and for 250 ms after (`data-canvas-moving`), and the mark gives `.react-flow__viewport` `will-change: transform`. Not for longer: a layer keeps the sharpness it was drawn with. The panels that float over the canvas are solid; none has a `backdrop-filter`.

The shared build page and the demo on the landing page use the same cable, grid and mark.

What this bought, measured on a production build in a headless Chromium without GPU rasterisation, on a build of 43 devices with a NAT zone. The percentages are the CPU time of all of Chromium's processes, 100% being one core; a gesture is sent as fast as the page takes it, so its duration says how well the page keeps up.

| | Before | After |
|---|---|---|
| Idle canvas | 222%, 6 frames a second | 7% |
| Idle, hosts over their limit | 166%, 4 frames a second | 7% |
| Dragging a card, 120 pointer moves | 22.5 s | 4.2 s |
| Panning, 120 pointer moves | 30.4 s | 3.1 s |
| Zooming, 60 steps of the wheel | 87.5 s | 4.1 s |

A canvas of five devices was at 257% idle and is at 6%. The other pages were never the problem: 4 to 7% each. On the landing page the ASCII rack costs about half a core in that browser while it is on screen and turning; it stops when scrolled away, in a hidden tab, and on Pause. A browser that rasterises on the GPU pays less for all of this, before and after.

#### A thousand devices

The same rules hold for a canvas of 1000 devices, with three more:

- **Cards far away are drawn far.** Below zoom 0.45 (`FAR_ZOOM`), and for a card more than 300 screen pixels off the screen, `HardwareNode` draws only its frame and name (`.hardware-node-far`), at the size React Flow measured, with all its handles. The handles stay where they were, so the cables keep their ends and nothing is measured again. A build of more than 150 cards (`FAR_START_CARDS`) starts every unmeasured card far at `estimateNodeSize`, so opening it never builds the full cards it shows at a zoom where they cannot be read. A zoomed-out 1000-device canvas went from 92,000 elements to 18,000.
- **Handles are measured in one store update per frame.** `useBatchedNodeInternals` (`lib/node-internals.ts`) replaces React Flow's `useUpdateNodeInternals`, which makes one store update per card; each update runs the selectors of every card and cable, so opening 1000 cards cost a million selector runs (pitfall 46).
- **No card scans all cables.** How many cables end at a card is read from `connectionCount`, worked out once per `edges` array.
- **The store does not load React Flow.** The sidebar reads the builder store on every page, so the store takes `applyNodeChanges`, `applyEdgeChanges` and `addEdge` from `lib/flow-changes.ts`, a copy of React Flow's; `@xyflow/react` cannot be tree-shaken and brought itself and d3 (about 170 KB) into the entry script. `flow-changes.test.ts` runs the copy against the installed library.

`pictureOf` draws a thumbnail without the layout metrics (`metricsOf` has them): the overlap and crossing counts were most of its cost. `measureLayout` finds candidate pairs through a grid of cells (`CellGrid`) and checks each exactly, so its counts are those of comparing everything with everything.

Measured on a production build in a headless Chromium without GPU rasterisation, a build of 1000 devices (22 switches, 450 guests); Lighthouse 12 performance score.

||Before|After|
|---|---|---|
|Save over HTTP (PUT topology)|about 1.5 s|0.33 s|
|Canvas open until the main thread is quiet|34 s|6.3 s|
|Canvas, desktop: score / total blocking time|35 / 18.8 s|48 / 2.6 s|
|Canvas, mobile: score / total blocking time|25 / 53.8 s|33 / 11.9 s|
|Projects page, desktop: score / layout shift|74 / 0.19|98 / 0.002|
|Projects page, mobile|49|80|
|Polish of 1000 devices|200 ms|55 ms|
|Miniature of 1000 devices (`pictureOf`)|179 ms|9 ms|
|Entry script on the wire|866 KB|218 KB|

What is left on the canvas is React Flow measuring a thousand cards and their handles, and React committing them in one task (zustand updates always render synchronously). A browser that rasterises on the GPU pays far less for the painting.

#### Dialogs and what cards and cables show

- **A dialog loads when it opens.** Every dialog over the canvas (readiness report, address plan, traffic, backups, import, table view, history, game plan, publish, the tour) is `React.lazy` and mounted only while its store says open; `useCloseDialogsOnLeave` closes the panel stores when the builder unmounts. A panel must not close itself in an unmount effect: StrictMode mounts it twice and it would close as it opens.
- **Worked out per graph, handed through data.** The Internet line and bond badges of the cables (`lib/cable-badges.ts`), what each rack card shows (`rackCanvas` in `lib/rack/view.ts`), `simpleMode` and the site outlines (`sitesToOutline`, cached per cables array and a signature of id, type, name and site name) are computed once in `Flow` and reach each card and cable in its data. A card or cable never reads the builder store for them (pitfall 42). The shared and gallery canvases use the same functions (`lib/shared-flow.ts`).
- **No dialog restyles the whole page** (pitfall 57). Zone labels keep a readable size at any zoom through `--zone-zoom`, written to the zone layer only when the zoom changes.

Measured on 1000 devices in a headless Chromium without GPU rasterisation, against 1.5 (5 rotated rounds with an A/A control) and with devtools traces:

||1.6.0|After|
|---|---|---|
|Dragging a far card, 120 moves, against 1.5|+8% (script +28%)|−39%|
|Idle CPU over 10 s, against 1.5|+20%|−34%|
|Style work opening the table view / readiness report / project menu|399–457 / 1189–1242 / 443–447 ms|130–154 / 232–236 / 57–95 ms|
|Address plan open (1862 rows)|2207 ms|681 ms|
|Builder chunk, gzip|188.7 KB|139.9 KB|
|Entry script, gzip|224.6 KB|218.2 KB|
|JS fetched to open the builder|559.7 KB|504.6 KB|

### Layout Engine (Polish)

`features/builder/lib/layout/` arranges the canvas. It is a pure module: no React, no store, no dependency. A graph library was left out on purpose. The canvas draws every cable itself, as a step line from a port at the bottom of one card to the handle on top of another, so what a library promises about its own routes would not hold here; and a rack whose insides must not move cannot be expressed in one.

| File | Step |
|---|---|
| `from-flow.ts` | Canvas to `LayoutGraph`: measured sizes (`estimateNodeSize` for a card that was not measured yet; the result then says `usedEstimates`), port anchors, rack membership, the medium of each cable |
| `units.ts` | A unit is what moves as one: a card, or a rack with everything in it. Cables inside a rack are left out |
| `structure.ts` | Units to a forest. A cable is directed by its handles (the end on `ethN` is above, the end on `target-0` below), every unit gets one parent, children are ordered by the parent's port. What only feeds others (a UPS, a second modem) is a feeder beside what it feeds, or a crown above a root. A cable that would close a loop stays out of the tree |
| `place.ts` | Places bottom-up: each subtree is packed against the cards and the real cable segments of what stands already |
| `route.ts`, `geometry.ts` | The corner points of a cable exactly as the canvas draws it; segments, rectangles, crossings |
| `metrics.ts` | `measureLayout`: overlaps, crossings, cards under a cable, wrapped cables, bounds and cable length, all from those routes |
| `index.ts` | `computeLayout(graph, {style})`, `LAYOUT_STYLES`, `pictureOf` for the thumbnails in the Polish menu and the sidebar |

**What the tests hold it to** (`layout.test.ts`), on fixtures, on the output of the three planners and on random networks of 5 to 120 devices:
- no two cards or racks overlap;
- no two cables of the tree cross (`treeCrossings`) and none runs over a card (`treeCableHits`);
- a second run moves nothing, and the order of the input does not matter;
- adding one device does not reshuffle the rest;
- 300 devices are placed within the time budget of the test.

**Racks.** A rack is one unit at the size of `rackBox`; its devices never move inside it. A cable with a mounted end is routed by `lib/rack/cables.ts`, the function the canvas uses: inside the rack it never crosses a panel, and it leaves on the side that faces its other end. A group of devices fed from a rack stands on the side its cables leave, just under their exit. The random networks include racks with one or two faces and half-width and rear devices.

**Not promised.** A secondary link (a UPS feeding several rows, a second uplink, a tunnel, the cable that closes a loop) may cross others: these are counted apart as `otherCrossings` and `otherCableHits`, and a feeder goes on the side where they are fewer. Cables inside one rack may cross each other; they count as `otherCrossings`. A cable between two ports, or between two top handles, is routed by React Flow and counted in `wrappedCables`. All of it holds for the step line style; with bezier or straight lines the result is still free of overlaps.

**The cable rule.** A step cable runs sideways 30 px under its port, or 20 px above its target when there is less room (`stepBusY` in `route.ts`). `custom-edge.tsx` and `proposal-edge.tsx` hand that value to React Flow as `centerY` through `lib/cable-path.ts`, and the engine routes with the same function. `route.test.ts` compares the engine's points with the installed `getSmoothStepPath`, so a React Flow upgrade that changes routing fails a test instead of quietly breaking the layout (pitfall 22). The rule draws every canvas, also one the engine never arranged. Where devices are stacked in a column and fed from the side, which is what Polish and the LAN party planner produced before the engine, the drop to a lower device now passes every card above it instead of about half of them, while cables cross each other less. Measured on 80 such canvases: 72 of 458 cables run over more cards than before and none over fewer; cable crossings fell from 522 to 306. One Polish removes both.

**Styles.** `hierarchy` and `compact` are the same tree with other numbers (`SPACING` in `place.ts`). Compact has narrower gaps, staggers a run of leaves into two rows from 7 instead of 12, and does not line up the children of hubs of similar height.

**Folding.** A row wider than the fold width folds: every second branch moves to a lower tier, under the gap between its neighbours. `chooseFoldWidth` tries `FOLD_WIDTHS` from no folding upwards and takes the first drawing that is narrow enough or not too flat (`ROOM`). A dozen devices stay a plain tree; a 64-seat party does not become a ribbon ten screens wide.

**Around the tree.** Separate networks stand side by side and wrap towards the shape of a screen; devices without a cable go on a grid below, racks without one to the right. Everything is on the 20 px grid. The three planners arrange their output with the same engine and estimated sizes (`lib/planner/arrange.ts`), so a fresh plan opens tidy.

Numbers say a layout has no crossings, not that it looks right. To see every fixture drawn in both styles, and to give the engine a longer random run after a change:

```bash
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  -e LAYOUT_PREVIEW=/repo/layout-preview.html -e LAYOUT_SEEDS=2000 \
  node:22-alpine npx vitest run src/features/builder/lib/layout
```

`LAYOUT_PREVIEW` names the HTML file to write (delete it afterwards, it is not part of the repository); `LAYOUT_SEEDS` is the number of random networks, 60 by default.

### Landing Page

`features/landing/` is what a guest sees at `/` on the public site. It replaced the login card.

- **Who gets it** (`lib/site.ts`). The landing page is for the public site only: `isPublicSite()` is true on `hlbldr.com` and nowhere else. Somebody who runs their own copy has no use for a page that explains the product and how to host it, so a guest there gets `features/auth/pages/welcome-page.tsx`: the way in, what this instance has switched on (version, sign-in, MCP, assistant, read from `/auth/config`) and the rack. It is `noindex`, and the tab title is plain "HLBuilder". An instance without login never shows either: its owner is signed in at once and lands on the projects page, which asks "What do you want to plan?" while there is no project (`features/builder/components/first-project.tsx`: three ways into the guided planner, an empty canvas, an import). To work on the landing page on another host, open any page with `?landing=on` (`?landing=off` ends it); the script in `index.html` stores that, and it makes the same host decision as `site.ts` before the app starts.
- **Design.** Built from the app's own tokens and faces, so it reads as the same product. The header of `landing.css` states the rules: no accent colour, no gradients, no glow; every heading in a left rail, the thing itself beside it. Colour belongs to the plan: the device cards in the demo, and two status colours in the tables. The monospace face is for addresses, figures and code. The one picture in `public/landing/` is shown in greyscale and blended into the ground. The scanner of [avoid-ai-design](https://github.com/funboy322/avoid-ai-design) (`scripts/detect.mjs`) reported nothing on this folder when it was written; run it again after a redesign.
- **ASCII rack** (`lib/ascii-rack.ts`, `components/ascii-rack.tsx`). The picture in the opening is a server rack in 3D drawn with ASCII characters, turning slowly; its lights blink and the fans on its back spin. It is our own renderer, about 300 lines and no dependency: one ray per character cell against a handful of boxes, the angle to the light picks a character from a ramp, and each face of a device adds its detail (`front`, `back`, `flank`). The result is three strings on one grid (shading, green lights, amber lights). `renderRack(angle, time, cols, rows)` is pure, so React renders one still frame (that is what the prerendered page and a browser without JavaScript show) and a loop at 30 frames a second rewrites the text while the rack is on screen. A frame takes about 1.5 ms. It can be paused and dragged round. When the system asks for reduced motion (on Windows: "Animation effects" off, which many people set for speed) the rack stands still with its lights blinking slowly, and the same button starts it. The cell shape in `landing.css` (`.lp-rack`: 0.6 em wide, line height 1.1) and `CELL_ASPECT` in the renderer belong together. Detail on a face must stay coarse: a rack unit is about three characters high.
- **Motion** (`components/use-live.ts`, the last block of `landing.css`). Besides the rack, three things move, each once, when its block is first seen, and each shows something being worked out: the addresses in the table are handed out from the router outward, the load bars fill to their value, Compose reports its containers. There are no fade-up reveals. `useLive` arms a block only when motion is welcome, so with reduced motion, without JavaScript and in the prerendered copy these blocks show their final state.
- **Demo** (`components/landing-demo.tsx`, `lib/demo-plan.ts`). The guided planners (`buildHomelabPlan`, `buildLanPartyPlan`), `mapBuildToFlow`, the builder's `HardwareNode` and `CustomEdge`, and `computeLayout` run in the browser; nothing is saved. A plan is arranged once more after its cards have been measured, since the planner works from estimated sizes. Addresses come from `lib/demo-addresses.ts`, a copy of the role zones, because no server calculates anything for a guest. A rack is not offered: the demo's canvas has no rack card. The demo is loaded when it scrolls near (it brings React Flow). "Keep this plan" stores the planner's path in `sessionStorage` (`AFTER_LOGIN_KEY`), and `AppContent` opens it after sign-in.
- **Prerender.** `npm run build` ends with `vite build --ssr src/prerender.tsx` and `scripts/prerender.mjs`. The script writes the page into `dist/index.html` as `#prerender` next to the empty `#root`, adds the canonical link and the FAQ structured data, and keeps the untouched shell as `dist/app.html`. A crawler that runs no JavaScript (most AI crawlers) reads the whole page. In the browser `#root` stays hidden until `LandingPage` has drawn itself; `releasePrerender` then removes the copy and carries the scroll position over. A script in `index.html` hides the copy at once on any host but the public site, and for a browser that holds a token or has seen an instance without login (`LOCAL_INSTANCE_KEY`), so signed-in users and self-hosters never see the landing page flash by.
- **nginx** (`frontend/nginx.conf`). `/` serves `index.html`, the known routes of the app serve `app.html`, and anything else is a real 404 (`public/404.html`). Responses are gzipped (the entry script goes from 685 KB to 218 KB, a 1000-device build from the API from 1 MB to 127 KB) and `/assets/`, whose names carry a hash, is cached for a year.
- `useAuth` reads one module-level auth state shared by every caller: `/auth/me` is asked once per page load, and a change (theme settings, preferences) is seen everywhere. It starts with `loading` false when the auth config is known, login is on and there is no token: a guest gets the landing page without a loading screen in between.

### App Pages

Every screen outside the canvas is built to one contract, `frontend/DESIGN.md`. Read it before adding or changing a page. In short: a page is a document on the page ground; theme tokens only; no washes, glow or shadow under anything that does not float; the monospace face for addresses, ports, figures and commands; colour for state only.

| Piece | Where | What it is |
|---|---|---|
| `Page`, `PageHeader`, `PageRow` | `components/layout/page.tsx` | The frame of every page. It starts at the same left edge everywhere and is not centred; `PageRow` is a section whose heading stays in a rail at the left (the homelab guide; the landing page is built the same way). |
| `.app-table`, `.app-filter`, `.app-code`, `.app-link`, `.app-card`, `.app-empty-state` | `index.css`, `@layer components` | Rows that are scanned, a filter that is switched on and off (`aria-pressed`), a command as typed, a link in running text, a bordered object, a box that says what is missing. |
| `CellInput`, `CellSelect` | `features/table-view/components/cell-input.tsx` | A cell of an editable table (the table view, the address plan): it reads as text, with a hairline on hover and a ring on focus. |
| `--status-ok`, `--status-warn` | `index.css` | State colours. A theme sets the 31 tokens of `theme-registry.ts`; these two follow only `.dark`, so "saved" is the same green in every theme. Utilities: `text-status-ok`, `bg-status-warn`. |
| `TickBox` | `components/ui/tick-box.tsx` | The checkbox, drawn from the theme; a real `input` underneath. |
| `UserAvatar` | `components/ui/user-avatar.tsx`, `lib/avatar.ts` | A picture or initials. The backend gives accounts made without Google the address of a generated cartoon (DiceBear); it is not fetched. |
| `@media print` | end of `index.css` | Dark ink on white whatever the theme, the page at its full length (on screen the app scrolls inside `<main>`), and `print:hidden` on what is only for a screen. |

**Sidebar** (`components/layout/sidebar.tsx`). The work is at the top: Projects, the open project as a card with its pages (Canvas, Config Generator, Setup Guide), then Inventory (what the user owns, whichever project is open), then what is looked up (Hardware Catalog, Service Library, Gallery, Homelab Guide). The app itself is at the foot: the command menu, Settings, Admin for an admin, the usage survey until it is answered, Support. Under that the account, whose menu holds what is rarely needed: profile, What's new, docs, GitHub, Discord, privacy, terms. The guided planner is not a place in the sidebar: it is reached from the Projects page, the project switcher and the command menu. The mobile menu is a sheet with the same places, What's new among them.

**Setup Guide** (`features/setup-guide/`, route `/checklist`). The guide is worked out from the open build by a pure function, `buildSetupPlan` in `lib/setup-plan.ts`, so it always says what the canvas says:
- sections in the order the work is done: mount the rack, run the cables (a schedule: from, port, to, link), set up the network (the router's LAN address and DHCP range, then the address of every device), one section per host (BIOS, system, static address and gateway, SSH, Docker, and a table of what runs on it), start the services, and the steps of a gaming build (`gaming/lib/setup-steps.ts`);
- every step and every table row has an id made from node and guest ids. A cable is named by its two ends in a fixed order (`cable:<a>~<b>`), never by its edge id (pitfall 10) or its place in a list;
- an access point's uplink is drawn as a wireless link and still takes a port of the switch, so it is listed as a cable; a client joined to an access point (`isWifiAssociation`) is a step, not a cable;
- a container answers on its host's address (the host's compose file publishes its ports there) unless it is macvlan (`details.container_network: "macvlan"`), a VM on its own address. The DNS and reverse-proxy steps use that rule (`reachableAt`), like `setup-steps.ts`;
- what is ticked is `buildSettings.setupDone`. The page starts `startAutosave` itself, so a tick is saved with the build through the one save path, and shows in the project card's save state. Ticks for steps the plan no longer has are not counted and are dropped at the next tick;
- the page prints as a runbook: the rail, the buttons and the sidebar are left out.

**Service Library** (`features/catalog/pages/service-catalog-page.tsx`). A table, not a grid of cards: one line per service with the least it needs (RAM, cores, disk), sortable by column, with the categories as a rail of filters and their counts. A row opens to the rest: recommended figures, how it runs, players and ports of a game server, tags, links. `lib/service-catalog.ts` holds the filtering, sorting and formatting. A visitor without an account sees the library without favorites and without "Add a service"; the favorites query is not sent for them.

**Projects page**. Each card shows the build in miniature (`LayoutThumbnail` over `pictureOf`, the same drawing as in the sidebar), from the nodes and edges of the list. Card sizes are estimated there, since the list carries no guests.

**Config Generator** (`features/builder/pages/config-generator-page.tsx`). The files of the bundle stand in a rail at the left, grouped by purpose (Deploy, Network, Web, Monitoring, Backups), with the chosen file, its path in the bundle, Copy and Download beside it; below the `lg` breakpoint the rail is a select. Only the chosen file is generated in the browser.

**Homelab Guide** (`features/guides/pages/homelab-guide-page.tsx`, public, `/how-to-build-a-homelab`). One article in `PageRow` sections. The part about Google sign-in is for whoever runs the instance: it is folded away in a `<details>` and opens when a link points at `#google-sso` or `#sso-env`.

### What's New

`features/whats-new/` tells an account what changed since it was last here, once per release.

- **The notes** are data in the frontend: `RELEASES` in `lib/releases.ts`, newest first, one entry per feature with its text and where "Show me" goes (`{kind: 'route', to}`, or `{kind: 'canvas', types}` on the open project). A release that should be announced needs an entry at the top of `RELEASES`, and the version moves in `frontend/package.json` and `backend/internal/version/version.go` together (a test keeps the two equal). Without an entry, nobody is shown anything for that version.
- **Who sees what.** `users.whats_new_seen` is the last release an account was shown. A new account starts at the running release (`User.BeforeCreate`), so someone who just arrived gets no list of changes. `releasesToShow(seen, APP_VERSION)` gives the releases after `seen`, up to the running one; an account that never saw any (`""`, the accounts from before 1.4) gets the running release only.
- **What changed in the user's builds** comes from the server as `UserNotice` rows (`GET /api/whats-new`), written by a startup step that changed a build: today `ConvertLegacyPowerCables`. The dialog lists them under "In your projects", each build with a Show button that opens it and fits the view to the devices concerned (`pendingFocus`). A notice keeps the build's name, so it still reads after the build is deleted; the API then sends `build_id: null`.
- **When it opens.** `WhatsNew` (mounted in `AppContent` for a signed-in user only, so not on a shared build or for a guest) opens by itself once per page load when the account's `seen` differs from `APP_VERSION` or a notice is unseen, and there is something to show. "What's new" in the account menu opens it by hand: the running release and every notice, seen ones included. Whichever way it closes (Done, Escape, a Show button), `POST /api/whats-new/seen` records `APP_VERSION` and marks every notice seen, once. The server never moves `seen` back, so a tab still running an older release cannot undo it.
- **The dialog** follows `frontend/DESIGN.md`: a rail of entries at the left (a row of filters on a phone), the selected entry at the right, Previous / Next to step through, one primary Done. No motion.

### Feature Structure

Each feature under `src/features/` follows this general pattern (not all subdirs are present in every feature):
```
feature/
├── api/       # requests through lib/api.ts and their react-query hooks (typed with backend DTOs)
├── components/
├── hooks/
├── lib/       # feature-specific pure logic
├── pages/
├── store/     # Zustand store (builder and assistant)
└── testing/   # fixtures shared by a feature's tests (inventory, integrations)
```

### Frontend Features

| Feature | Description |
|---|---|
| `builder/` | Visual network builder - the main feature (ReactFlow canvas, node management, IP display, Polish, proposal review on the canvas) |
| `admin/` | Admin dashboard, user management, service/hardware admin, blueprint moderation, catalog components |
| `auth/` | `useAuth` (one auth state for the whole app), welcome and sign-in screen of an own instance, profile page |
| `catalog/` | Public hardware catalog (cards) and service library (a sortable table), adding a service of one's own |
| `donate/` | Donation page |
| `landing/` | Landing page of the public site: ASCII rack, live demo, the plan's tables and files, FAQ, sign-in |
| `setup-guide/` | The setup guide of the open build: cable schedule, address plan, steps per host; ticked off, saved with the build, printable |
| `guides/` | The homelab guide, a public article; diagrams for the static docs under `/docs/visuals/` |
| `legal/` | Privacy policy and terms of service |
| `survey/` | Beta user survey |
| `settings/` | Settings page: appearance, AI assistant (provider, key, key-protection panel), MCP access tokens |
| `assistant/` | Chat panel in the builder: SSE reader, store, message list, activity timeline, proposal cards with Apply and Reject, status pill on the canvas |
| `gaming/` | Game plan dialog and report, game server settings, LAN table / console / circuit fields, setup steps for gaming builds |
| `inventory/` | What the user owns: the panel beside the canvas, the inventory page (a table grouped by where things are kept), the item form, the "Physical machine" block of a device |
| `integrations/` | Proxmox: connecting, matching hosts to the inventory, comparing a project with what runs, importing the differences as a proposal |
| `whats-new/` | The What's new dialog: release notes as data, what an upgrade changed in the user's builds, "Show me" into the user's own project |
| `address-plan/` | The Address plan panel: every device and guest with its network, mode and address; networks with subnet, gateway, DHCP and use; role ranges, host blocks, DHCP range and reservations per network; IPv6 |
| `backups/` | Backup plan panel (project menu, command palette `backup-plan`): holders of data, jobs, issues; the Holds data tick box |
| `imports/` | Import devices dialog (project menu, command palette `import-devices`): four tabs, paste or open a file, the proposal is reviewed on the canvas |
| `table-view/` | Table view (canvas header, command palette `table-view`): pure row builders, CSV, windowed rows, writes through the store |
| `gallery/` | Gallery and entry pages (public), publish dialog (project menu), admin moderation tab |

### Routing (App.tsx)

| Path | Component | Auth Required |
|---|---|---|
| `/` | `ProjectsPage` (logged in) / `LandingPage` (guest on the public site) / `WelcomePage` (guest on an own instance) | No |
| `/builder/:id` | `VisualBuilderPage` | Yes |
| `/generate` | `ConfigGeneratorPage` | Yes |
| `/planner` | `GuidedPlannerPage` (`?kind=lan_party` or `?kind=game_server` starts on that plan) | Yes |
| `/admin` | `AdminPage` | Yes |
| `/profile` | `ProfilePage` | Yes |
| `/settings` | `SettingsPage` | Yes |
| `/donate` | `DonatePage` | Yes |
| `/checklist` | `ChecklistPage` | Yes |
| `/inventory` | `InventoryPage` | Yes |
| `/hardware` | `HardwareCatalogPage` | No |
| `/services` | `ServiceCatalogPage` | No |
| `/how-to-build-a-homelab` | `HomelabGuidePage` | No |
| `/privacy`, `/terms` | `PrivacyPolicyPage`, `TermsOfServicePage` | No |
| `/shared/:token` | `SharedBuildPage` (no sidebar) | No |
| `/gallery`, `/gallery/:id` | `GalleryPage`, `GalleryEntryPage` | No |

---

## Data Model

Primary entities and their relationships:

```
User ──< Build ──< Node ──< VirtualMachine
                   Node ──< Edge (source/target are Node IDs)
Service ──< ServiceRequirement
UserSelection >── User
UserSelection >── Service
User ──< APIToken                  (optional restriction to one Build)
User ──< InventoryItem             (owned hardware; a Node points at one through details.inventory_item_id)
User ──< Integration               (Proxmox: encrypted token secret, trusted certificate, last snapshot, auto_sync, the last drift)
Build ──< BuildProposal
User ──1 AssistantSettings         (encrypted provider key)
User ──< UserNotice                (what an upgrade changed in one of the user's builds; users.whats_new_seen is the last release shown)
User ──< GalleryEntry >── Build    (a sanitised snapshot; pending, approved or rejected; deleted with its build)
User + Build ──1 AssistantThread ──< AssistantMessage
SystemSetting                      (key/value, instance-wide)
```

`Build.kind` is `homelab`, `lan_party` or `game_server`; `Build.gaming_plan` (jsonb) holds the plan of a gaming build. A game server is a `VirtualMachine` whose `details.game` names a profile from the registry in `internal/gaming`.

### Node Types and IP Zones

Each node type maps to a fixed IP offset block within a `/24` subnet:

| Type | Base Octet | Block Size | VM-capable |
|---|---|---|---|
| router | 1 | 1 | Packages only: an auto guest shares the router's address |
| switch | 10 | 1 | No |
| access_point | 20 | 1 | No |
| console | 30 | 1 | No |
| bmc | 40 | 1 | No (a host's management port, `<host>:bmc`) |
| device | 60 | 1 | No (a generic device; `details.category` picks its icon) |
| ups | 80 | 1 | No |
| pdu | 85 | 1 | No |
| nic | 90 | 1 | No (an extra NIC `<host>:nic-N` whose host number is taken in its network; otherwise it mirrors its host's number) |
| nas | 100 | 10 | Yes (.101–.109) |
| server | 150 | 10 | Yes (.151–.159) |
| pc | 160 | 10 | Yes (.161–.169) |
| minipc | 170 | 10 | Yes (.171–.179) |
| sbc | 180 | 10 | Yes (.181–.189) |
| gpu | 190 | 1 | No (non-network) |
| hba | 195 | 1 | No (non-network) |
| pcie | 198 | 1 | No (non-network) |
| lan_table | - | - | No (non-network; its seats take DHCP leases) |
| power_outlet | - | - | No (non-network; power only) |
| internet | - | - | No (non-network; one per build; every walk of the IP calculation stops there) |

Non-network types (`disk`, `gpu`, `hba`, `pcie`, `pdu`, `ups`, `power_outlet`, `lan_table`, `internet`) are never assigned IPs. `ups`, `pdu` and `power_outlet` have no network handles at all (see [Power, Ports and VLANs](#power-ports-and-vlans)).

The demo on the landing page repeats these zones in `frontend/src/features/landing/lib/demo-addresses.ts`. Change them together.

### GORM Tag Requirements

All primary keys use PostgreSQL-native UUID generation:

```go
ID uuid.UUID `gorm:"type:uuid;default:gen_random_uuid();primaryKey"`
```

The server and the test helpers enable the `pgcrypto` extension for it. Postgres is the only database: the models use `uuid` and `jsonb`, and the backend has no other driver (pitfall 2).

---

## IP Assignment Algorithm

`IPService.CalculateNetwork(buildID)` in `internal/services/ip_service.go`:

1. Load all nodes (with `Preload("VirtualMachines")`) and edges for the build.
2. Build an undirected adjacency list from edges.
3. Collect routers; auto-assign `192.168.1.1` to any router with an empty IP.
4. Reset all non-router node IPs and all VM IPs to `""`.
5. For each router, BFS outward through the graph:
   - Nodes not reachable from any router remain unassigned (orphans).
   - Each reachable node gets an IP from the router's `/24` subnet using `ROLE_ZONE` offsets.
   - **Shared offset map per `/24` prefix**: two routers in the same `/24` (e.g. both `192.168.1.x`) share a `usedOffsets` map so their connected nodes never get the same IP.
   - VM IPs are assigned *before* the host's full block is sealed: only the host's base octet is reserved first, VMs claim offsets `.base+1` through `.base+step-1`, then the remaining block slots are sealed.
6. Persist all nodes and VMs.

Nodes, guests and edges are read in a fixed order (`loadTopology`). `syncGraph` rewrites every row on a save, and without the order two saves of the same graph could hand the same addresses to different nodes.

DHCP demand: a `lan_table` sends its seats and an access point its `wifi_clients` as `dhcp_clients`. hlbIPAM sizes the pool of the subnet for them and returns it; the backend stores it as `details.dhcp_pool` on the gateway. See [Gaming Builds](#gaming-builds).

### Address Plan

The owner decides how each device gets its address, and how each network hands them out. Defaults are today's behaviour, so a build nobody touched keeps its addresses.

- **Address mode** (`details.address_mode` on a node or a guest): `auto` (absent: the role slot or host block), `static` (a node's `ip`, a guest's `details.static_ip`), `dhcp` (no fixed address, one lease more in the pool), `none` (no address, still passes traffic: an unmanaged switch, a bridged modem). A router has no mode; its address is its network's gateway. A `static_ip` without `address_mode: "static"` is not a request (pitfall 45).
- **Network plan** (`details.address_plan[key]` on the gateway; key `lan` for a router's LAN or a NAT LAN, the port handle for a port network): `ranges` per infrastructure type (offsets, `end: 0` open), `host_start`, `host_block`, `dhcp_start`/`dhcp_end`, `reservations` `{ip, label}`. Limits in `address_plan.go`, the same checks in `features/address-plan/lib/plan-rules.ts`.
- **Owner only.** The change-set engine refuses `address_mode`, `address_plan` and `dhcp_locked` in `details`. Its `static_ip` field still pins an address and sets static mode, as before.
- **The panel** (`features/address-plan/`, "Addresses" in the canvas header, "Open address plan" in the command palette) reads `GET /builds/:id/address-plan` per revision and writes through `updateHardware` / `updateVM`, so autosave saves it like any edit. Writing is off during a review.
- A catalog switch whose spec says `managed: false` is placed with mode `none`.

Change these together:

| Rule | Backend | hlbIPAM | Frontend |
|---|---|---|---|
| Address mode values and what static reads | `address_plan.go` (`normalizeAddressMode`, `storedAddressMode`), `virtual_network.go` (`requestedVMIP`) | `models.go` mode constants | `lib/address-mode.ts` |
| Network plan shape and limits | `address_plan.go` (`validateAddressSettings`) | `allocator.go` | `features/address-plan/lib/plan-rules.ts` |
| Which node types host guests | `topology_ports.go` (`guestHostNodeTypes`; `proxmoxHostNodeTypes` stays without router), `build_service.go` | router guests in `allocator.go` | `lib/hardware-config.ts` (`canHostVMs`) |
| Router guests are packages, not containers | `config_service.go`, `export_service.go`, `gaming_service.go` | - | `setup-guide/lib/setup-plan.ts` (a step in the network section, no host section) |

---

## Versions, Network Files and Traffic

- **Versions** (`build_versions`, `models.BuildVersion`): a snapshot is a `SyncGraphInput` with settings, kind and plan. `saveRevisionTx` takes an `editing` checkpoint before a save when the newest version of the build is older than 15 minutes, so owner saves, share-link saves and Apply all count; startup conversions and Rename do not. An empty build gets no automatic checkpoint. Apply takes a `before_apply` checkpoint inside its savepoint, a restore a `before_restore` one; a refused save rolls both back. Restoring keeps the project's name and replaces graph, kind, plan and settings.
- **Comparing** reuses the proposal review: `startVersionComparison` sets `proposalPreview` with `comparison`, so the live graph stays untouched (pitfall 23) and nothing can be saved during it. `use-proposals.ts` does not follow a comparison as a proposal.
- **Local domain** (`settings.local_domain`, default `home.arpa`) and **traffic rules** (`settings.traffic.rules`) are saved through the one save path and validated in `validateBuildSettings`. LLM operations never write settings; `get_build` shows both.
- **Traffic policy**: networks are separated unless a rule allows ports between them, every network reaches the Internet unless blocked, nothing comes in from the Internet unless allowed. A zone is a network of the address plan; a container answers in its host's zone on its published ports, a macvlan container in its own zone on its container ports. Service ports come from the game registry and the service registry (`internal/stacks`) only. With two or more sites every zone name is prefixed with its site's name. `ValidateNetwork` adds the traffic errors and warnings only when `settings.traffic` exists. The client repeats the cell rules in `features/traffic/lib/cells.ts` and the port grammar in `lib/ports.ts` (`ParsePortToken`): change them together.
- **Network files** need hlbIPAM: when the address plan cannot be calculated the bundle carries `network: []` and the export a manifest warning.

## Deployment, Hardware and Resilience

What 1.6 added around the plan. User guide of the generated files: `docs/DEPLOYMENT.md`.

**Deployment files**
- **Service registry** (`internal/stacks`): one `Service` per non-game catalog service, with the image at an exact tag, ports (`Fixed`, `Internal`, `Web`, `TLS`), volumes, environment templates, companions, a health check, metrics and whether it holds data (`Stateful`). `Lookup` matches the name and aliases without regard to case; `ByImage` finds the service of an image reference (registry host, `library/`, tag and digest stripped). `guestService(vm)` finds a guest's entry by its name, then by `details.catalog_service_name`.
- **One plan for every generator** (`PlanDeployments`): a host gets a compose file when it has a `container` guest that is not a game server and is not on a router. Host ports are given per host: the game servers' ports first, then `Fixed` ports and every port of a host-network service in guest order (a port already taken is `Dropped`, written as a comment and a warning), then the other ports, moved up to the first free one when taken (`Remapped`). Compose and `.env.example` (`renderHostCompose`), nginx and Traefik (`serviceEndpoints`), DNS records, traffic (`publishedPortsByGuest`), monitoring and backup paths all read that plan.
- **Labels** (`buildLabels`): one DNS label per node, guest and host interface, unique across the build in a fixed order; compose keys, DNS names, Ansible names, OpenTofu resource names and stack folders come from it.
- **Environment templates**: `{{secret:NAME}}` becomes `${<KEY>_<NAME>}` with an empty line in `.env.example`; `{{fqdn}}`, `{{url}}`, `{{host_ip}}`, `{{companion:NAME}}` and `{{find:SERVICE}}` are filled from the plan. One that resolves to nothing leaves the variable out, as a comment with the reason.
- **Time zone**: `settings.timezone` (checked with `time.LoadLocation`; `time/tzdata` is linked in, the image has no zoneinfo), `Etc/UTC` when unset.

**Hardware**
- **Internet node and lines**: `internet` has `ethN` handles only, no address and no power input. A cable to it needs a `modem`, `router`, `firewall`, `vps` or `server_v2` at the other end, `ethernet`, from the Internet's `ethN` to the device's `target-0`. The WAN devices (`wanLines`, `wanDevices`) are the devices cabled to it, else every modem, else every router; `primaryLine` (highest upload) is the line the gaming report reads. `uplink_down_mbps`, `uplink_up_mbps` and `uplink_kind` are LLM-writable details of that device.
- **Sites** (`sitesOf`, `computeSites`): drop the Internet node and every vpn and power edge; each connected part with a router, firewall, modem, vps or server_v2 is a site, named by its anchor's `site_name` or "Site N". A rack and what is in it stand in one place, so they are one part whether they are cabled or not: a copy to another machine in the same rack is never off site. Never stored. Two sites may use the same subnet (pitfall 55); a VPN between two sites with an equal subnet is the traffic warning `vpn_subnet_overlap`.
- **Host interfaces** (`server`, `server_v2`, `nas`, `pc`, `minipc`, `sbc`): `nic_count` (1–4) and `bmc` are LLM-writable; `host_ifaces` (mode, address, MAC, role, comment per handle) and `bonds` are owner only; `iface_addresses` is derived. Each cabled `nic-N` or `bmc` is sent to hlbIPAM as `<host>:<handle>` of type `nic` or `bmc`, joined only to its own cable, so a host never bridges two networks; a NIC takes its host's host number in its own network when that is free (`mirror_of`), else the `nic` zone. A bond carries its traffic on its first member.
- **PoE and UPS**: a switch, router or firewall with `poe_budget_w > 0` is a PSE; its `ethN` ports supply `port_config[ethN].poe` (`af`, `at` by default, `bt`, `off`; never on `target-0`). A `poe_powered` device has no power inputs and is fed through its first network cable to a PSE port; an access point's uplink, drawn wireless, counts as that cable. The PSE's load counts towards the UPS above it. `poe_load` and `power_load.runtime_min` (from `battery_wh`, else `capacity_va` × 0.144) are derived.
- **Storage pools**: `details.storage_pools` (owner only) on component hosts, `details.pool` on a guest. A disk component counts `inventory_quantity` times; a host with pools counts as storage their usable size, the disks in no pool and `details.storage`.
- **IPv6**: `settings.ipv6` `{enabled, prefix, subnets}`. hlbIPAM stays IPv4: the backend numbers the networks in the order of hlbIPAM's routers, gives each a /64 and mirrors the IPv4 host offset into the interface id. The planned address of a node is the derived `details.ipv6`; `ipv6_mode` and the override `ipv6_address` are owner only, and `iface_addresses` entries carry `ipv6` too. `AddressPlan` reports every network as its masked CIDR.

**Resilience**
- **Backups**: `settings.backups.jobs`; `BackupReportFor` (`GET /builds/:id/backups`) counts copies per holder of data; `ValidateNetwork` adds the backup errors and warnings only when `settings.backups` exists. A `pbs` job covers VMs and LXC containers only: those it names and those on a host it names.
- **Blast radius** (`features/builder/lib/resilience/blast-radius.ts`, pure): `blastRadius` walks power (outlets, UPS on battery, PDUs, PoE feeds), then the network from the gateways with and without the failed device, then the Internet; `singlePointsOfFailure` ranks every candidate in one pass through the dominator tree of the walk (pitfall 56). `useBlastRadius` and the readiness report feed it `dnsServersFrom(trafficReport)`.
- **Issue codes**: every validation issue carries a `code` (`address`, `address_conflict`, `power_*`, `poe_*`, `ups_short_runtime`, `vlan_mismatch`, `port_unused_cabled`, `pool_*`, `bond_*`, `backup_*`, the traffic codes). The readiness report (`lib/readiness.ts`) sorts issues into its sections by code; a message is never parsed.

**Around the plan**
- **Paste imports** (`importers`, `paste_import.go`): skip what matches a known address or MAC, leave addresses inside a DHCP pool to the plan (pitfall 38), at most `MaxTopologyOps` changes. An import proposal may set `port_config` (`ApplyOptions.OwnerOps`, true only for source `import`); an LLM operation may not.
- **OpenTofu** (`provisioning.go`): guests of type `vm` and `lxc` on Proxmox hosts (the `proxmox_hosts` rule of the Ansible inventory). A guest with `proxmox_vmid` gets an `import` block and `lifecycle { prevent_destroy = true, ignore_changes = all }`, so it is adopted and never replaced or changed.
- **Drift** (`RecordDrift`): after every reading, per build with a node whose `proxmox_node` names a host of the snapshot: matched guests that differ, missing VMs and LXC containers, running guests the plan lacks, paired hosts whose size differs. Stored in `integrations.drift`.
- **Gallery** (`gallery_service.go`): a submitted build becomes a sanitised snapshot (pitfall 52) and a thumbnail diagram (`gallery_entries.diagram`, filled at submit; the list never reads `snapshot`); an admin approves it; a fork remaps every id (`remapSyncInput`) and saves through `SaveAndCalculateTx`. A share preview checks its cache and ETag with an `id, revision` read and loads the build only to draw a new picture. An instance without login has no admin (`GetOrCreateLocalAdmin` sets no `IsAdmin`), so nothing is approved there.
- **Simple mode**: `preferences.interface_mode` (`simple` for accounts made from 1.6 on, set in `User.BeforeCreate`; absent means full). The builder store's `simpleMode` mirrors it for canvas components and is not saved; simple mode hides controls and power cables, never data.

### Rules that exist in more than one place

Change them together.

| Rule | Backend | Frontend |
|---|---|---|
| Pool capacity: capacity strings (`"2x 2TB"`), quantities, layouts, minimum disks, usable size, tolerance, waste | `services/storage.go` | `features/builder/lib/storage.ts` |
| PoE: what a PSE is, port classes, which port feeds a device (an access point's wireless uplink included), PoE draw counted towards the UPS | `wiring/poe.go` (`PoEFeeds`, `PoELoads`), `wiring/checks.go` | `lib/power-ports.ts` (no power input when `poe_powered`), `lib/resilience/blast-radius.ts` and `lib/readiness.ts` (the feeding PSE) |
| Link speeds of the path finder: cable `speed` text to Mbps, Wi-Fi standards at typical throughput, the line's upload or download, a VPN at the slower of two lines | - | `lib/path.ts`; the cable speeds are the keys of `SPEED_COLORS` (`lib/link-speeds.ts`), shared by the cable and the table view |
| The address of a container: on its host's address and published ports, unless macvlan (`container_network: "macvlan"`, an address, mode auto or static) | `deployment.go` (`isMacvlanGuest`), `network_names.go`, `service_ports.go`, `service_endpoints.go`, `traffic.go`, `monitoring.go`, `backup_files.go`, `ipv6.go` | `setup-guide/lib/setup-plan.ts` (`reachableAt`), `address-plan/components/devices-table.tsx`, `address-plan/lib/plan-writes.ts` |
| IPv6: the default mode from the IPv4 mode (none on a non-macvlan container), the /64 of an address | `ipv6.go` (`defaultIPv6Mode`, `net64`, `mirrorAddress`) | `lib/ipv6.ts` (`defaultIPv6Mode`, `net64Of`); the mirrored address comes from the server only |
| Sites | `sites.go` (`sitesOf`) | `lib/sites.ts` (`computeSites`) |
| WAN lines: which devices connect to the provider | `wan.go` (`wanLines`) | `lib/wan.ts` (`wanDevices`) |
| Host interfaces: which types, handles, NIC count | `host_interfaces.go` (`multiNICNodeTypes`), `topology_ports.go` (`ValidHandles`) | `lib/host-interfaces.ts` (`MULTI_NIC_TYPES`, `secondaryHandles`), `hardware-node.tsx`, `lib/layout/units.ts` |
| The Internet node's connections | `internet_node.go` (`internetLinkIssue`), `build_service.go`, `topology_ops_connections.go` | `lib/connection-rules.ts` |
| Which guests hold data: the registry's `Stateful` services and their aliases | `stacks/data.go`, `backups.go` | `features/backups/lib/holds-data.ts` (`STATEFUL_SERVICE_NAMES`); `holds-data.test.ts` reads `data.go` and fails when they differ |

## Helm Chart

`charts/homelab-builder/` installs the frontend, backend, hlbIPAM and PostgreSQL on Kubernetes.

- **Publishing**: the `publish-chart` job of `docker_publish.yml` pushes it to `oci://ghcr.io/<owner>/charts` after the images of a `master` push are built. Only a new `version` in `Chart.yaml` is released, so bump it with every chart change, and when a new app version should reach chart users. CI sets `appVersion` to the released commit, which picks the `sha-<commit>` images.
- **Testing**: `chart_test.yml` runs `ct lint` and `ct install` (on kind) on pull requests, once per values file in `charts/homelab-builder/ci/`.
- **Docs**: the chart README is generated; edit `values.yaml` or `README.md.gotmpl`, then `make helm-docs`.

Change these together with the chart:

| Change | In the chart |
|---|---|
| A new backend environment variable | `templates/backend-deployment.yaml` (or `homelab-builder.backendOptionalEnv`) and `values.yaml` |
| `listen 80` or `http://backend:8080` in `frontend/nginx.conf` | the `nginx-config` init container in `templates/frontend-deployment.yaml` rewrites both |

---

## Testing Infrastructure

### Philosophy

- **No mocking the database.** Tests run against a real PostgreSQL instance in Docker.
- **Transaction isolation.** Every test wraps its work in a `db.Begin()` transaction that is always rolled back in `t.Cleanup`. No teardown code needed; tests are fully independent.
- **Backend tests run in Docker.** `docker-compose.test.yml` starts a throwaway PostgreSQL and hlbIPAM and runs `go test ./...` from `backend/Dockerfile.test`. CI runs the same file.
- **Frontend tests need no backend.** API modules are vi.mock'd. Run them in a Node container to keep the host clean (see Running Tests).
- **No real model calls.** Provider adapters are tested against `httptest` servers; the chat agent against a fake `llm.Provider`.

### Backend Test Pattern

```go
// Every DB test follows this exact pattern:
func TestSomething(t *testing.T) {
    tx := testTx(t)              // begins a transaction; rolls back on cleanup
    svc := NewSomeService(tx)    // wire service to the transaction
    buildID := newBuildID(t, tx) // create user+build to satisfy FK constraints

    // ... test body ...
}
```

**CRITICAL**: `nodes.build_id` is a foreign key to `builds.id`. You cannot insert a node with a random `uuid.New()` build ID - it violates `fk_builds_nodes`. Always use `newBuildID(t, tx)` which creates a `User` + `Build` first.

### Helper Functions (`testhelpers_test.go`)

```go
testTx(t)                          // *gorm.DB transaction, auto-rolled back
connectTestDB()                    // connects to homelab_builder_test PG DB
migrateTestDB(db)                  // CREATE EXTENSION pgcrypto + AutoMigrate(database.Models()...)
```

### Helper Functions (`internal/testutil/pgtest.go`)

For packages outside `services` (`assistant`, `mcpserver`, `handlers`):

```go
testutil.Tx(t)                     // *gorm.DB transaction, auto-rolled back
testutil.User(t, db)               // creates a user to own test data
testutil.IPAMStub(t)               // fake hlbIPAM; use with t.Setenv("IPAM_URL", ...)
```

### Helper Functions (`ip_service_test.go`)

```go
newBuildID(t, tx) uuid.UUID        // creates User + Build; returns Build.ID
createNode(t, tx, buildID, type, name, ip) models.Node
connectNodes(t, tx, buildID, srcID, dstID)
fetchIP(t, tx, nodeID) string      // reloads node IP from DB
hasPrefix(s, prefix string) bool
```

### Test Files

| File | Package | Tests |
|---|---|---|
| `internal/services/testhelpers_test.go` | `services` | Infrastructure (TestMain, helpers) |
| `internal/services/build_service_test.go` | `services` | Build CRUD tests; the list carries nodes and edges |
| `internal/services/ip_service_test.go` | `services` | DB tests + pure unit tests |
| `internal/services/auth_service_test.go` | `services` | Auth service tests |
| `internal/services/hardware_service_test.go` | `services` | Hardware catalog tests |
| `internal/services/recommendation_service_test.go` | `services` | Recommendation generation tests |
| `internal/services/service_service_test.go` | `services` | Service catalog tests |
| `internal/handlers/health_test.go` | `handlers` | Health endpoint test |
| `internal/handlers/assistant_handler_test.go` | `handlers` | Settings API never returns the key; chat SSE stream; the selection sent with a message |
| `internal/services/topology_ops_test.go` | `services` | Change-set engine: refs, ports, loops, racks, VMs; a replay places new nodes on the canvas as it is then |
| `internal/services/proposal_service_test.go` | `services` | Dry run, supersede, apply with rebase, conflict, reject |
| `internal/services/api_token_service_test.go` | `services` | Token hashing, scopes, expiry, limits |
| `internal/services/assistant_settings_service_test.go` | `services` | Key encryption, owner binding, key wipe on destination change, audit |
|`internal/assistant/tools_test.go`, `agent_test.go`|`assistant`|Tool scopes and schemas; chat loop with a fake provider: event order, step texts, a stopped reply is kept, selection, `running`|
|`internal/assistant/agent_interactive_test.go`, `opstream_test.go`|`assistant`|Drafts before the call and none after the proposal; steering mid-turn and after a final reply; `ask_user` ends the turn and reads as answered later; token limit; reads of one step; the outline once per revision; rules in the system prompt; auto-apply offered only for safe proposals; a skill's guide; the operation scanner on any fragment size|
|`internal/services/proposal_partial_test.go`|`services`|Draft build round trip and drafts; op labels and dependencies; partial apply, a subset that does not fit stays pending, exclusions that leave nothing; automatic apply only when allowed and safe; per-build settings|
| `internal/mcpserver/server_test.go` | `mcpserver` | End to end with the go-sdk client: auth, scopes, origin check, rate limits |
| `internal/llm/provider_test.go`, `ssrf_test.go` | `llm` | Provider adapters against `httptest`, including the start and growth of a tool call; blocked-address table |
| `internal/llm/llmtest/server_test.go` | `llmtest` | The scripted provider, driven through the real OpenAI-compatible adapter |
| `internal/secrets/aesgcm_test.go` | `secrets` | Round trip, tampering, wrong owner |
| `internal/gaming/*_test.go` | `gaming` | Registry consistency, plan validation, sizing, every report check, compose files, plan merge and diff |
| `internal/services/build_kind_test.go` | `services` | Kind and plan round trip; an unaware client cannot wipe them; share links hide the public host |
| `internal/services/topology_gaming_test.go` | `services` | Console and LAN table rules, Wi-Fi association, DHCP demand and the stored pool |
| `internal/services/gaming_service_test.go` | `services` | Game server sizing in the change-set engine; report, compose and export files end to end |
| `internal/services/proposal_gaming_test.go` | `services` | `set_plan` alone is a change and is validated; game settings are diffed |
| `internal/services/hardware_seed_test.go`, `default_service_seed_test.go` | `services` | Catalog seeds: idempotent, approved, game profiles attached; `Models()` covers every table |
| `internal/assistant/tools_gaming_test.go` | `assistant` | Planning a game server through the tools; a homelab gets no gaming output |
| `internal/inventory/inventory_test.go` | `inventory` | Item validation, an item as a node, how an item reads as in use |
| `internal/netguard/netguard_test.go` | `netguard` | Blocked-address table, internal host names |
| `internal/proxmox/*_test.go` | `proxmox` | The client against the made-up cluster: token, certificate trust and pinning, what a weak token still reads; exports; host matching; plan against reality |
| `internal/services/inventory_service_test.go` | `services` | Items belong to the account; placements are read from the builds; state |
| `internal/services/integration_service_test.go` | `services` | Secret encryption and owner binding, the secret wiped with a changed address, certificate trust, links to items, limits |
| `internal/services/proxmox_import_test.go` | `services` | The comparison; an import is a proposal; a new build; addresses in a DHCP range; size limits; the owner only |
| `internal/handlers/integration_handler_test.go` | `handlers` | No response contains the secret; a saved connection is read at once; an import through a proposal; the inventory API |
| `hlbipam/internal/core/dhcp_demand_test.go` | `core` | Pool grows with demand, no demand keeps the default, console zone, tables get no address |
| `hlbipam/internal/core/allocator_test.go` | `core` | IPAM allocator tests; a port gateway (`<node>:ethN`) never hands its own node an address |
| `backend/internal/wiring/*_test.go` | `wiring` | Power loads through outlet, UPS and PDU; every power warning; port settings and VLAN validation; the VLAN of a cable and mismatches |
| `internal/services/power_service_test.go`, `wiring_validation_test.go` | `services` | `power_load` written on save; `ValidateNetwork` adds wiring warnings with plain node ids; invalid port settings and undefined VLANs refused |
| `internal/services/legacy_power_cables_test.go` | `services` | Cables stored before power wiring: refused before, power cables after, the build saves again; direction, sockets, dropped cables, loops; a second run changes nothing |
| `internal/services/whats_new_service_test.go` | `services` | A new account starts at the running release; seen is recorded, never moves back, marks only the account's own notices; a notice whose build is gone offers nothing to open |
| `hlbipam/internal/core/validator_test.go` | `core` | IPAM validator tests |
| `hlbipam/internal/core/address_plan_test.go`, `internal/api/handlers_test.go` | `core`, `api` | No modes and no plan keep today's addresses; none keeps devices behind it reached; dhcp grows the pool; ranges, a full range and its fallback; host start and block; custom DHCP range; reservations and clashes; router guests in every mode; `router_id`; the zones endpoint |
| `internal/services/address_plan_test.go`, `legacy_address_modes_test.go`, `internal/handlers/address_plan_handler_test.go` | `services`, `handlers` | What a save refuses; what hlbIPAM is sent; saving with modes and router guests; the panel's endpoint (owner only); the startup conversion of `dhcp_locked` and a guest's `static_ip`, run twice |
| `frontend/src/features/builder/store/builder-store.test.ts` | - | The save path, both kinds of conflict, a reload that keeps what was measured, what the browser remembers, deleting devices and racks |
| `frontend/src/features/builder/store/autosave.test.ts` | - | Fake timers: the wait, retries, no save when in sync, during a review or before the canvas is loaded |
| `frontend/src/features/builder/store/builder-store.layout.test.ts` | - | Polish as one undo step; `measured` and rack contents kept; nothing moves during a review |
| `frontend/src/features/builder/store/builder-store.proposals.test.ts` | - | A review leaves the live graph alone, apply as one undo step, glow, sync |
| `frontend/src/features/builder/lib/layout/*.test.ts` | - | Layout engine: every promise on fixtures, planner output and random networks; the route against React Flow's own; the canvas adapter |
| `frontend/src/features/builder/lib/polish.test.ts` | - | What Polish says and remembers |
| `frontend/src/features/builder/canvas-idle.test.ts` | - | Reads the source of everything that draws a canvas: no endless animation, no blur behind floating panels, the grid and the moving mark in place (pitfall 41) |
| `frontend/src/features/builder/components/canvas-grid.test.tsx`, `hooks/use-canvas-moving.test.ts` | - | The dot grid: step, wrap, fading when zoomed out; the canvas is marked while it moves and through wheel notches |
| `frontend/src/features/builder/store/workspace-storage.test.ts` | - | What the browser remembers is written when it changes, not on every change of the store |
| `frontend/src/features/builder/components/proposal-review-panel.test.tsx`, `proposal-review-bar.test.tsx` | - | List of changes; review bar and the banner of a waiting proposal |
| `frontend/src/features/builder/pages/__tests__/projects-page.test.tsx` | - | Projects page, with rename and delete of the open project; the first-project screen and an empty search |
| `frontend/src/components/layout/project-card.test.tsx`, `sidebar.test.tsx` | - | Project card after a reload, save states, proposal badge, switcher; what the sidebar lists and where, the account menu, the survey row, a visitor, collapsed state |
| `frontend/src/features/setup-guide/lib/setup-plan.test.ts`, `pages/checklist-page.test.tsx` | - | The guide from a build: cable schedule and its order, ids that survive a redraw, Wi-Fi clients, addresses, hosts with and without a hypervisor, a NAS, services, a rack; progress; a tick lands in the build's settings and an untouched build stays untouched |
| `frontend/src/features/catalog/lib/service-catalog.test.ts`, `pages/service-catalog-page.test.tsx` | - | Filtering, sorting with ties, category counts, tags, figures; the table, a row opened, favorites, a visitor without an account |
| `frontend/src/features/guides/pages/homelab-guide-page.test.tsx` | - | The article's sections, the patterns as a table, the sign-in setup folded away and opened by a link |
| `frontend/src/components/ui/user-avatar.test.tsx` | - | Picture, initials, a generated avatar that is not fetched |
| `frontend/src/features/settings/**/*.test.ts(x)` | - | MCP snippets and source links, token card, assistant settings card |
| `frontend/src/features/assistant/**/*.test.ts(x)` | - | SSE reader; chat store (every event, reading the thread again, a queued message); chat panel; activity timeline |
| `frontend/src/features/gaming/**/*.test.ts(x)` | - | Sizing, tables, kinds, setup steps, game compose text, plan dialog (it asks nothing of the build while closed), node fields |
| `frontend/src/features/gaming/components/gaming-node-fields.store.test.tsx` | - | The device fields on the real store, in a build without power circuits (pitfall 37) |
| `frontend/src/features/builder/components/node-properties-panel.store.test.tsx` | - | Selecting a device leaves it as it is; an edit of the form is saved to that device (pitfall 43) |
| `frontend/src/features/inventory/**/*.test.ts(x)` | - | Items as nodes and components, what a canvas uses, state, spare memory for a host; placing; the panel; the inventory page and the item form |
| `frontend/src/features/integrations/**/*.test.ts(x)` | - | What an import does unless told otherwise, and counts; the Proxmox dialog: connection, certificate trust, hosts, compare, import |
| `frontend/src/features/whats-new/**/*.test.ts(x)` | - | Which releases an account is shown (never seen, older, equal, several); the dialog opens by itself only for something new, posts seen once, lists converted and removed cables with why, and Show opens the build; the account menu opens it |
| `frontend/src/features/address-plan/**/*.test.ts(x)` | - | The panel on the real store: the plan loads with its issues, a mode change, a reservation, a range, reset, nothing writable during a review; the plan limits |
| `internal/services/build_settings_test.go`, `build_versions_test.go`, `network_config_test.go`, `traffic_test.go`, `internal/handlers/build_versions_handler_test.go` | `services`, `handlers` | Port tokens and settings validation; checkpoints, named limit, pruning, compare, restore and its conflict, before-apply; DNS labels, records, reservations, the local domain, firewall lines; traffic cells and every issue; the version routes |
| `frontend/src/features/versions/**/*.test.ts(x)`, `features/builder/store/builder-store.versions.test.ts` | - | The history dialog; a comparison leaves the live graph alone; restore is one undo step, a conflict loads the server's build |
| `frontend/src/features/traffic/**/*.test.ts(x)` | - | The port grammar; the matrix on the real store: an allow rule, an Internet block, nothing writable during a review |
| `frontend/src/features/builder/pages/__tests__/config-generator-page.test.tsx` | - | Network files as tabs; the local domain saved with the build, a refused one kept as it was |
| `frontend/src/features/builder/lib/flow-changes.test.ts`, `components/hardware-node.test.tsx` (zoomed out) | - | The copied change functions against React Flow on random changes; a far card keeps its measured size and every handle, a card off the screen is far and one on it full |
| `backend/internal/services/scale_bench_test.go` | `services` | Benchmarks only: save, validation, read and address plan of 1000 devices |
| `frontend/src/features/builder/components/vm-manager.address-mode.test.tsx` | - | A guest's mode: static keeps its address, DHCP gives it up, auto removes the mode; a guest added without an address of its own |
| `frontend/src/features/builder/store/builder-store.pending-focus.test.ts` | - | A pending focus survives opening another build, waits for it to be ready, keeps the ids that exist, finds devices by type and selects the first |
| `frontend/src/features/builder/lib/planner/planner.test.ts`, `lib/connection-rules.test.ts` | - | Plan builders for the three kinds; canvas connection rules, power cables included |
| `frontend/src/features/builder/lib/power-ports.test.ts`, `lib/port-config.test.ts` | - | Power handle counts, geometry and orientation; port count against cabled ports, address checks, the VLAN colour of a cable |
| `frontend/src/features/builder/components/port-settings-editor.store.test.tsx` | - | The port editor on the real store: roles, addresses, ports added and removed, VLANs deleted from ports, nothing lost to the panel's own save |
| `frontend/src/features/landing/lib/demo-plan.test.ts` | - | Demo addresses by role; the demo plans from the real planners |
| `frontend/src/features/landing/lib/ascii-rack.test.ts`, `components/ascii-rack.test.tsx` | - | The ASCII rack: grid, characters, framing, lights from the front only, fans from behind; pause, and standing still under reduced motion until started |
| `frontend/src/lib/site.test.ts`, `features/auth/pages/welcome-page.test.tsx` | - | Which hosts get the landing page; the welcome screen of an own instance and what it reports |
| `frontend/src/features/landing/pages/landing-page.test.tsx` | - | Heading, answers, tables, sign-in; the copy in index.html is released; the prerender entry |
| `frontend/src/lib/version.test.ts` | - | `package.json` and `backend/internal/version` carry the same version |
| `internal/stacks/registry_test.go`, `internal/services/stacks_catalog_test.go` | `stacks`, `services` | Every image (and companion) pinned to an exact version; one web port; templates known; `Lookup` and `ByImage`; every non-game catalog seed has a registry entry |
| `internal/services/deployment_test.go`, `compose_render_test.go` | `services` | One compose file per host; fixed ports held or dropped, others moved up; game ports taken; macvlan; unknown containers skipped; Ansible groups; time zone; `container_network` validation; the exact Jellyfin and Nextcloud file and `.env.example`; host networking; an unresolved template |
| `internal/services/generator_safety_test.go` | `services` | Names with control characters refused and never starting a line in generated files; a second instance of a service owns its data; a host with nothing to start; VPN overlap on parsed prefixes; the Internet node is no loop and no rack member |
| `internal/services/internet_node_test.go`, `wan_test.go`, `sites_test.go` | `services` | One Internet node, what may connect to it and in which direction; WAN lines and the gaming report on the primary line; sites, their names, zone prefixes and `vpn_subnet_overlap` |
| `internal/services/host_interfaces_test.go` | `services` | A second NIC joins its own network; a bonded uplink sends no interface; a second cable through a NIC; every save message; disconnect with several cables; LACP split over two switches |
| `internal/wiring/poe_test.go`, `internal/services/power_poe_test.go` | `wiring`, `services` | PoE budget, port off, class too low, no cable, no PoE on the uplink, an access point's wireless uplink, the load chained to the UPS, UPS runtime; `poe_load` stored and pruned; catalog PoE specs |
| `internal/services/storage_test.go` | `services` | Capacity strings, pool math, every save message, `pool_full` and `pool_no_redundancy` |
| `internal/services/backups_test.go` | `services` | Default holders, copies and off site, PBS coverage, a missing target, settings validation, restic and PBS files, issues only with `settings.backups` |
| `internal/services/monitoring_test.go`, `provisioning_test.go` | `services` | Prometheus, Gatus and Homepage files, a copy in the stack folder, unique Gatus names; `main.tf` of a Proxmox host, adopted guests, disks and datastore; no Proxmox host, no files |
| `internal/services/integration_drift_test.go` | `services` | What counts as a difference, missing machines only, auto-sync for API connections only, which integrations are due, a busy limiter |
| `internal/services/ipv6_test.go` | `services` | The mirrored address, /64s and subnet ids, settings validation, the address plan with IPv6 on |
| `internal/importers/importers_test.go`, `internal/services/paste_import_test.go`, `internal/handlers/paste_import_handler_test.go` | `importers`, `services`, `handlers` | nmap, Compose, OPNsense and pfSense parsing, a wrong root, hostile input; vendor guesses; imports as proposals, known items skipped; `port_config` only in an owner's import; random text is a 400 |
| `internal/preview/preview_test.go`, `internal/services/share_preview_test.go`, `gallery_service_test.go`, `internal/handlers/gallery_handler_test.go` | `preview`, `services`, `handlers` | A 1200×630 PNG; meta tags of a shared build, ETag by revision, racks in the picture; a sanitised snapshot, moderation and listing, an entry deleted with its build, a fork with fresh ids; admin route refuses others |
| `internal/services/interface_mode_test.go`, `internal/handlers/auth_preferences_test.go` | `services`, `handlers` | A new account starts in simple mode; `energy` and `interface_mode` validated |
| `frontend/src/features/builder/lib/path.test.ts`, `sites.test.ts`, `wan.test.ts`, `network-loop.test.ts` | - | Path over the Internet with its slowest link, VPN and Wi-Fi speeds, a host's extra NIC; sites and anchors; WAN devices; no loop through the Internet or a VPN |
| `frontend/src/features/builder/lib/host-interfaces.test.ts`, `lib/layout/units.test.ts`, `lib/storage.test.ts`, `lib/power-totals.test.ts` | - | Top handles, NIC count against cabled NICs, bond labels; a NIC cable anchored on the top edge; pool math and capacity; watts and BTU/h |
| `frontend/src/features/builder/lib/resilience/blast-radius.test.ts`, `lib/readiness.test.ts` | - | What a failed router, switch, UPS, outlet or PoE switch takes down; DNS lost; single points of failure ranked exactly as one blast radius per device, 1000 devices in 300 ms; the power and resilience sections, errors first |
| `frontend/src/features/builder/components/canvas-header-actions.test.tsx`, `path-bar.test.tsx`, `power-usage-panel.test.tsx` | - | Simple mode hides the header buttons and power cables and shows the notice; the path bar closes on Escape; the electricity rate is saved to the account |
| `frontend/src/features/backups/**/*.test.ts(x)` | - | The backup panel on the real store, nothing writable during a review; the holds-data rule and the registry's stateful services (reads `stacks/data.go`) |
| `frontend/src/features/table-view/**/*.test.ts(x)` | - | Rows (parallel cables, power handles), CSV round trip, renaming and a CSV import as one undo step on the real store |
| `frontend/src/features/imports/**/*.test.tsx`, `features/gallery/gallery.test.tsx` | - | A paste becomes a proposal on the canvas, notes, an error; the gallery list, fork, a visitor, the publish dialog, admin route |
| `frontend/src/features/builder/lib/cable-badges.test.ts`, `hooks/use-close-dialogs-on-leave.store.test.ts`, `features/gallery/lib/gallery-picture.test.ts` | - | One badge per bond and per Internet line, worked out per graph; dialogs closed when the builder unmounts; a rack and its devices in a gallery miniature |
| `frontend/src/features/builder/lib/rack/*.test.ts`, `backend/internal/rack/vectors_test.go` | - , `rack` | Unit numbers both ways, faces, half-width rects, pointer targets and where they were grabbed, panel handles; clashes front and rear, shelves, free gaps (empty units before a shelf), unplaced devices, resizing, device widths; both languages against `vectors.json`; cable routes that never cross a panel and leave on the facing side, over more than 1000 handle pairs |
| `frontend/src/features/builder/store/builder-store.racks.test.ts`, `components/rack-node.test.tsx`, `components/rack-panel.test.tsx` | - | On the real store: placing and repairing on load (saved once, or not at all), mount, move, take out, rear, resize keeping units, a refused resize, duplicates, accessories, undo, the review lock; the rack card's faces, labels, height and drop preview; panel handles, simple mode, narrow panels, strips |
| `internal/services/topology_ops_rack_test.go`, `rack_files_test.go`, `internal/assistant/rack_view_test.go` | `services`, `assistant` | `rack_u`, face and half, first fit from top or bottom, take out, a resize that moves or refuses, clashes a build already had are kept; a rack an operation widens pushes the rack beside it clear; a 19-inch device refused in a 10-inch rack, and warned about when stored; validation messages; `rack-plan.csv` with its half column, the share picture; what `get_build` and the outline show |
| `internal/services/classic_racks_test.go` | `services` | Classic validation and the switch, the change-set engine on a classic rack, its picture, diagram and rack plan; `MarkClassicRacks` marks once (nodes, versions, gallery), writes the notice, keeps `updated_at`, and leaves later racks alone |
| `frontend/src/features/builder/store/builder-store.classic.test.ts`, `components/classic-rack-node.test.tsx` | - | A classic build loads unchanged and saved; the nearest free row; dragging out; a copy is an elevation; every rule of the switch, one undo step, the toast; the review lock; the classic card and its switch button |
| `frontend/src/features/builder/components/rack-view/rack-view.store.test.tsx`, `rack-view-model.test.ts` | - | On the real store: opening and closing, the divider's keys and limits, a drag at a zoom other than 1, a half kept through a slip, a touch swipe that moves nothing and a hold that does, the tray takes out, "+" adds an accessory, arrow keys, the cable list, the review lock, a classic rack's notice; the opening zoom and the zoom kept on reopening |
| `frontend/e2e/*.spec.ts` | - | Browser tests on the whole stack (`make test-e2e`): a project saves and reloads, a proposal over MCP is applied, a version brings a deleted device back, the Config Generator writes the per-host compose file and downloads the bundle, an nmap scan is imported through a proposal, a shared link carries its preview image; racks (`racks.spec.ts`): a shaky click moves nothing on the canvas or in the rack view, a rear device stays at the rear when moved in the rack view, two classic racks redrawn to scale land clear of each other, fit height shows a whole 24U rack at 1440×900, a device taken out lands clear, a finger swipe in the rack view scrolls and moves nothing, a tap on a tray chip then on a free unit mounts it by touch, a proposal that puts a PDU at a rack's rear leaves the rack beside it clear, the cable list of a switch with ten outside cables and its grouped labels, the zoom of a 12U rack unchanged over three clicks, an SVG export without the library or the pills |

### Test Database

- Name: `homelab_builder_test` (separate from the production `homelab_builder`). Packages outside `services` share a second one, `homelab_builder_pkg_test`.
- Created automatically by `TestMain` if it does not exist.
- Migrated via GORM `AutoMigrate` of `database.Models()`, the same list the server migrates at startup. There are no SQL migration files: catalog data is seeded in Go at startup (`SeedCatalog`).
- The shared package database is migrated once per schema: `testutil` keeps a fingerprint of the models in `test_schema_state` and skips `AutoMigrate` when it matches (pitfall 17).

---

## Running Tests

Docker is the only prerequisite: the backend tests start their own Postgres and hlbIPAM, and the frontend tests run in a Node container.

### All tests

```bash
make test
```

### Backend only

```bash
make test-backend
# same as CI:
docker compose -f docker-compose.test.yml up --build --abort-on-container-exit --exit-code-from backend-test
```

This starts a throwaway Postgres and hlbIPAM, builds `backend/Dockerfile.test`, and runs `go test ./...` (every package, not only `services`).

To iterate on one package without rebuilding the image, keep the two services up and mount the source:

```bash
docker compose -f docker-compose.test.yml up -d test-postgres hlbipam
docker run --rm --network homelab-builder_default -v "$PWD/backend:/app" -w /app \
  -e CGO_ENABLED=0 -e DB_HOST=test-postgres -e DB_USER=homelab -e DB_PASSWORD=homelab_password \
  -e TEST_DB_NAME=homelab_builder_test -e IPAM_URL=http://hlbipam:8081 \
  golang:1.25-alpine go test ./internal/assistant/... -count=1
```

### Measuring a large build

`backend/internal/services/scale_bench_test.go` saves, validates and reads a build of 1000 devices against the real hlbIPAM. With the two test services up (above):

```bash
docker run --rm --network homelab-builder_default -v "$PWD/backend:/app" -w /app \
  -e CGO_ENABLED=0 -e DB_HOST=test-postgres -e DB_USER=homelab -e DB_PASSWORD=homelab_password \
  -e TEST_DB_NAME=homelab_builder_test -e IPAM_URL=http://hlbipam:8081 \
  golang:1.25-alpine go test ./internal/services/ -run '^$' -bench Scale -benchtime 5x
```

### Frontend only

```bash
make test-frontend
# the same, written out (node_modules stays in a named volume, off the host):
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine sh -c "npm ci --legacy-peer-deps && npx tsc -b && npx vitest run"
# lint (CI runs it too; keep it at zero problems):
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine npx eslint .
```

The whole repository is mounted because one test checks that the source files the settings page links to exist.

CI runs this suite on Node 20 (`.github/workflows/test.yml`), which is slower on it than Node 22. Use `node:20-alpine` in the command above before trusting a timing (pitfall 31).

### Browser tests

```bash
make test-e2e
```

This builds the whole stack from the checkout (`docker-compose.yml` with `docker-compose.e2e.yml`) as the compose project `hlb-e2e`: containers `hlb-e2e-postgres`, `hlb-e2e-hlbipam`, `hlb-e2e-backend` and `hlb-e2e-frontend`, images tagged `e2e` so `latest` is left alone, the app on port 3300, without login (every request is the local admin). It waits for `/health`, then runs the specs of `frontend/e2e/` in the Playwright image of the version pinned in `frontend/package.json` (`mcr.microsoft.com/playwright:v<version>-noble`) on the stack's network, against `http://frontend`: `npm ci`, `npx tsc -p tsconfig.e2e.json`, `npx playwright test` (one worker, one retry under `CI`). The stack and its volumes are removed whatever the outcome; the Playwright container's `node_modules` stays in the volume `hlb-e2e-node-modules`. The trace of a failed test is kept in `frontend/test-results/` (and, outside `CI`, the HTML report in `frontend/playwright-report/`). CI runs the same target (job `test-e2e`). It builds the backend, hlbIPAM and frontend images and pulls Postgres and the Playwright image: check the free disk first.

`helpers.ts` sets up through the API: `prime` switches the local admin to the full interface (new accounts start in simple mode) and marks the running release as seen, so the What's new dialog stays closed; `createBuild`, `saveTopology`, `createToken` and `proposeOverMcp` make what a spec needs. Vitest leaves `e2e/` out (`vite.config.ts`).

### Watching frontend tests

```bash
cd frontend && npm run test:watch
```

### The assistant in a browser, without a key

`backend/cmd/fakellm` serves the scripted provider from `internal/llm/llmtest` (`go test` uses the same handler). It is a development tool without authentication and is not built into the image. Run it on a stack of its own, so the database of the usual local stack is not touched. Both publish port 8080: stop the usual one first with `docker compose -f docker-compose.local.yml down`, never with `-v`, because its volume holds the projects built locally.

```bash
docker compose -p hlb-verify -f docker-compose.local.yml up -d --build
docker run -d --name hlb-verify-fakellm --network hlb-verify_default -v "$PWD/backend:/app" -w /app \
  golang:1.25-alpine go run ./cmd/fakellm -delay 140ms
# the frontend with hot reload; on Windows a bind mount needs polling (pitfall 30)
docker run -d --name hlb-verify-vite -p 127.0.0.1:5173:5173 -e CHOKIDAR_USEPOLLING=true \
  -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine sh -c "npm install --legacy-peer-deps && npm run dev -- --host 0.0.0.0 --port 5173"
```

In Settings choose "Other OpenAI-compatible endpoint", address `http://hlb-verify-fakellm:8089/v1`, model `scripted-1`, any key. A private address is accepted because the local stack runs without login unless `GOOGLE_CLIENT_ID` is set (`ASSISTANT_ALLOW_PRIVATE_ENDPOINTS`). The script answers to words in the message: "nas" reads the build and proposes a NAS (its arguments stream slowly enough to watch the draft on the canvas), "ask" puts a budget question with three options, "skill" reads the media server skill, "validate" checks the build, "search X" searches the catalog, "slow" writes a long reply to try Stop on, "fail" is a provider error.

```bash
docker rm -f hlb-verify-vite hlb-verify-fakellm
docker compose -p hlb-verify -f docker-compose.local.yml down
docker volume rm hlb-verify_local_postgres
```

### Proxmox in a browser, without a cluster

`backend/cmd/fakepve` serves the made-up cluster of `internal/proxmox/pvetest` (three hosts, eleven virtual machines, seven containers) over TLS, with a certificate it makes when it starts, and prints the token and the certificate's SHA-256. Like `fakellm` it is a development tool and is not built into the image. On the same throwaway stack:

```bash
docker run -d --name hlb-verify-fakepve --network hlb-verify_default -v "$PWD/backend:/app" -w /app \
  golang:1.25-alpine go run ./cmd/fakepve
docker logs hlb-verify-fakepve   # token id, secret, SHA-256 of the certificate
```

In the builder, under Integrations, choose Connect Proxmox: address `https://hlb-verify-fakepve:8006`, token id and secret from the log. The first test shows the certificate: compare the fingerprint with the log and trust it. Restarting the container makes a new certificate, which is how the "the host presents a different certificate" path is tried. Remove it with `docker rm -f hlb-verify-fakepve`.

---

## Common Issues & Pitfalls

### 1. "fk_builds_nodes" foreign key violation in tests

**Symptom**: `ERROR: insert or update on table "nodes" violates foreign key constraint "fk_builds_nodes"`

**Cause**: Creating a `Node` with a `build_id` that doesn't exist in the `builds` table. Using `uuid.New()` as a build ID does not work.

**Fix**: Always use `newBuildID(t, tx)` which creates a real `User` + `Build` first.

### 2. Postgres only

`models.go` uses `gorm:"type:uuid;default:gen_random_uuid()"` and `gorm:"type:jsonb"`, and the backend links no other database driver. Tests always run against a real PostgreSQL instance in Docker.

### 3. "no router found to establish gateway" from calculateNetwork

**Cause A** (frontend bug, fixed): `reassignAllIPs` was calling `calculateNetwork` before `buildApi.update`. The backend read stale/empty `nodes` and found no router. A save is one request now (`PUT /builds/:id/topology`): the backend saves and calculates in one transaction, so the order cannot be wrong any more.

**Cause B** (real): The build genuinely has no node with `type = "router"`. `CalculateNetwork` returns this as an error - the caller should handle it gracefully.

### 4. VMs not getting IPs

**Symptom**: Server/NAS nodes have IPs but their `VirtualMachine` records have empty `IP`.

**Root cause** (fixed in `ip_service.go`): The entire step-block (e.g. `.150`–`.159` for a server) was marked as `usedOffsets` before VM assignment ran. `assignVMIPInSubnet` found all candidate offsets taken.

**Fix**: Reserve only the host's base octet first, assign VMs, then seal the remaining block.

### 5. Duplicate IPs when two routers share a `/24`

**Symptom**: Switch A and Switch B both receive `192.168.1.10` when connected to two different routers both configured as `192.168.1.x`.

**Root cause** (fixed): Each router's BFS had an independent `usedOffsets` map.

**Fix**: `sharedOffsets map[subnetPrefix]map[int]bool` is populated before BFS; all routers in the same `/24` share the same inner map.

### 6. ReactFlow node data not reflecting updated IPs

**Symptom**: IP calculation succeeds on the backend, but the frontend canvas still shows old/empty IPs on nodes.

**Root cause** (fixed): The store updated `nodes` (ReactFlow nodes) but `hardwareNodes` (the richer internal representation) was not refreshed. The canvas reads from `hardwareNodes`.

**Fix**: The answer to a save carries the calculated addresses, and the store overlays them onto the matching `hardwareNodes` and `nodes` entries by id.

### 7. Docker network name

The docker-compose default network is `homelab-builder_default` (derived from the project folder name). Commands that attach a one-off container to the test stack name it explicitly. If you rename the project folder, adjust them.

### 8. pgcrypto extension

`migrateTestDB` runs `CREATE EXTENSION IF NOT EXISTS "pgcrypto"` before AutoMigrate, and the server does the same at startup. Primary keys default to `gen_random_uuid()`.

### 9. Missing `Preload("Nodes.VirtualMachines")`

GORM does not eager-load associations by default. Any `BuildService` query that returns a build must explicitly preload `Nodes` and `Nodes.VirtualMachines` or VM data will be missing from API responses. The regression test `TestGetByID_PreloadsVirtualMachines` guards this.

### 10. Edge IDs are not stable

`syncGraph` recreates every edge on save, so an edge ID is only valid until the next save. Anything that outlives a save (proposals, diffs, LLM tool arguments) identifies a connection by its two node IDs.

### 11. Provider SDK default clients read server credentials

`anthropic.NewClient()` and `openai.NewClient()` pick up `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` and base URLs from the environment. A user's request must never run on the server's credentials: build the services with explicit options, as `internal/llm` does.

### 12. Autosave and the sync poll

Loading a build must not be followed by a save of the same data. `loadBuild` sets `lastSyncedFingerprint`, and autosave compares against it. If you add a field to `getBuildData`, make sure `mapBuildToFlow` restores it, or every load will look like an unsaved change (`power_draw` was dropped this way before).

### 13. The assistant needs a master key on public instances

With login enabled and `GIN_MODE=release`, a missing `SECRETS_KEY` does not stop the server: the assistant is switched off and the log says `AI assistant disabled`. The settings page then shows it as unavailable.

### 14. Kind, plan and settings are part of the autosave fingerprint

`loadBuild` must set `buildKind`, `gamingPlan` and `buildSettings` before it computes `lastSyncedFingerprint`, and the server must return the plan exactly as stored (`Plan.Normalize` adds no defaults). Otherwise every load looks like an unsaved change and two tabs save in turns (pitfall 12). `completePlan()` is for display: do not write its result back unless the user edited something.

### 15. `details.dhcp_pool`, `port_networks` and `power_load` are derived

The pool on a gateway and the subnets of its ports are written by the IP calculation, like `wan_ip` and `interfaces`, and so are `iface_addresses` and `ipv6` (1.6); the load of a power source and `poe_load` by `writePowerLoads` after it. Each must stay in `reservedDetailKeys` (`topology_ops.go`), `derivedDetailKeys` (`topology_diff.go`) and `DERIVED_DETAIL_KEYS` (`builder-store.ts`). Leave one out and a proposal shows a change the user did not make, or a removed value lingers on the canvas.

### 16. The Wi-Fi association rule lives in three places

`access_point` to `pc` / `minipc` / `sbc` / `console` / `device` is a Wi-Fi association: forced wireless, no hub needed, and it does not use the access point's port. The rule is keyed on the two device types, not on the connection type, because an access point's own uplink is also drawn as wireless. It is implemented in `build_service.go` (`validateEdgeEndpoints`), in the change-set engine (`topology_ops_connections.go`, `topology_ports.go`) and on the canvas (`connection-rules.ts`). Changed in one place only, the canvas draws links the server rejects, or the other way round.

### 17. AutoMigrate is not a no-op, and test binaries share a database

`go test ./...` runs the test binaries of several packages at the same time against `homelab_builder_pkg_test`. `AutoMigrate` re-issues `ALTER TABLE ... SET DEFAULT` for every `jsonb` default even when nothing changed, and each one needs an exclusive lock on its table. A binary that migrates while another runs a test holding two transactions deadlocks, and the suite hangs instead of failing. `testutil.migrateOnce` migrates only when the fingerprint of the models changed. Use `testutil.Tx` in new packages and do not call `AutoMigrate` on the shared database yourself.

### 18. Read a topology in a fixed order

`syncGraph` deletes and recreates every node, guest and edge row on each save. Anything that depends on the order of nodes or edges, the hlbIPAM request above all, must read through `loadTopology` (`ip_service.go`), which orders by `created_at` and then by ids that survive a save. Without it, saving an unchanged graph twice could swap the addresses of two equal devices. `GetByID` and the reads behind the generators and the export use the same order (`preloadGraph`, `byCreation`, `byEndpoints` in `build_service.go`), so a file comes out the same however Postgres stored the rows.

### 19. Share links and the gaming plan

`gaming_plan.uplink.public_host` is the owner's home address on the internet. Everything returned to a share link, the read and the answer to a save, goes through `asSharedView` in `build_service.go`, which also blanks the owner's id. Nothing else is stripped there: an editable link saves the whole graph back, so a detail left out of the read would be wiped by the next save. The gallery is where a build is sanitised (pitfall 52). A new endpoint that serves a shared build must use it too. A save through a share link never changes the kind or the plan.

### 20. Game facts come from the registry, not from the database

`Service.Game` is filled from `internal/gaming` in `AfterFind`; the `services` row only holds the name, category and requirements. Changing a port or an image is a code change in `profiles_data.go`, and the registry test checks slugs, service ids and port ranges (a port plus the largest offset must stay below 65536). Game servers get their own compose file per host (`gaming/compose.go`); the per-host compose files of `deployment/` skip them and keep their host ports free (`PlanDeployments`, pass 0). The other services work the same way since 1.6: their images, ports and companions are code in `internal/stacks/data.go`, and every catalog seed that is not a game must have an entry there (`stacks_catalog_test.go`).

### 21. A controlled React Flow node needs `measured`

React Flow hides a controlled node that has no `measured` size, forgets where its handles are, and leaves it out of `fitView`. Whoever builds new node objects for nodes that are on screen must carry `measured`, `width` and `height` over: `loadBuild` (`keepMeasured`), `buildProposalPreview`, `applyLayout`. Otherwise the canvas goes blank for a frame and cables jump. Code that moves the camera to new nodes has to wait until they are measured (`previewFocusMeasured` in `visual-builder.tsx`).

### 22. The layout engine routes cables like the canvas, or its promises are worth nothing

"No crossings" is computed from `cableRoute`. It only holds while the canvas draws the same line, so the bend of a step cable comes from one function (`stepBusY`) used by `custom-edge.tsx`, `proposal-edge.tsx` and the engine. Do not change the path in an edge component alone. `route.test.ts` fails when React Flow's own routing changes.

### 23. A review never touches the live graph

During a review the canvas draws `proposalPreview`, and `nodes` / `edges` in the store stay as they are. That is what keeps a proposal from being saved before Apply: the autosave fingerprint is built from the live arrays. Do not write preview nodes into them, and guard every canvas handler that changes something (drag, connect, delete, drop) with the review mode. `applyPreviewNodeChanges` accepts measured sizes only.

### 24. Step texts in the chat are plain text

`detail` and `summary` of a step and the name of a tool come from what the model wrote. They are cut by `brief` on the server and must be rendered as text. Putting them through the Markdown renderer would hand the model a way to draw links and markup outside its reply.

### 25. `sr-only` inside a scroll container

Tailwind's `sr-only` is `position: absolute`. In a scrolling list without a positioned ancestor of its own, such a label is laid out against a container further up and can make that one scrollable: labels in the chat's message list made the whole builder scroll. The scroller that holds them must be `relative`.

### 26. Radix `asChild` and a `className` function

`Slot` merges class names as strings. A `NavLink` under `TooltipTrigger asChild` with `className={({isActive}) => ...}` ends up with the source text of the function as its class. Use `Link`, compute the class and set `aria-current` yourself (`project-card.tsx`, collapsed variant).

### 27. Postgres cannot store NUL

`jsonb` rejects `\u0000` (SQLSTATE 22P05) and `text` rejects the byte 0x00. A model can write either into tool arguments. `Registry.Call` refuses such arguments with a reason the model can read, and `storableJSON` in `assistant_thread_service.go` strips NUL from what is stored; the provider's native message is dropped when it contains one. Without this the reply cannot be stored and the turn fails after the work was done.

### 28. React Flow's default edge options reach every edge

`defaultEdgeOptions` is merged into controlled edges too. While it carried `animated: true`, the dash animation that brings overrode a stroke style set on the path, and ran on every cable for ever (pitfall 41). The canvas no longer sets it; edges of a preview still set `animated: false`, and the rules that draw a new cable are more specific than `.react-flow__edge.animated path`.

### 29. Motion is decoration

The reveal of a proposal, the glide after Polish and the glow after Apply are CSS inside `@media (prefers-reduced-motion: no-preference)`. The state without them must be complete and right: final positions are in the store before anything glides, and a removed device is a ghost whether or not it fades. An automated browser often reports `reduce`; seeing no animation there is not a bug.

### 30. Vite in Docker on Windows needs polling

A bind mount from Windows delivers no file events to the container, so Vite keeps serving old modules and a fix seems not to work. Start the dev server with `CHOKIDAR_USEPOLLING=true` (see Running Tests).

### 31. A test that passes alone can time out in the full run

The frontend suite runs every file at once, and CI uses Node 20. Under that load a component test that clicks and types through a dialog took over 5 s, and the random-network test of the layout engine 16 s, with no assertion failing. `testTimeout` is 15 s for that reason (`vite.config.ts`), and the random-network test has a budget of its own. Judge a timing by the whole suite on `node:20-alpine`, not by one file on a newer Node.

`clearance` in `layout/place.ts` is the engine's hot loop: every subtree that is appended to a row is compared with what stands there. It walks the placed items newest first and skips those that cannot matter. When you change it, compare the drawings before and after (`LAYOUT_PREVIEW` with a few hundred seeds gives a file to diff; the planner drawings differ in order only, their ids are random).

### 32. The landing page is drawn twice

Once as HTML when the app is built, once by React in the browser, and the swap must not be seen. Whatever differs between the two (the sign-in button, the demo, the star count) is mounted after the first paint (`useMounted`, `DemoSlot`, `useStars`). `LandingPage` has to stay importable without a browser: nothing it imports at the top may touch `window` or pull in the API client, which is why `GoogleLoginButton` is loaded lazily. The frame around the page is `APP_SHELL_CLASS`, shared by `App.tsx` and `src/prerender.tsx`. `landing-page.test.tsx` renders the prerender entry.

### 33. A new route needs a line in nginx.conf

nginx no longer falls back to the app for an unknown path. A route added to `App.tsx` must be added to the matching `location` in `frontend/nginx.conf` (public, or behind the login), or it is a 404 in the image while it works in `vite dev`.

### 34. Setup progress is part of the build

The ticks of the Setup Guide are `settings.setupDone`, saved through the one save path. Two things follow. `setSetupDone` must leave the settings object alone when nothing is ticked and nothing is stored, or opening the guide would look like an unsaved change (pitfalls 12 and 14). And the id of a step must survive a save: build it from node and guest ids, never from an edge id (pitfall 10) or an index, or every tick is lost when the build is saved.

### 35. `dark:` follows the operating system, not the theme

The app's theme is a class on `<html>` (`dark` or `light`) plus tokens set inline by `ThemeProvider`. Tailwind's `dark:` variant is not tied to that class here: it follows `prefers-color-scheme`. A `dark:text-amber-400` is therefore wrong for a user on a dark system with a light theme. Outside the canvas use tokens (`text-status-warn`, `text-muted-foreground`), which are right in every theme; `frontend/DESIGN.md` has the list.

### 36. A page outside the canvas is a document, not a card grid

Before adding a page or a section, read `frontend/DESIGN.md`. The things that crept in before and were taken out again: gradient washes behind a page, a tinted square around every icon, the same icon on every card, pill badges above titles, all-caps tracked labels, hard-coded palette colours, a hero banner on a tool page. `scripts/detect.mjs` of avoid-ai-design finds most of them in source.

### 37. A store selector must hand back the same thing for the same state

Zustand 5 reads a selector through `useSyncExternalStore` and compares what it returns with the call before. A selector that builds a new array or object every time (`state => state.x ?? []`, `state => complete(state.plan).list`) never settles: React renders until it gives up, and the whole builder goes blank. Return something that is in the store, or a constant declared outside the component (`NO_CIRCUITS` in `gaming-node-fields.tsx`). A test whose store double only calls the selector does not notice; `gaming-node-fields.store.test.tsx` runs on the real store for that reason.

### 38. The address plan pins nothing inside a DHCP range

hlbIPAM answers a request for an address inside a gateway's DHCP pool with another address and a conflict note. Whoever sets `ip` on a node or `static_ip` on a guest from outside (an import, a tool) checks `details.dhcp_pool` of the gateway first (`inDHCPPool` in `proxmox_import.go`), or the device asks for one address and shows another. A build that is only being made has no pool yet: the import writes it, reads which addresses were not given, and writes it again without asking for those (`unhonoured`).

### 39. A copy is not the same machine

`details.inventory_item_id`, `inventory_label`, `inventory_quantity` and `proxmox_node` say which physical machine a node is. Whatever makes a second node from a first on one canvas (duplicate, paste, a blueprint, a preset) drops them (`withoutAssetLink` in `lib/asset-link.ts`) and the MAC address, or two devices claim to be one machine and the inventory counts it twice. A duplicated build keeps them: it is a variant that plans the same hardware.

### 40. One policy for calling out

The LLM client and the Proxmox client both dial through `internal/netguard`. A new client that calls an address a user named uses `netguard.DialControl` too, follows no redirects and takes no proxy from the environment. A second copy of the address rules would drift.

### 41. Nothing on the canvas animates for ever

**Symptom**: an open builder tab keeps one or two processor cores busy while nobody touches it (issue #32).

**Cause**: an animation that never ends keeps the browser producing frames. Moving dashes (`stroke-dashoffset`), an animated `filter`, a light that pulses inside a card: none of these can be handed to the compositor, so every frame paints what they touch again. React Flow's `animated` option does it to every path of a cable, the wide invisible one for the pointer included.

**Rule**: state on the canvas is shown by colour, weight and shape. Motion that ends (the reveal of a proposal, the glide of Polish, the glow after Apply) is fine; a spinner is fine while something is being waited for. The same care goes for what makes every repaint dear: a `backdrop-filter` on a panel over the canvas is worked out again for each frame the canvas moves, and a `drop-shadow()` on a cable or a zone outline for each repaint near it. `canvas-idle.test.ts` fails when one of these comes back.

### 42. What renders on every frame of a drag

React Flow reports a drag as a change of `nodes` on every move of the pointer. Whatever reads all nodes renders that often: `useBuilderStore()` without a selector, React Flow's `useNodes()`. And a store selector runs on every change whether or not its component renders, so it must be cheap: `state.hasUnsavedChanges()` serialises the whole build, which the closed game plan dialog did sixty times a second.

Take one value with a selector and several with `useShallow`; in a cable use `useInternalNode`, or `useStore` with a selector that returns a plain value. A node object handed to React Flow has to be the same object for as long as nothing in it changed, or `memo` on the card is worth nothing (`drawnNode` in `visual-builder.tsx`). The same holds for what the store writes to `localStorage`: `workspaceStorage` writes only what differs from what is there.

### 43. The properties form saves through a plain effect

`NodePropertiesPanel` copies the selected device into its form while rendering and writes the form back half a second after it changes. Do not move that write into `useEffectEvent`: with state set during render (React 19.2), the effect event kept a closure from before the copy, so selecting a device wrote the empty form over it, and an edit was saved with the old values. The write is an ordinary effect with all its dependencies that reads the device from the store by id. `node-properties-panel.store.test.tsx` runs the panel on the real store.

### 44. A release is announced in two places

The version is in `frontend/package.json` and `backend/internal/version/version.go` (a test keeps them equal), and the notes of a release are an entry in `RELEASES` (`features/whats-new/lib/releases.ts`). Move the version without adding notes and the What's new dialog shows nothing for it; add notes without moving the version and nobody is shown them. A startup step that changes users' builds writes a `UserNotice` for each build it changed, so the owner is told what happened and why.

### 45. Only `address_mode: "static"` pins an address

A node's `ip` and a guest's `static_ip` are requests only when the mode is `static`. Before the address plan, `details.dhcp_locked` pinned a node and any non-empty `static_ip` pinned a guest; `ConvertLegacyAddressModes` rewrites stored builds at startup, and the code reads nothing else. Whatever writes a fixed address (the properties form, the guest form, the virtual network editor, the panel, the change-set engine's `static_ip`, the Proxmox import) sets the mode with it, and whatever clears it puts the mode back to auto. A `static_ip` written alone is ignored on the next save.

---

### 46. `useStoreApi` is a new object in every component

React Flow's `useStoreApi()` hands each component a wrapper of its own around one store. Code that batches work per canvas cannot key on that object; `lib/node-internals.ts` keys on `store.getState`, which every wrapper shares. Keyed on the wrapper, every card had a batch of one, and opening 1000 cards made 1500 store updates.

### 47. A batched insert gives every row the same time

GORM fills `created_at` once per INSERT statement. The topology is read back ordered by `created_at` (pitfall 18), so rows written in one statement would come back in id order and the addresses would move. `syncGraph` sets each row's time itself (`rowClock`, a microsecond apart, the resolution Postgres keeps). A save of 1000 devices was checked byte for byte against the row-by-row code: the same addresses, details and validation, twice in a row.

### 48. A container answers on its host's address

Since 1.6 a `container` guest is not a machine on the LAN: its host's compose file publishes its ports on the host, so it is reached at the host's IPv4 and the published host port (which may differ from the registry's port, `Remapped`). Its planned address is not used: its DNS record points at the host, it gets no DHCP reservation, and its IPv6 mode defaults to none. The exception is a macvlan container (`details.container_network: "macvlan"`, with an address in mode auto or static), which answers on its own address at its container ports. Code that reaches a guest (DNS, traffic, monitors, the reverse proxy, backups, the setup guide) must use this rule; the places are in the table under [Deployment, Hardware and Resilience](#rules-that-exist-in-more-than-one-place-3). `vm`, `lxc` and `other` guests keep their own address.

### 49. `nic-N` and `bmc` are top handles that are not `target-0`

A multi-NIC host has up to three more target handles on its top edge (`nic-1` … `nic-3`) and `bmc`. Code that took `target-0` as the only top handle (anchors in `lib/layout/units.ts`, `sideOfHandle`, the card's handles) must use `isSecondaryHandle` / `topHandleLeft`. Such a cable is a second link of the host, not a path through it: the loop checks of the change-set engine and the canvas ignore it, the path finder and the blast radius do not forward through the host from it, and hlbIPAM sees the interface as its own node (`<host>:<handle>`). The duplicate-pair key of a connection includes the secondary handle, so a host may run a second cable to a switch it already uses, through a NIC. With several cables between one pair, `disconnect` and `update_connection` need `source_handle` or `target_handle` ("several cables join … name source_handle or target_handle").

### 50. The Internet node is not a router

`internet` stands for the outside world. It has no address (`NonNetworkTypes` in hlbIPAM, `nonNetworkTypes` in the backend), no power input, and every walk of the IP calculation stops at it, so two sites behind it are never one network (pitfall 55). It is not a gateway: gateways are still routers, firewalls and NAT gateways (`isGatewayNode`, `lib/gateways.ts`). The loop checks never walk through it, so two lines meeting at the Internet are not a loop. A build has at most one: it cannot be duplicated, pasted or put in a rack. A frontend list of types without an address that names `lan_table` must name `internet` too.

### 51. The line's speed lives on the WAN device

`gaming_plan.uplink` holds only `cgnat` and `public_host`. The speed of a line is `uplink_down_mbps` / `uplink_up_mbps` (and `uplink_kind`) in the details of the device that connects to the provider (`wanLines` / `wanDevices`: cabled to the Internet node, else every modem, else every router). The gaming report reads `primaryLine`, the line with the highest upload; the planners write the speed into the router they draw; the game plan dialog edits the first WAN device. Never put a speed back into the plan.

### 52. A gallery snapshot is sanitised, and a fork gets fresh ids

`sanitizeForGallery` drops what names the owner or their things: inventory keys, `proxmox_node`, notes, `public_ip`, `wan_ip`, every MAC address, port and interface comments, `proxmox_vmid`, the public host of the gaming plan, every setting but `local_domain` and `tags`, and it replaces reservation labels. A new detail key that identifies the owner or their network must be added there. Public answers leave out the moderation note and the build id. A fork goes through `remapSyncInput`: every node, guest and component gets a new id, and `parent_id`, cable ends, `virtual_network` and `storage_pools[*].disks` are rewritten, so a fork never shares an id with the snapshot or another fork.

### 53. `meta-shell.html` is served through SSI only for `/shared/` and `/gallery`

Link previews need the tags in the HTML a crawler fetches. `scripts/prerender.mjs` writes `dist/meta-shell.html`: the app shell without its title, description, robots, Open Graph and Twitter tags, and with `<!--# include virtual="/api/share-meta" -->` before `</head>`. Only the nginx locations of `/shared/<uuid>` and `/gallery` (and `/gallery/<uuid>`) serve it, with `ssi on`; `/api/share-meta` is `internal` and gets the page's path as `X-Original-URI`. Anywhere else the include would reach the browser as a comment and the page would have no title. A regex location that holds `{36}` must be quoted, or nginx does not start.

### 54. A name with a control character is refused

Names reach generated files: YAML and shell comments, nginx, systemd units, OpenTofu. A line break in a name could start a line of its own there. `validateGraphNames` (`text_safety.go`) refuses a control character in the name of a build, device, guest or component on save, Rename and the change-set engine refuse it too, and backup job names must be one line. Generators still write names through `oneLine` (and values through `composeValue`, `gaming.YAMLQuote` or `shellWord`), so a stored name can never start a line.

### 55. Two sites may share a subnet

hlbIPAM numbers each connected part of the topology on its own (`connectedParts`): the address domain of a router is its part plus its subnet, and so is the duplicate-gateway check. Two sites behind one Internet node may both use `192.168.1.0/24` and both get `.1`; pitfall 5's shared offsets hold only inside one part. Code that keys networks by subnet alone mixes them up: key by router id or site. Across a VPN the same subnet cannot be routed, which is the warning `vpn_subnet_overlap` (it compares parsed prefixes).

### 56. Single points of failure are ranked through a dominator tree

One `blastRadius` per candidate is a full walk per device. `singlePointsOfFailure` builds the dominator tree of the network walk with nothing failed (`walkDominators`, two vertices per node: reached and forwarding) and reads what each node cuts off from it; only a node that feeds power, or a build where something is already unpowered, gets a full `blastRadius`. A change to what the walk follows (edge types, secondary handles, the Internet node, PoE) must be made in `buildGraph`, which both use. `blast-radius.test.ts` checks the ranking against one `blastRadius` per device and the 300 ms budget for 1000 devices.

### 57. One rule can restyle the whole page

Opening a dialog or a menu over a canvas of 1000 devices cost up to 1.2 s of style work, because every element of the page was styled again. Two causes, both fixed in `index.css`:
- Radix locks scrolling through `react-remove-scroll-bar`, which sets `--removed-body-scroll-bar-size` on `<body>`. An unregistered custom property inherits, so adding it changes the computed style of every element, and removing it on close does it again. `@property` registers it as not inherited; nothing of ours reads it.
- A universal sibling rule (`.assistant-markdown > * + *`) makes Chromium restyle the page whenever an element is added to `<body>`, which every dialog portal is. It is written `> :where(:not(:first-child))`, which keeps the old specificity.

Before adding a rule with a universal selector beside a combinator, or a custom property on `html`/`body`, trace a dialog open on a large canvas (devtools Performance, "Recalculate style" over the element count).

### 58. A mounted device is placed by its unit, never by its x/y

`details.rack_position` says where a mounted device is; its x/y follow from `mountRect`. Whatever moves a mounted device (a drag, an arrow key, the properties panel, an LLM operation, a resize of its rack) writes the unit and lets the position be worked out, through `lib/rack/edits.ts` on the canvas and `internal/rack` on the server. Before the redesign the stored y was a second copy that nothing kept in step, so the guide, the CSV and the assistant could disagree with the drawing. React Flow also needs the rack before its devices in `nodes`: a device mounted into a rack that comes later in the array jumps across the canvas.

## Fixed Bugs (Historical)

These bugs were diagnosed and fixed; tests guard against regression.

| # | Location | Bug | Fix |
|---|---|---|---|
| 1 | `builder-store.ts` | `calculateNetwork` called before `update` → "no router found" | Swap order: `update` → `calculateNetwork` → `get` |
| 2 | `builder-store.ts` | `hardwareNodes` IP not updated after `reassignAllIPs` | Overlay backend `node.ip` onto `hardwareNodes` after `buildApi.get` |
| 3 | `ip_service.go` | BFS was per-router; orphan nodes (not connected to queried router) got wrong subnet IPs | Graph-aware BFS: visited set is shared across all routers |
| 4 | `ip_service.go` | Two routers on same `/24` produced duplicate IPs | Shared `usedOffsets` map keyed by `/24` prefix |
| 5 | `ip_service.go` | VM IPs never assigned (entire host block marked used first) | Reserve base octet → assign VMs → seal block |
| 6 | `build_service.go` | `GetByID` missing `Preload("Nodes.VirtualMachines")` | Added preload |
| 7 | `visual-builder.tsx`, `builder-store.ts` | Reopening a build in the SPA kept a stale revision (e.g. after a rename), so every save/Reassign IPs got a silent 409 until reload | Builder always reloads via queued `openBuild`; a 409 adopts the server's build and raises `BuildConflictError`; Reassign IPs shows errors |
| 8 | `catalog-mapper.ts`, `hardware-instance.ts` | Blueprint VMs (`vm-<serviceId>`) and copied VMs/components reused non-UUID or duplicate IDs; the backend replaced them, so assigned VM IPs never reached the canvas until reload | Placed and duplicated nodes get fresh UUIDs via `withFreshChildIds` |
| 9 | `build_service.go` | Deleting a build with nodes failed with `fk_builds_nodes` (500) | `Delete` clears the topology first, in one transaction |
| 10 | `builder-store.ts` | `power_draw` was neither saved nor loaded, so a value set elsewhere vanished on the next save | Included in `getBuildData` and restored by `mapBuildToFlow` |
| 11 | `builder-store.ts` | Every save replaced `settings` with `boughtItems`/`showBought` only, wiping other keys such as `settings.planner` | The store keeps the loaded settings object and spreads it in `getBuildData` |
| 12 | `build_service.go` | `Duplicate` dropped `power_draw` and `mac_address` and left rack children pointing at the original rack | Copies both fields and remaps `parent_id` |
| 13 | `ip_service.go` | Nodes and edges were read without `ORDER BY`, so two saves of the same graph could swap addresses between equal devices | `loadTopology` reads in a fixed order |
| 14 | `testutil/pgtest.go` | The backend suite could hang: `AutoMigrate` in one test binary waited on a test of another that held two transactions | `migrateOnce` skips the migration when the fingerprint of the models is unchanged |
| 15 | `pkg/database/database.go`, `services/` | `SteeringRule` and `CatalogComponent` were not migrated at startup, and the hardware catalog was empty on a fresh database: its rows only existed in SQL files nothing applied | Both models are in `Models()`; `SeedCatalog` seeds hardware and services in Go; the SQL files and `cmd/migrate` are removed |
| 16 | `shared-build-page.tsx` | A save from a shared editable build did not send the connection type, so a wireless link came back as a cable | Sends the full edge payload |
| 17 | `build_service.go` | The answer to a save through an editable share link was the full build, including `gaming_plan.uplink.public_host` that the shared read hides | Both paths return through `asSharedView` |
| 18 | `builder-store.ts`, `sidebar.tsx` | The browser kept the last canvas but not which build it was: the sidebar's project link vanished on reload and Setup Guide showed whatever was open last | Only id, name and kind are kept; `buildStatus`; the canvas is read from the server |
| 19 | `builder-store.ts` | A save conflict loaded the server's build and threw the local edit away | The local canvas becomes an undo step; a save whose answer was lost is recognised and continued |
| 20 | `visual-builder.tsx` | "Saved" was shown while changes were pending, and a failed save was never tried again | `saveState` in the store; `autosave.ts` retries and reports |
| 21 | `use-proposals.ts` | A newer revision on the server was loaded only when the poll result changed, so a reload skipped because of unsaved edits never happened | The effect runs on every poll and when the save state changes |
| 22 | `builder-store.ts` | Deleting several selected devices left them in `hardwareNodes`, so the panels and Setup Guide still listed them | `onNodesChange` removes them, with the contents of a deleted rack |
| 23 | `builder-store.ts` | Validation issues of an earlier revision, or of another build, stayed after a reload | `loadBuild` drops them; they are fetched again |
| 24 | `use-projects-page.ts` | Deleting or renaming the open project on the Projects page left the old one open everywhere else | The store follows; a rename with an outdated revision is retried on the current one |
| 25 | `topology_ops.go` | A proposal kept the position the server chose for a new device, so applied after the canvas was rearranged it could land on other cards | The position is chosen again on refresh and apply |
| 26 | `visual-builder.tsx` | Zone outlines used rack-relative positions for devices in a rack and were drawn in the wrong place | Absolute positions |
| 27 | `command-palette.tsx` | The two groups were split by list position, which put Settings under the builder's actions | Each action names its group |
| 28 | `agent.go`, `assistant-store.ts` | After Stop or a lost connection the screen and the server disagreed about the conversation until the page was reloaded | A stopped reply is stored as written; the client reads the thread again after anything but a clean end |
| 29 | `assistant_thread_service.go`, `tools.go` | A NUL character in tool arguments made storing the reply fail (22P05) | Refused as an argument, stripped before storing |
| 30 | `activity-timeline.tsx`, `assistant-panel.tsx` | Screen-reader labels in the message list made the whole builder scrollable | The scroller is `relative` |
| 31 | `layout/place.ts`, `layout/index.ts`, `vite.config.ts` | The frontend suite failed on Node 20 under load: the layout engine's random-network test and one dialog test ran out of time | The engine no longer places the chosen drawing twice and skips placed items that cannot matter (the same drawings, in a third of the time on Node 20); `testTimeout` is 15 s |
| 32 | `sidebar.tsx` | The links of the mobile menu had no styling: `NavLink` with a class function sat under `SheetClose asChild` (pitfall 26) | Plain `Link`s with the class and `aria-current` worked out in place |
| 33 | `sidebar.tsx`, `profile-page.tsx` | An account without a picture was shown with one fetched from an avatar service, with the user's e-mail address in the request | `UserAvatar` draws initials; a generated avatar address is never fetched |
| 34 | `checklist-page.tsx` | The setup guide called itself personalised and used nothing of the build but the presence of device types; its numbering skipped; its check marks could not be ticked | Rewritten as a guide generated from the build (`setup-plan.ts`), with progress saved in the build |
| 35 | `sidebar.tsx`, `checklist-page.tsx` | Invalid HTML: the sign-in button sat inside a button, and a `<div>` badge inside a `<p>` | Both rewritten; the account row is one button, the sign-in button stands alone |
| 36 | `gaming-node-fields.tsx` | Selecting a device in a build without power circuits blanked the builder: the selector of the circuits returned a new empty array on every call (pitfall 37) | One constant stands for "no circuits"; a test runs the fields on the real store |
| 37 | `visual-builder.tsx`, `custom-edge.tsx`, `hardware-node.tsx`, `index.css` | An open canvas kept one to two processor cores busy while idle (issue #32): every cable ran React Flow's dash animation on each of its paths, zone outlines flowed and the lights of loaded hosts pulsed, all without end | Nothing on the canvas animates for ever (pitfall 41); a test reads the source for it |
| 38 | `custom-edge.tsx`, `visual-builder.tsx`, `hardware-node.tsx` | Dragging one card rendered every card and every cable on each frame: a cable read all nodes and kept its settings mounted, node objects were made anew on every change, the canvas and its panels took the whole store | Selectors, node objects kept while unchanged, cable buttons mounted when needed (pitfall 42) |
| 39 | `index.css`, `canvas-grid.tsx`, `custom-edge.tsx` | Panning and zooming painted the whole canvas again for each frame, under a blur behind every floating panel and an SVG dot pattern; blur filters on cables and zone outlines made each of those paintings dear | Solid panels, `CanvasGrid`, a compositor layer while the view moves, glows drawn as paths or dropped |
| 40 | `gaming-plan-dialog.tsx` | The closed game plan dialog compared the build with the server on every change of the store, a drag included | Asked only while the dialog is open |
| 41 | `services/legacy_power_cables.go` | Builds saved before power wiring could not be saved at all ("UPS is a ups and has no network port"): their UPS cables were ethernet edges on handles a UPS no longer has, so the canvas did not draw them and nothing could remove them | Converted into power cables at startup |
| 42 | `network_names.go`, `config_service.go`, `traffic.go` | The Config Generator of a 1000-device build took twice as long as in 1.5: labels were worked out four times and deployments twice per call, and `uniqueLabels` was quadratic in the number of devices sharing a name (145 ms for 1000 "New server") | Computed once per bundle; a next-suffix counter per base name (1.3 ms) |
| 43 | `ip_service.go`, `power_service.go` | Every autosave of a large build validated it with four reads of the whole topology and wrote every UPS and PoE switch again | One read shared by every check; loads written only when they changed, in one UPDATE |
| 44 | `gallery_service.go` | One page of the public gallery decoded every entry's full snapshot to draw its thumbnail (590 ms with 24 large entries) | The thumbnail diagram is stored when a build is submitted |
| 45 | `build_service.go` | The build answer, the generated files and the export followed Postgres's storage order, so an unchanged build could produce files in another order after a save | Every build read orders like `loadTopology` (pitfall 18) |
| 46 | `index.css` | Every dialog or menu opened over a large canvas restyled the whole page | Pitfall 57 |
| 47 | `sidebar.tsx` | At 800 px of height the sidebar cut off Gallery and Homelab Guide | The middle of the sidebar scrolls (`min-h-0`) |
| 48 | `rack-node.tsx`, `visual-builder.tsx`, `rack_validation.go` | Racks were 90 px per unit (a 42U rack 3,800 px tall), held full cards wider than the rack, ran cables through the devices below, numbered U1 at the top, and kept a mounted device inside for ever (`extent: 'parent'`); the Position field did not move the card, a full rack took a device anyway and the save checked no slots | Racks redrawn to scale with panels, side channels and both faces; mounting by unit with a preview, taking out by dragging; slots checked on save (see [Racks](#racks)) |

---

## Environment Variables

### Backend (set by docker-compose or passed to test container)

| Variable | Default | Description |
|---|---|---|
| `DB_HOST` | `postgres` | PostgreSQL hostname |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_USER` | `homelab` | PostgreSQL user |
| `DB_PASSWORD` | `homelab_password` | PostgreSQL password |
| `DB_NAME` | `homelab_builder` | Production database name |
| `DB_SSLMODE` | `disable` | PostgreSQL SSL mode |
| `TEST_DB_NAME` | `homelab_builder_test` | Test database name (used by TestMain) |
| `JWT_SECRET` | - | Secret for signing JWTs |
| `GOOGLE_CLIENT_ID` | - | Google OAuth client ID |
| `SERVER_PORT` | `8080` | HTTP listen port |
| `IPAM_URL` | `http://hlbipam:8081` | HLBIPAM microservice URL |
| `MCP_ENABLED` | `true` | Serves the `/mcp` endpoint |
| `MCP_ALLOWED_ORIGINS` | - | Browser origins allowed to call `/mcp` cross-origin (comma-separated) |
| `ASSISTANT_ENABLED` | `true` | Makes the in-app assistant available |
| `SECRETS_KEY` | - | Master key for stored provider keys and Proxmox token secrets: base64 of 32 bytes (`openssl rand -base64 32`). Required with login enabled in release mode |
| `SECRETS_KEY_VERSION` | `1` | Version label stored with each ciphertext |
| `ASSISTANT_ALLOW_PRIVATE_ENDPOINTS` | same as `AUTH_DISABLED` | Whether custom provider endpoints may be private addresses |
| `PUBLIC_APP_URL` | derived from the request | Browser-facing origin used in proposal review links and in the link preview tags of shared builds and the gallery |
| `INTEGRATIONS_ENABLED` | `true` | Makes integrations (Proxmox) available. The inventory itself is always there |
| `INTEGRATIONS_ALLOW_PRIVATE_ENDPOINTS` | same as `ASSISTANT_ALLOW_PRIVATE_ENDPOINTS` | Whether the server may call a Proxmox host at a private address. Where it may not, pasted exports are read instead |

### HLBIPAM

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8081` | HTTP listen port |

### Frontend (Vite build args)

| Variable | Description |
|---|---|
| `VITE_API_URL` | Backend base URL (default: `http://localhost:8080`) |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client ID |
