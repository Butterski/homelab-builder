name: proxmox-cluster
title: Proxmox cluster
description: Three Proxmox hosts for quorum, a 10 GbE switch for shared storage or Ceph, and a UPS feeding every host.
---
Use this when the user wants high availability, a cluster, or Ceph.

1. Read the build. Count the hosts that already have details.server_profile "hypervisor".
2. A cluster needs three hosts for quorum. Add what is missing: add_node type minipc or server_v2 with details.server_profile "hypervisor", details.cpu, details.ram (at least 32 for Ceph) and details.storage.
3. Add a switch for the cluster network (type switch, details.ports at least 8) and connect every host to it with speed "10 GbE". Connect that switch to the existing switch or the router.
4. Storage: either Ceph on the hosts (say so in the hosts' details.notes and give each host a disk with add_component type disk), or a nas on the 10 GbE switch as shared storage.
5. Power: add a ups (details.capacity_va about 1500, details.outlets at least the number of hosts plus the switch) and connect it to every host and the switch with connection_type power. The cable runs from the ups to the device.
6. One propose_changes call. Then say how the three hosts reach quorum and what happens when one fails.
