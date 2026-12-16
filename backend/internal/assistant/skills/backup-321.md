name: backup-321
title: 3-2-1 backups
description: Three copies on two media with one offsite: a NAS, a backup server guest and an offsite VPS.
---
Use this when the user asks about backups or losing data.

1. Read the build and list what holds data: guests with disk_gb, a nas, hosts with storage.
2. The rule: three copies of the data, on two kinds of media, one of them offsite.
3. Plan:
   - copy 1 is the data where it lives;
   - copy 2: a nas on the local network (add_node type nas if there is none, connected to the switch) with details.storage at least twice the data;
   - a backup server guest on the NAS or a hypervisor: add_vm with catalog_service_id of Proxmox Backup Server (or a similar service from list_services) and disk_gb sized for the backups;
   - copy 3 offsite: add_node type vps with details.network_zone "cloud", connected to the router with connection_type vpn, running a backup target (for example restic or a second backup server) with disk_gb for the data.
4. Use notes on each backup guest to say what it backs up and how often, for example "Nightly: Nextcloud, Immich, Home Assistant. Keeps 7 daily, 4 weekly."
5. One propose_changes call. Then say where each of the three copies lives.
