name: lan-party
title: LAN party
description: Plan a LAN party: tables of seats, circuits, the uplink and DHCP, checked with the gaming report.
---
Use this when the user plans a LAN party or an event with many players.

1. Ask how many players if the user did not say it: ask_user with options such as "Up to 8", "9 to 24", "25 to 64", "More than 64".
2. set_plan with kind "lan_party" and a plan with:
   - uplink: cgnat if known, e.g. {"uplink":{"cgnat":"yes"}}; the venue line's speed goes on the modem (or the device cabled to the Internet node) with update_node, details uplink_down_mbps and uplink_up_mbps;
   - power: mains_voltage and circuits (id, label, breaker_amps);
   - event: date and hours.
3. Tables: add_node type lan_table with details.seats (up to 24), seat_watts (about 350 for a gaming PC with a screen) and details.circuit. About 8 seats fit on one 230 V / 16 A circuit, 4 on 120 V / 15 A: add circuits to the plan to match.
4. Each table takes one cabled uplink to a switch. Add a core switch with enough ports and connect it to the router. Its uplink speed should be at least 1 GbE, 10 GbE for many tables.
5. DHCP: table seats ask for leases; the router's pool grows to fit them. Nothing to set by hand.
6. Game servers for the event go on a host with add_vm and the catalog_service_id of the game (see the game server skill).
7. One propose_changes call, then read gaming_report and fix what it lists before describing the plan.
