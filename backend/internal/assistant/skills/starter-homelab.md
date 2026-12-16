name: starter-homelab
title: Starter homelab
description: Plan a first homelab from scratch: router, switch, one hypervisor and an optional NAS, sized to a budget.
---
Use this when the user starts from an empty or nearly empty build and wants "a homelab".

1. Ask the budget first. Call ask_user with options such as "Under 300", "300 to 800", "800 to 1500", "More than 1500" (in the user's currency if they named one). Stop and wait for the answer.
2. Read the build with get_build (or the outline in the context note). Keep what is already there; add only what is missing.
3. Pick hardware with search_hardware, and recommend_hardware with the services the user named. Prefer catalog items: their hardware_id fills in specs, power draw and price.
4. One propose_changes call with:
   - a router (add_node type router) with ip 192.168.1.1 and details.subnet_mask 255.255.255.0 if the build has no router;
   - a switch (type switch) connected to the router;
   - one hypervisor: add_node type minipc with details.server_profile "hypervisor", connected to the switch;
   - a nas (type nas) connected to the switch, only when the budget allows it or the user asked for storage.
5. Add a first set of services with add_vm and catalog_service_id from list_services: an ad blocker (Pi-hole or AdGuard Home), a dashboard, and what the user asked for. Put them on the hypervisor; storage-heavy ones (media, backups) on the NAS.
6. After the proposal, say in two sentences what it adds and the rough price from price_est.

Do not set addresses on anything but the router; the IP manager assigns them.
