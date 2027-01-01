# Gaming builds

A build has a kind: `homelab` (the default), `lan_party` or `game_server`. The gaming kinds add a plan (power circuits, the event, what the line allows from outside) and a report. Users read `docs/GAMING.md`.

Sources: `backend/internal/gaming/` (kinds, plan, registry, sizing, report, compose), `services/gaming_service.go`, `topology_gaming.go`; `frontend/src/features/gaming/`, and `features/builder/lib/planner/` for the plan builders behind `/planner`.

- The plan is stored exactly as it was saved. `Plan.Normalize` validates and adds no defaults (pitfall 14).
- The report (`ComputeReport`) is computed on the backend only. Its server checks run for every build; the party checks run for a `lan_party` and for any build with a LAN table. Each issue has a stable `Code`.
- A game server is a guest with `details.game`: `{profile, players, exposure, port_offset}`.
- A `console` is a leaf with one link. A `lan_table` stands for its seats and their switch: it has no address, one cabled uplink, and its seats take DHCP leases. A PC or console drawn on its own counts as one seat.
- `details.circuit` on a powered device names a circuit of the plan.
- The speed of the line is on the WAN device, not in the plan (pitfall 51).

## Change together

| Rule | Backend | Frontend |
|---|---|---|
| Size and ports of a game server | `gaming/sizing.go`, `topology_ops_guests.go` | `features/gaming/lib/sizing.ts` |
| Defaults of a LAN table: switch size, power draw | `topology_gaming.go` | `features/gaming/lib/table.ts` |
| A LAN table has one cabled uplink | `build_service.go`, `topology_ops_connections.go` | `features/builder/lib/connection-rules.ts` |
| What cannot sit in a rack | `rack_validation.go`, `topology_ops_rack.go` | `features/builder/lib/rack/geometry.ts` (`isRackable`) |

The frontend repeats this arithmetic for instant feedback. What the report says always comes from the backend.

## Pitfalls

### Pitfall 20: Game facts come from the registry, not from the database

`Service.Game` is filled from `internal/gaming` in `AfterFind`; the `services` row holds only name, category and requirements. Changing a port or an image is a change in `profiles_data.go`, where a test checks slugs, service ids and port ranges: a port plus the largest offset stays below 65536. Game servers have their own compose file per host (`gaming/compose.go`). The compose files of `deployment/` leave them out and keep their ports free.
