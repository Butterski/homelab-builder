name: network-segmentation
title: Network segmentation
description: A firewall as the gateway, a DMZ for exposed services and a separate Wi-Fi for guests and IoT.
---
Use this when the user wants to separate devices, expose services safely, or put IoT on its own network.

1. Read the build. Find the router and what is exposed to the internet.
2. Add a firewall (add_node type firewall) with details.nat_enabled true between the router and the rest. A firewall with NAT is a gateway: devices cabled to its ports get their own subnet.
3. DMZ: put services reachable from the internet (a reverse proxy, a game server) on a host of their own behind the firewall, with details.network_zone "dmz".
4. Guests and IoT: an access_point for guest and IoT devices, connected to the firewall or the switch. Mark IoT devices with details.network_zone as appropriate.
5. VLANs, port roles and port addresses belong to the owner. Never put port_config or vlans in operations. Tell the user to set them in the port settings of the firewall and the switch after applying, and say which VLANs you suggest (for example 10 LAN, 20 IoT, 30 Guests, 40 DMZ).
6. One propose_changes call. Then list the networks and what is in each.
