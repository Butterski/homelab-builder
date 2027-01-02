# Virtual networks

Open a project. Point at a host's card, or select it, and press the network sign beside its name (**Virtual network**).

- The canvas shows the VMs and containers from that host.
- Add virtual switches. Drag between ports to make connections.
- Connect switches or VMs to **Physical uplink** to use the host's physical subnet.
- Select a VM to set a requested IPv4 address. Leave the field empty for automatic assignment.
- Select a connection or switch, then use **Delete** to remove it.
- Use **Save and assign IPs** to save immediately. The editor also saves changes automatically.
- Select **Back to project** to return to the physical network.

A VM does not forward traffic. A VM without a path to the uplink has no assigned IP address. The physical host must also have a path to a router. Virtual switches act as bridges. This editor does not configure separate virtual routers or routed subnets.

The first open creates a `vmbr0` switch and connects existing VMs to it. New VMs in an existing virtual network start without a link. Node positions, switch names, and connections are saved with the host. Project copies have their own VM IDs and connections.

## Containers with an address of their own

A Docker container (type *container*) answers on its host's address by default: the host's compose file publishes its ports there. To give it an address of its own on the LAN, open the guest's form and set **Network** to *Own address on the LAN (macvlan)*. The container then takes its planned address from the host's network, publishes no ports on the host, and is reached on that address, in DNS records and traffic checks too. Only a container that is not a game server can be set this way, and only an address mode that holds an address (Auto or Static) makes it macvlan. See [DEPLOYMENT.md](./DEPLOYMENT.md#macvlan-and-its-limits) for what the compose file does with it.

## Hosts with several network ports

A server, NAS, PC, mini PC or single-board computer can have up to 4 network ports and a management port (BMC). Set them under **Network interfaces** in the device's properties; each extra port is a handle on top of the card. The host's own address and its guests are on the network of NIC 1, the uplink. Each other port that has a cable gets an address of its own in the network that cable leads to, and the host does not route between its ports. Bonded ports carry their traffic on the first port of the bond.

## How it is stored

Virtual network data is stored in `nodes.details.virtual_network`. A VM's requested address is stored in `virtual_machines.details.static_ip`. The backend checks that each virtual endpoint belongs to the host. IPAM receives only VMs that can reach the uplink. Invalid requested addresses cause the complete save to fail without changing the saved project.
