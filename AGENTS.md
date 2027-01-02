# HLBuilder

People draw their home lab on a canvas (devices, cables, racks, guests) and get addresses, power and capacity checks, and deployment files. It runs at hlbldr.com, and others host their own copy from the published images.

`frontend/` is React 19 with React Flow and Zustand, `backend/` is Go with Gin, GORM and PostgreSQL, `hlbipam/` is a small Go service that assigns addresses, and `charts/` is the Helm chart.

This file and the guides below hold what the code does not show: reasons, traps, and rules that live in two places.

## Read before you change

Find your change in the table and read that guide first. To find where a function, a key or a pitfall is explained, run `grep -rn "<name>" AGENTS.md docs/agents backend/AGENTS.md frontend/AGENTS.md`.

| Before you change | Read |
|---|---|
| anything in `backend/` | `backend/AGENTS.md` |
| anything in `frontend/` | `frontend/AGENTS.md`, and `frontend/DESIGN.md` for a screen outside the canvas |
| how a device, guest or network gets its address; `hlbipam/`; sites; IPv6 | `docs/agents/addresses.md` |
| cables, ports, VLANs, extra NICs, power, PoE, the Internet node, storage pools; a new device type | `docs/agents/devices-and-cables.md` |
| racks and the rack view | `docs/agents/racks.md` |
| loading, saving, undo, reviewing a proposal, the camera (`features/builder/store/`) | `docs/agents/builder-store.md` |
| what is drawn on or over the canvas, its cards, and any CSS that reaches it | `docs/agents/canvas.md` |
| how a cable looks and where it runs: lanes, tags, tracing, bends (`features/builder/lib/cables/`) | `docs/agents/cables.md` |
| Polish, where the planners put devices (`features/builder/lib/layout/`) | `docs/agents/layout-engine.md` |
| LLM tools, proposals, the chat, `/mcp`, provider keys | `docs/agents/assistant.md` |
| the inventory, Proxmox, pasted imports, any request to an address a user typed | `docs/agents/inventory-and-imports.md` |
| exported files, the service registry, traffic, backups, readiness, single points of failure | `docs/agents/deployment.md` |
| LAN party and game server builds | `docs/agents/gaming.md` |
| versions, share links, the gallery, link previews | `docs/agents/versions-and-sharing.md` |
| the sidebar, projects page, setup guide, What's new, simple mode | `docs/agents/pages.md` |
| the landing page, prerendering, `frontend/nginx.conf` | `docs/agents/landing-page.md` |
| tests and benchmarks; trying the chat or Proxmox in a browser without an account | `docs/agents/testing.md` |
| a release or the Helm chart | `docs/agents/release.md` |

Some tools start subagents without this file. When you hand work to one, name the guides it needs.

## What the owner wants

- **Finished work.** The project began as an MVP, but it has to work like a production app. Build the whole feature and leave no "todo later" or "for production" notes. Replacing a part is fine when that is faster than repairing it.
- **No migration scripts and no compatibility layers.** Change the models; `AutoMigrate` adds tables and columns at startup. People do have accounts and stored builds, so when a change would leave them unreadable or wrong, convert them once at startup ("Stored data" in `backend/AGENTS.md`). Classic racks are the one old format the app still draws, because the owner asked to keep it.
- **A clean host.** Run tests, builds and tools in Docker, as the commands below do.
- **Real projects stay.** Test databases are disposable. The volume behind `docker-compose.local.yml` holds the owner's own projects, so take that stack down without `-v`.
- **The owner decides about releases.** A push to `master` publishes the images and the chart. Push or tag only when asked.

## Rules that reach everywhere

- **One way to save a build.** Every save of a graph ends in `saveRevisionTx`, which checks the revision, replaces the graph and assigns the addresses in one transaction. On the canvas, `reassignAllIPs` is the only action that saves.
- **A cable has no lasting id.** Every save writes the cables again with new ids. Anything that outlives a save names a cable by its two devices, plus the handles where several cables join the same two.
- **An LLM only proposes.** What a model wants to change in a build becomes a proposal. Only the owner's Apply saves it, or the automatic apply the owner switched on for that build. Settings, address plans, port settings and accessories in racks are for the owner alone: LLM tools may read them, never write them. Operations let unknown keys of `details` through, so a new key that only the owner may set goes into `reservedDetailKeys` (`topology_ops.go`).
- **Many rules exist twice.** The canvas answers at once in TypeScript, and the server decides in Go. The guides list these pairs under "Change together". Change both sides in one commit, or the canvas draws what the server refuses.
- **Results kept in `details` are listed as derived.** The save writes keys such as `dhcp_pool`, `iface_addresses` and `power_load`. A new one goes into three lists: `reservedDetailKeys` (`topology_ops.go`), `derivedDetailKeys` (`topology_diff.go`) and `DERIVED_DETAIL_KEYS` (`builder-store.ts`). If one is missing, a proposal shows a change nobody made, or a removed value stays on the canvas.
- **What identifies the owner stays out of the gallery.** Remove a new detail that says who or where the owner is in `sanitizeForGallery`. Do not remove it in `asSharedView`: an editable link saves the whole graph back, so what is missing from it is deleted from the owner's build (pitfall 19).

## Commands

Run them from the repository root.

```bash
# Backend: start PostgreSQL and hlbIPAM once, then test a package or a single test.
docker compose -f docker-compose.test.yml up -d test-postgres hlbipam
docker run --rm --network homelab-builder_default -v "$PWD/backend:/app" -w /app \
  -v hlb-go-mod:/go/pkg/mod -v hlb-go-build:/root/.cache/go-build \
  -e CGO_ENABLED=0 -e DB_HOST=test-postgres -e IPAM_URL=http://hlbipam:8081 \
  golang:1.25-alpine go test ./internal/services/ -run TestName -count=1

# hlbIPAM, on the Go version of its image. It needs no database.
docker run --rm -v "$PWD/hlbipam:/app" -w /app \
  -v hlb-go-mod:/go/pkg/mod -v hlb-go-build:/root/.cache/go-build golang:1.24-alpine go test ./...

# Frontend: one test file, then types and lint.
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine npx vitest run src/features/builder/lib/path.test.ts
docker run --rm -v "$PWD:/repo" -v hlb-frontend-node-modules:/repo/frontend/node_modules -w /repo/frontend \
  node:22-alpine sh -c "npx tsc -b && npx eslint src/features/builder"
```

- After a change in `hlbipam/`, add `--build` to the first command, or the backend is tested against the old allocator.
- The volume `hlb-frontend-node-modules` holds the packages. Fill it once, and again when `package-lock.json` changes, with `npm ci --legacy-peer-deps` in the same container.
- `make test` runs the backend and frontend suites, and `make test-e2e` builds the stack and runs the browser tests. CI runs all of them, the hlbIPAM tests, lint of everything and a security scan on a push to `master` and on pull requests into it. A push to another branch runs nothing.

## How much to check

Run the tests for what you changed, then the types and the lint of the folders you touched once at the end. Run a full suite once, at the end, when a change reaches across the app: the save path, a shared type, a rule that exists twice. A change to how builds are saved or converted deserves as much checking as it needs, because a mistake there damages people's projects. Measure performance when you change what the canvas draws on every frame, or when you are asked.

Another agent's finding can be wrong. Check it against the code before you act on it.

## Keeping these files right

- Put a new fact in the guide of its area, and here only when every change needs it. A new guide gets a row in the table.
- Write what the code cannot show: a reason, a trap, a limit and why it has that value, a rule that lives in two places. Leave out lists of files, tests, routes and fixed bugs, and what changed since an earlier version. The code and `git log` have those.
- Correct or delete a line your change makes untrue, in the same commit.
- Comments in the code cite pitfalls by number ("pitfall 41"). `grep -rn "Pitfall 41" docs/agents backend/AGENTS.md frontend/AGENTS.md` finds its text. A number is never reused; a missing one is retired.
