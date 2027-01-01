# Backend

Read this after the root `AGENTS.md`. Handlers (`internal/handlers`) parse requests and shape answers; the rules live in `internal/services`. All models are in `internal/models/models.go`, and every table is in `database.Models()`, the list the server and the tests migrate.

`gaming`, `importers`, `inventory`, `netguard`, `preview`, `rack`, `secrets`, `stacks` and `wiring` import nothing else from `internal`. That lets `models`, `services` and `assistant` share them, and lets their rules be tested without a database. Keep them that way.

## Saving a build

Every save of a graph ends in `saveRevisionTx` (`services/build_service.go`). The canvas and proposals reach it through `SaveAndCalculateTx`, a share link directly, and restored versions and gallery copies through `SaveSnapshotTx`, which accepts the rack overlaps an old snapshot already holds. A check that every save needs belongs in `saveRevisionTx`. In one transaction, with the build's row locked, it:

1. compares the revision. An old one gets a 409 with the current build;
2. takes a checkpoint when the last one is old enough (`docs/agents/versions-and-sharing.md`);
3. replaces all devices, cables, guests and components with the submitted graph (`syncGraph`). The ids a client sends for devices, guests and components are kept; cables get new ones;
4. has hlbIPAM assign the addresses (`docs/agents/addresses.md`) and writes the power loads.

- `kind` and `gaming_plan` are optional in `SyncGraphInput`. Left out, they keep their stored value, so a client that does not know them cannot wipe them. A save through a share link never changes them.
- `settings` is not optional. A save without it clears the local domain, traffic rules, backup jobs, IPv6 and the setup progress.
- `PreviewTopology` runs the same steps and rolls back. That is how a proposal is checked without touching the build.
- A save of 1000 devices takes about a third of a second over HTTP. What keeps it there: one batched INSERT per table, one UPDATE for the addresses that changed, one read of the topology per validation that is handed on to every check, and `details` decoded once into `Decoded` instead of unmarshalled by each reader. `scale_bench_test.go` measures it (`docs/agents/testing.md`).

## Stored data

There are no SQL files, and the catalogs are seeded in Go (`SeedCatalog`). `AutoMigrate` adds tables and columns at startup; it does not rename, drop or fill any. A renamed field starts empty, and a new column that may not be null needs a default, or the server does not start on a database with rows.

When a change would leave stored data unreadable or wrong, add a startup step like the ones in `legacy_power_cables.go`, `legacy_address_modes.go` and `classic_racks.go`:

- A second run changes nothing.
- Each changed build gets a new revision, so an open canvas loads it again. `updated_at` stays, because the owner did not edit it.
- When the owner would notice the change, each changed build gets one `UserNotice` that says what happened and why. The What's new dialog drops a kind of notice it does not know, so add the kind there too (`docs/agents/pages.md`).
- Version snapshots (`build_versions.snapshot`) and gallery entries hold old builds too. Decide what happens to them.

## Environment variables

`internal/config/config.go` has most of them with their defaults; `JWT_SECRET` and `IPAM_URL` are read where they are used. What the code does not say at a glance:

- Login is off when `GOOGLE_CLIENT_ID` is empty. Every request then belongs to one local account, which is not an admin (`/api/admin` answers 403), and the server may call private addresses for its users unless `ASSISTANT_ALLOW_PRIVATE_ENDPOINTS` says otherwise. `/mcp` still asks for a token.
- `SECRETS_KEY` (base64 of 32 bytes) encrypts provider keys and Proxmox token secrets. With login on and `GIN_MODE=release`, a missing key does not stop the server: the assistant is off and integrations read only pasted exports. In every other case a generated key is kept in the database.
- A new variable also goes into `docker-compose.yml`, `.env.hosted.example` and the Helm chart (`docs/agents/release.md`).

## Tests

Tests run against a real PostgreSQL. Nothing mocks the database, and each test works in a transaction that is rolled back at the end.

- In `services`: `testTx(t)` for the transaction, `newBuildID(t, tx)` for a build with its user.
- In any other package: `testutil.Tx(t)`, `testutil.User(t, db)` and `testutil.IPAMStub(t)`, the last with `t.Setenv("IPAM_URL", ...)`.
- Provider adapters run against `httptest` servers and the scripted provider `internal/llm/llmtest`, the Proxmox client against `internal/proxmox/pvetest`. No test calls a real service.

## Pitfalls

### Pitfall 1: A device needs a real build

`nodes.build_id` is a foreign key. A test that inserts a device with a random build id fails on `fk_builds_nodes`, so start from `newBuildID(t, tx)`.

### Pitfall 9: Guests vanish without a preload

GORM loads no associations by itself. A query that returns a build uses `preloadGraph`, or its devices come back without guests and the next save deletes them.

### Pitfall 17: AutoMigrate locks tables, and test binaries share a database

`go test ./...` runs the packages outside `services` at the same time against `homelab_builder_pkg_test`. `AutoMigrate` sends `ALTER TABLE ... SET DEFAULT` for every `jsonb` default even when nothing changed, and each one needs an exclusive lock. A binary that migrates while another holds two transactions deadlocks, and the suite hangs instead of failing. `testutil.migrateOnce` migrates only when the models changed, so use `testutil.Tx` and do not call `AutoMigrate` on that database.

### Pitfall 18: Read a topology in a fixed order

Every save deletes and recreates all rows. Whatever depends on the order of devices or cables, the hlbIPAM request above all, reads through `loadTopology`, which orders by `created_at` and then by ids that survive a save. Otherwise saving an unchanged build twice can swap the addresses of two equal devices. `GetByID`, the generators and the export use the same order (`preloadGraph`, `byCreation`, `byEndpoints`), so a file comes out the same each time.

### Pitfall 27: PostgreSQL cannot store NUL

`jsonb` rejects `\u0000` and `text` rejects the byte 0x00, and a model can write either into tool arguments. `Registry.Call` refuses such arguments with a reason the model can read, and `storableJSON` (`assistant_thread_service.go`) strips NUL from what is stored. Without this the reply cannot be stored, and the turn fails after the work was done.

### Pitfall 40: One policy for calling out

The LLM client and the Proxmox client both dial through `internal/netguard`. A new client that calls an address a user typed uses `netguard.DialControl` too, follows no redirects and takes no proxy from the environment. A second copy of the address rules would drift from the first.

### Pitfall 47: A batched insert gives every row the same time

GORM fills `created_at` once per INSERT. Topologies are read back by `created_at` (pitfall 18), so rows written together would come back in id order and the addresses would move. `syncGraph` therefore sets each row's time itself, a microsecond apart (`rowClock`).

### Pitfall 54: A name with a control character is refused

Names end up in YAML, shell comments, nginx, systemd units and OpenTofu files, where a line break could start a line of its own. `validateGraphNames` (`text_safety.go`) refuses control characters in the name of a build, device, guest or component on save; Rename and the change-set engine refuse them too, and the name of a backup job has to be one line. Generators still write names through `oneLine`, and values through the quoting of their format: `composeValue` or `gaming.YAMLQuote` for YAML, `shellWord` or `shellQuote` for a shell, `hclString` for OpenTofu, `routerOSQuote` for MikroTik. YAML quoting does not protect an OpenTofu file, where `${` stays active.
