name: game-server
title: Game server
description: Host a game server for friends: the game from the catalog, players, how it is reached, and what the line allows.
---
Use this when the user wants to host Minecraft, Valheim or another game for others.

1. If the build is not a game server plan, set_plan with kind "game_server". Ask about the internet line if the user did not say it: upload speed and whether the provider uses carrier-grade NAT (cgnat yes, no or unknown). Store cgnat in plan.uplink, e.g. {"uplink":{"cgnat":"yes"}}. The line's speed goes on the modem (or the device cabled to the Internet node) with update_node, details uplink_up_mbps and uplink_down_mbps.
2. Find the game in list_services (category gaming) and add it with add_vm and catalog_service_id on a host: a minipc, server_v2 or nas. Give players. Memory and cores are sized from players unless set.
3. Exposure:
   - lan when only people at home play;
   - port_forward when friends join over the internet and the line has a public address;
   - vpn or relay when the line is behind carrier-grade NAT, or rent a vps (add_node type vps, details.network_zone "cloud") and run the server there.
4. Two servers of the same game on one host or behind one router need different port_offset values.
5. One propose_changes call, then read gaming_report: it lists the port forwards the user must add on the router, the upload remote players need, and whether the host is large enough. Fix what it lists.
