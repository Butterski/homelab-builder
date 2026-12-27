package core

import (
	"fmt"
	"net"
	"sort"
	"strings"

	"github.com/Butterski/hlbipam/internal/models"
)

func mergeZones(custom map[string]models.ZoneOverride) map[string]ZoneConfig {
	zones := make(map[string]ZoneConfig)
	for k, v := range DefaultDeviceZones {
		zones[k] = v
	}
	for k, v := range custom {
		zones[k] = ZoneConfig{
			BaseOffset: v.BaseOffset,
			Step:       v.Step,
			CanHostVMs: v.CanHostVMs,
		}
	}
	return zones
}

// modeOf reads an address mode; "" and unknown values are auto.
func modeOf(mode string) string {
	switch mode {
	case models.ModeStatic, models.ModeDHCP, models.ModeNone:
		return mode
	}
	return models.ModeAuto
}

// holdsAddress reports whether a node or guest in this mode gets a fixed
// address. A dhcp or none entity gets none.
func holdsAddress(mode string) bool {
	m := modeOf(mode)
	return m == models.ModeAuto || m == models.ModeStatic
}

// dhcpGuests counts the guests of a node that take a lease from the pool.
func dhcpGuests(node *models.NodeDTO) int {
	count := 0
	for i := range node.VMs {
		if modeOf(node.VMs[i].Mode) == models.ModeDHCP {
			count++
		}
	}
	return count
}

// sharesHostAddress reports whether the guests of this node type answer on
// the address of the node itself: services that run on a router.
func sharesHostAddress(nodeType string) bool {
	return nodeType == "router"
}

type allocationDomain struct {
	nodeIndexes []int
	// gatewayNodes are nodes that are a gateway of this subnet themselves (a
	// router); they take no address here, but their guests live in it.
	gatewayNodes []gatewayNode
	// routers are the indexes of the router entries that share this subnet.
	routers   []int
	allocator *SubnetAllocator
	owners    map[uint32]string
	subnet    string
	// plan is the owner's plan for this subnet; the zero value keeps the
	// defaults.
	plan      models.NetworkPlan
	hostStart int
	hostBlock int
	// mirrored are the interfaces that take their host's host number once
	// every domain is allocated (MirrorOf set, no accepted address).
	mirrored []int
}

type gatewayNode struct {
	index     int
	gatewayIP string
}

func Allocate(req models.AllocateRequest) models.AllocateResponse {
	resp := models.AllocateResponse{
		Conflicts: make([]models.Issue, 0),
		Warnings:  make([]models.Issue, 0),
		Nodes:     make([]models.NodeResult, len(req.Nodes)),
		Routers:   make([]models.RouterResult, len(req.Routers)),
	}
	for i := range req.Nodes {
		resp.Nodes[i] = models.NodeResult{
			ID:   req.Nodes[i].ID,
			Type: req.Nodes[i].Type,
			VMs:  make([]models.VMResult, len(req.Nodes[i].VMs)),
		}
		for j := range req.Nodes[i].VMs {
			resp.Nodes[i].VMs[j].ID = req.Nodes[i].VMs[j].ID
		}
	}

	if len(req.Routers) == 0 {
		resp.Conflicts = append(resp.Conflicts, models.Issue{Message: "topology requires at least one router"})
		return resp
	}

	zones := mergeZones(req.CustomZones)
	part := connectedParts(req)
	routerIndex := make(map[string]int, len(req.Routers))
	routerDomain := make([]string, len(req.Routers))
	domainDHCP := make(map[string]bool)
	// Routers that share a subnet share one plan: the first of them that
	// carries a plan sets it. Reservations of every one of them are taken.
	domainPlan := make(map[string]int)
	globalGateways := make(map[string]string)

	for i := range req.Routers {
		r := &req.Routers[i]
		defaultGateway := fmt.Sprintf("192.168.%d.1", i+1)
		if r.GatewayIP == "" {
			r.GatewayIP = defaultGateway
		} else if !isValidIPv4(r.GatewayIP) {
			resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("invalid gateway IPv4 address %q; using %s", r.GatewayIP, defaultGateway)})
			r.GatewayIP = defaultGateway
		}
		if r.Subnet == "" {
			r.Subnet = r.GatewayIP + "/24"
		}

		network, capacity, mask, err := parseCIDR(r.Subnet)
		gateway := ipToUint32(net.ParseIP(r.GatewayIP))
		if err != nil || capacity <= 1 || gateway <= network || gateway >= network+capacity {
			resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("gateway %s is not a usable address in subnet %s; using its /24", r.GatewayIP, r.Subnet)})
			r.Subnet = r.GatewayIP + "/24"
			network, _, mask, _ = parseCIDR(r.Subnet)
		}

		// Two sites may use the same subnet: routers share one address space
		// only inside one connected part of the topology.
		site := part(r.ID)
		key := fmt.Sprintf("%s|%08x/%08x", site, network, mask)
		routerDomain[i] = key
		domainDHCP[key] = domainDHCP[key] || r.DHCPEnabled
		if _, set := domainPlan[key]; !set && r.Plan != nil {
			domainPlan[key] = i
		}
		routerIndex[r.ID] = i
		resp.Routers[i] = models.RouterResult{ID: r.ID, GatewayIP: r.GatewayIP, Subnet: r.Subnet}

		gatewayKey := site + "|" + r.GatewayIP
		if owner, exists := globalGateways[gatewayKey]; exists {
			resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("gateway IP %s conflicts with %s", r.GatewayIP, owner)})
		} else {
			globalGateways[gatewayKey] = r.ID
		}
	}

	nodeIndex := make(map[string]int, len(req.Nodes))
	adjacency := make(map[string][]string, len(req.Nodes)+len(req.Routers))
	for i := range req.Nodes {
		n := &req.Nodes[i]
		nodeIndex[n.ID] = i
		if _, exists := adjacency[n.ID]; !exists {
			adjacency[n.ID] = nil
		}
		for _, neighbor := range n.Connections {
			adjacency[n.ID] = appendUnique(adjacency[n.ID], neighbor)
			adjacency[neighbor] = appendUnique(adjacency[neighbor], n.ID)
		}
	}

	// The walk passes through every networked node, whatever its address
	// mode: a switch without an address still carries traffic.
	ownerRouter := make(map[string]int, len(req.Nodes))
	for ri := range req.Routers {
		routerID := req.Routers[ri].ID
		seen := map[string]bool{routerID: true}
		queue := []string{routerID}
		for len(queue) > 0 {
			current := queue[0]
			queue = queue[1:]
			for _, neighbor := range adjacency[current] {
				if seen[neighbor] || skipNATBoundary(routerID, current, neighbor) {
					continue
				}
				seen[neighbor] = true
				if _, isRouter := routerIndex[neighbor]; isRouter {
					continue
				}
				idx, isNode := nodeIndex[neighbor]
				if !isNode {
					continue
				}
				if _, owned := ownerRouter[neighbor]; !owned {
					ownerRouter[neighbor] = ri
				}
				if !NonNetworkTypes[req.Nodes[idx].Type] {
					queue = append(queue, neighbor)
				}
			}
		}
	}

	// Lease demand per subnet: devices that exist only as a count on a node,
	// and nodes and guests that take their address from DHCP.
	domainDemand := make(map[string]int)
	for i := range req.Nodes {
		node := &req.Nodes[i]
		ri, reachable := ownerRouter[node.ID]
		if !reachable {
			// A gateway's own guests take their leases from its subnet.
			if gi, isGateway := routerIndex[node.ID]; isGateway {
				domainDemand[routerDomain[gi]] += dhcpGuests(node)
			}
			continue
		}
		key := routerDomain[ri]
		if node.DHCPClients > 0 {
			domainDemand[key] += node.DHCPClients
		}
		if NonNetworkTypes[node.Type] {
			continue
		}
		if modeOf(node.Mode) == models.ModeDHCP {
			domainDemand[key]++
		}
		domainDemand[key] += dhcpGuests(node)
	}

	domainByKey := make(map[string]*allocationDomain)
	domainOrder := make([]string, 0, len(req.Routers))
	for ri := range req.Routers {
		key := routerDomain[ri]
		domain, exists := domainByKey[key]
		if !exists {
			r := req.Routers[ri]
			sa := NewSubnetAllocator(r.Subnet, r.GatewayIP, domainDHCP[key], domainDemand[key])
			domain = &allocationDomain{
				allocator: sa,
				owners: map[uint32]string{
					sa.Network:               "network address",
					sa.Network + sa.Capacity: "broadcast address",
				},
				subnet: r.Subnet,
			}
			domainByKey[key] = domain
			domainOrder = append(domainOrder, key)

			customPool := false
			if pi, hasPlan := domainPlan[key]; hasPlan {
				planRouter := req.Routers[pi]
				domain.plan = *planRouter.Plan
				if domainDHCP[key] {
					if problem := applyDHCPRange(sa, domain.plan, planRouter.GatewayIP, r.Subnet); problem != "" {
						resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: planRouter.ID, Message: problem})
					} else {
						customPool = domain.plan.DHCPStart != ""
					}
				}
			}

			demand := domainDemand[key]
			switch {
			case demand > 0 && sa.DHCPStart == 0:
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("%s an address from DHCP, but DHCP is off on this network", devicesExpect(demand))})
			case demand > sa.DHCPPoolSize() && customPool:
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("the DHCP pool holds %d addresses but %s one; widen the DHCP range", sa.DHCPPoolSize(), devicesExpect(demand))})
			case demand > sa.DHCPPoolSize():
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: r.ID, Message: fmt.Sprintf("the DHCP pool holds %d addresses but %s one; use a larger subnet such as 255.255.254.0", sa.DHCPPoolSize(), devicesExpect(demand))})
			}
		}
		domain.routers = append(domain.routers, ri)
		if sa := domain.allocator; sa.DHCPStart != 0 {
			resp.Routers[ri].DHCPStart = sa.FormatIP(sa.DHCPStart)
			resp.Routers[ri].DHCPEnd = sa.FormatIP(sa.DHCPEnd)
			resp.Routers[ri].DHCPSize = sa.DHCPPoolSize()
		}
		resp.Routers[ri].DHCPClients = domainDemand[key]
		gateway := ipToUint32(net.ParseIP(req.Routers[ri].GatewayIP))
		if previous, exists := domain.owners[gateway]; exists {
			resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: req.Routers[ri].ID, Message: fmt.Sprintf("gateway IP %s conflicts with %s", req.Routers[ri].GatewayIP, previous)})
		} else {
			domain.allocator.Used[gateway] = true
			domain.owners[gateway] = req.Routers[ri].ID
		}
	}

	// Reservations are taken before any address of a device or guest.
	for _, key := range domainOrder {
		domain := domainByKey[key]
		for _, ri := range domain.routers {
			if plan := req.Routers[ri].Plan; plan != nil {
				reserveAddresses(domain, req.Routers[ri].ID, plan.Reservations, &resp)
			}
		}
	}

	for i := range req.Nodes {
		node := &req.Nodes[i]
		if gi, isGateway := routerIndex[node.ID]; isGateway {
			resp.Nodes[i].RouterID = node.ID
			domain := domainByKey[routerDomain[gi]]
			domain.gatewayNodes = append(domain.gatewayNodes, gatewayNode{index: i, gatewayIP: req.Routers[gi].GatewayIP})
			continue
		}
		ri, reachable := ownerRouter[node.ID]
		if !reachable {
			if node.Type != "router" && !NonNetworkTypes[node.Type] {
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: node.ID, Message: "node is not reachable from a router"})
			}
			continue
		}
		resp.Nodes[i].RouterID = req.Routers[ri].ID
		domainByKey[routerDomain[ri]].nodeIndexes = append(domainByKey[routerDomain[ri]].nodeIndexes, i)
	}

	for _, key := range domainOrder {
		allocateDomain(domainByKey[key], req.Nodes, zones, &resp)
	}

	// A host's second interface takes the host number of the host's own
	// address in its subnet when it is free, else an address of its zone.
	hostDomain := func(id string) *allocationDomain {
		if ri, ok := ownerRouter[id]; ok {
			return domainByKey[routerDomain[ri]]
		}
		return nil
	}
	for _, key := range domainOrder {
		domain := domainByKey[key]
		for _, idx := range domain.mirrored {
			node := &req.Nodes[idx]
			result := &resp.Nodes[idx]
			if hi, ok := nodeIndex[node.MirrorOf]; ok {
				own := hostDomain(node.MirrorOf)
				hostIP := ipToUint32(net.ParseIP(resp.Nodes[hi].AssignedIP))
				if own != nil && hostIP > own.allocator.Network {
					ip := domain.allocator.Network + (hostIP - own.allocator.Network)
					if domain.allocator.IsAvailable(ip) {
						domain.allocator.Used[ip] = true
						domain.owners[ip] = node.ID
						result.AssignedIP = domain.allocator.FormatIP(ip)
						continue
					}
				}
			}
			domain.allocateInfra(node, result, GetZone(node.Type, zones), &resp)
		}
	}

	for ri := range req.Routers {
		domain := domainByKey[routerDomain[ri]]
		resp.Routers[ri].Capacity = domain.capacity()
		resp.Routers[ri].Assigned = domain.assigned()
		resp.Routers[ri].HostStart = domain.hostStart
		resp.Routers[ri].HostBlock = domain.hostBlock
	}

	return resp
}

func allocateDomain(domain *allocationDomain, nodes []models.NodeDTO, zones map[string]ZoneConfig, resp *models.AllocateResponse) {
	sa := domain.allocator
	hostCount := 0
	for _, idx := range domain.nodeIndexes {
		node := &nodes[idx]
		if !NonNetworkTypes[node.Type] && holdsAddress(node.Mode) && GetZone(node.Type, zones).CanHostVMs {
			hostCount++
		}
	}

	dhcpReserved := uint32(0)
	if sa.DHCPStart != 0 {
		dhcpReserved = sa.DHCPEnd - sa.DHCPStart + 1
	}
	dynamicStep := CalculateDynamicStep(hostCount, sa.Capacity, dhcpReserved)
	if domain.plan.HostBlock > 0 {
		dynamicStep = domain.plan.HostBlock
	}
	domain.hostBlock = dynamicStep
	domainZones := make(map[string]ZoneConfig, len(zones))
	for kind, zone := range zones {
		if zone.CanHostVMs {
			zone.Step = dynamicStep
		}
		domainZones[kind] = zone
	}

	acceptedExisting := make(map[string]uint32)
	for _, idx := range domain.nodeIndexes {
		node := &nodes[idx]
		if NonNetworkTypes[node.Type] {
			continue
		}
		if holdsAddress(node.Mode) {
			preReserveExisting(node.ID, node.ExistingIP, sa, domain.owners, acceptedExisting, resp)
		}
		for i := range node.VMs {
			if guestKeepsExisting(node.Type, node.VMs[i].Mode) {
				preReserveExisting(node.VMs[i].ID, node.VMs[i].ExistingIP, sa, domain.owners, acceptedExisting, resp)
			}
		}
	}
	for _, gw := range domain.gatewayNodes {
		node := &nodes[gw.index]
		for i := range node.VMs {
			if modeOf(node.VMs[i].Mode) == models.ModeStatic {
				preReserveExisting(node.VMs[i].ID, node.VMs[i].ExistingIP, sa, domain.owners, acceptedExisting, resp)
			}
		}
		shareHostAddress(sa, node, &resp.Nodes[gw.index], acceptedExisting, gw.gatewayIP)
	}

	infra := make([]int, 0)
	hostByType := make(map[string][]int)
	// Compute hosts without an address of their own have no block.
	var blockless []int
	for _, idx := range domain.nodeIndexes {
		node := &nodes[idx]
		if NonNetworkTypes[node.Type] {
			continue
		}
		if node.MirrorOf != "" && holdsAddress(node.Mode) {
			if _, accepted := acceptedExisting[node.ID]; !accepted {
				domain.mirrored = append(domain.mirrored, idx)
				continue
			}
		}
		zone := GetZone(node.Type, domainZones)
		if zone.CanHostVMs {
			if holdsAddress(node.Mode) {
				hostByType[node.Type] = append(hostByType[node.Type], idx)
			} else {
				blockless = append(blockless, idx)
			}
		} else {
			infra = append(infra, idx)
			if len(node.VMs) > 0 && !sharesHostAddress(node.Type) {
				resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: node.ID, Message: fmt.Sprintf("%s nodes cannot host virtual machines or services", node.Type)})
			}
		}
	}

	for _, idx := range infra {
		node := &nodes[idx]
		result := &resp.Nodes[idx]
		if holdsAddress(node.Mode) {
			if ip, ok := acceptedExisting[node.ID]; ok {
				result.AssignedIP = sa.FormatIP(ip)
			} else {
				domain.allocateInfra(node, result, GetZone(node.Type, domainZones), resp)
			}
		}
		if sharesHostAddress(node.Type) {
			shareHostAddress(sa, node, result, acceptedExisting, result.AssignedIP)
		}
	}

	orderedTypes := append([]string(nil), VMHostTypeOrder...)
	known := make(map[string]bool, len(orderedTypes))
	for _, kind := range orderedTypes {
		known[kind] = true
	}
	var extraTypes []string
	for kind := range hostByType {
		if !known[kind] {
			extraTypes = append(extraTypes, kind)
		}
	}
	sort.Strings(extraTypes)
	orderedTypes = append(orderedTypes, extraTypes...)

	nextOffset := VMHostStartOffset
	if domain.plan.HostStart > 0 {
		nextOffset = domain.plan.HostStart
	}
	if sa.IsDHCPReserved(sa.Network + uint32(nextOffset)) {
		nextOffset = int(sa.DHCPEnd-sa.Network) + 1
	}
	domain.hostStart = nextOffset

	for _, kind := range orderedTypes {
		zone := GetZone(kind, domainZones)
		for _, idx := range hostByType[kind] {
			node := &nodes[idx]
			result := &resp.Nodes[idx]
			hostIP, hasExisting := acceptedExisting[node.ID]
			if !hasExisting {
				hostIP = sa.AllocateSlot(nextOffset)
				if hostIP == 0 {
					resp.Warnings = append(resp.Warnings, models.Issue{NodeID: node.ID, Message: fmt.Sprintf("subnet exhausted for VM host type %q", node.Type)})
					continue
				}
				sa.Used[hostIP] = true
				domain.owners[hostIP] = node.ID
			}
			result.AssignedIP = sa.FormatIP(hostIP)

			blockEnd := hostIP + uint32(zone.Step) - 1
			lastUsable := sa.Network + sa.Capacity - 1
			if blockEnd > lastUsable || blockEnd < hostIP {
				blockEnd = lastUsable
			}
			for vi := range node.VMs {
				vm := &node.VMs[vi]
				if !holdsAddress(vm.Mode) {
					continue
				}
				if ip, ok := acceptedExisting[vm.ID]; ok {
					result.VMs[vi].AssignedIP = sa.FormatIP(ip)
					continue
				}
				vmIP := allocateInRange(sa, hostIP+1, blockEnd)
				if vmIP == 0 {
					resp.Warnings = append(resp.Warnings, models.Issue{NodeID: vm.ID, Message: fmt.Sprintf("IP block for host %s is exhausted", node.ID)})
					continue
				}
				sa.Used[vmIP] = true
				domain.owners[vmIP] = vm.ID
				result.VMs[vi].AssignedIP = sa.FormatIP(vmIP)
			}
			for ip := hostIP + 1; ip <= blockEnd && ip > hostIP; ip++ {
				if !sa.IsDHCPReserved(ip) {
					sa.Used[ip] = true
				}
			}
			offset := int(hostIP-sa.Network) + zone.Step
			if offset > nextOffset {
				nextOffset = offset
			}
		}
	}

	// Guests of a host without an address take the next free addresses
	// after the host blocks.
	for _, idx := range blockless {
		node := &nodes[idx]
		result := &resp.Nodes[idx]
		for vi := range node.VMs {
			vm := &node.VMs[vi]
			if !holdsAddress(vm.Mode) {
				continue
			}
			if ip, ok := acceptedExisting[vm.ID]; ok {
				result.VMs[vi].AssignedIP = sa.FormatIP(ip)
				continue
			}
			vmIP := sa.AllocateSlot(nextOffset)
			if vmIP == 0 {
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: vm.ID, Message: fmt.Sprintf("subnet exhausted for a guest of host %s", node.ID)})
				continue
			}
			sa.Used[vmIP] = true
			domain.owners[vmIP] = vm.ID
			result.VMs[vi].AssignedIP = sa.FormatIP(vmIP)
		}
	}
}

// allocateInfra gives an infrastructure node its address: the first free one
// of the owner's range for its type, else the search from its zone offset.
func (d *allocationDomain) allocateInfra(node *models.NodeDTO, result *models.NodeResult, zone ZoneConfig, resp *models.AllocateResponse) {
	sa := d.allocator
	var ip uint32
	if r, ok := d.plan.Ranges[node.Type]; ok && r.Start >= 1 && (r.End == 0 || r.End >= r.Start) {
		if r.End == 0 {
			ip = sa.AllocateSlot(r.Start)
		} else if ip = allocateInRange(sa, sa.Network+uint32(r.Start), sa.Network+uint32(r.End)); ip == 0 {
			if ip = sa.AllocateSlot(r.Start); ip != 0 {
				resp.Warnings = append(resp.Warnings, models.Issue{NodeID: node.ID, Message: fmt.Sprintf("%s range of %s is full; an address outside it was used", node.Type, d.subnet)})
			}
		}
	} else {
		ip = sa.AllocateSlot(zone.BaseOffset)
	}
	if ip == 0 {
		resp.Warnings = append(resp.Warnings, models.Issue{NodeID: node.ID, Message: fmt.Sprintf("subnet exhausted for infrastructure type %q", node.Type)})
		return
	}
	sa.Used[ip] = true
	d.owners[ip] = node.ID
	result.AssignedIP = sa.FormatIP(ip)
}

// capacity is the number of usable host addresses of the subnet.
func (d *allocationDomain) capacity() int {
	if d.allocator.Capacity <= 1 {
		return 0
	}
	return int(d.allocator.Capacity) - 1
}

// assigned counts the usable addresses that have an owner: gateways,
// reservations, devices and guests.
func (d *allocationDomain) assigned() int {
	count := 0
	for ip := range d.owners {
		if d.allocator.IsUsable(ip) {
			count++
		}
	}
	return count
}

// guestKeepsExisting reports whether a guest's existing address is kept. A
// guest of a router keeps one only when the owner fixed it; otherwise it
// shares the router's address.
func guestKeepsExisting(hostType, mode string) bool {
	if sharesHostAddress(hostType) {
		return modeOf(mode) == models.ModeStatic
	}
	return holdsAddress(mode)
}

// shareHostAddress places the guests of a router: they answer on the
// router's address unless the owner fixed one of their own. DHCP and none
// guests get no address.
func shareHostAddress(sa *SubnetAllocator, node *models.NodeDTO, result *models.NodeResult, accepted map[string]uint32, hostIP string) {
	for vi := range node.VMs {
		vm := &node.VMs[vi]
		if !holdsAddress(vm.Mode) {
			continue
		}
		if ip, ok := accepted[vm.ID]; ok {
			result.VMs[vi].AssignedIP = sa.FormatIP(ip)
			continue
		}
		result.VMs[vi].AssignedIP = hostIP
	}
}

// applyDHCPRange replaces the computed pool with the owner's range. It
// returns why the range was refused, or "" when it was applied or not set.
func applyDHCPRange(sa *SubnetAllocator, plan models.NetworkPlan, gatewayIP, subnet string) string {
	if plan.DHCPStart == "" && plan.DHCPEnd == "" {
		return ""
	}
	const fallback = "; the computed pool is used"
	if plan.DHCPStart == "" || plan.DHCPEnd == "" {
		return "the DHCP range needs both a start and an end" + fallback
	}
	if !isValidIPv4(plan.DHCPStart) || !isValidIPv4(plan.DHCPEnd) {
		return fmt.Sprintf("DHCP range %s - %s is not a pair of IPv4 addresses%s", plan.DHCPStart, plan.DHCPEnd, fallback)
	}
	start := ipToUint32(net.ParseIP(plan.DHCPStart))
	end := ipToUint32(net.ParseIP(plan.DHCPEnd))
	gateway := ipToUint32(net.ParseIP(gatewayIP))
	switch {
	case !sa.IsUsable(start) || !sa.IsUsable(end):
		return fmt.Sprintf("DHCP range %s - %s is not inside subnet %s%s", plan.DHCPStart, plan.DHCPEnd, subnet, fallback)
	case start > end:
		return fmt.Sprintf("DHCP range %s - %s starts after it ends%s", plan.DHCPStart, plan.DHCPEnd, fallback)
	case gateway >= start && gateway <= end:
		return fmt.Sprintf("DHCP range %s - %s includes the gateway %s%s", plan.DHCPStart, plan.DHCPEnd, gatewayIP, fallback)
	}
	sa.DHCPStart = start
	sa.DHCPEnd = end
	return ""
}

// reserveAddresses takes the owner's reservations of one router. A
// reservation that cannot be kept is a conflict on the router.
func reserveAddresses(domain *allocationDomain, routerID string, reservations []models.Reservation, resp *models.AllocateResponse) {
	sa := domain.allocator
	for _, reservation := range reservations {
		owner := "reservation"
		if label := strings.TrimSpace(reservation.Label); label != "" {
			owner = fmt.Sprintf("reservation %q", label)
		}
		problem := ""
		ip := ipToUint32(net.ParseIP(reservation.IP))
		switch previous, used := domain.owners[ip]; {
		case !isValidIPv4(reservation.IP):
			problem = fmt.Sprintf("%s: invalid IPv4 address %q", owner, reservation.IP)
		case !sa.IsUsable(ip):
			problem = fmt.Sprintf("%s: IP %s is outside subnet %s", owner, reservation.IP, domain.subnet)
		case sa.IsDHCPReserved(ip):
			problem = fmt.Sprintf("%s: IP %s is inside the DHCP pool", owner, reservation.IP)
		case used || sa.Used[ip]:
			if previous == "" {
				previous = "another reservation"
			}
			problem = fmt.Sprintf("%s: IP %s conflicts with %s", owner, reservation.IP, previous)
		}
		if problem != "" {
			resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: routerID, Message: problem})
			continue
		}
		sa.Used[ip] = true
		domain.owners[ip] = owner
	}
}

func preReserveExisting(entityID, value string, sa *SubnetAllocator, owners map[uint32]string, accepted map[string]uint32, resp *models.AllocateResponse) {
	if value == "" {
		return
	}
	if !isValidIPv4(value) {
		resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: entityID, Message: fmt.Sprintf("invalid IPv4 address %q; a safe address was assigned instead", value)})
		return
	}
	ip := ipToUint32(net.ParseIP(value))
	if !sa.IsUsable(ip) {
		resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: entityID, Message: fmt.Sprintf("IP %s is outside the assigned subnet; a safe address was assigned instead", value)})
		return
	}
	if sa.IsDHCPReserved(ip) {
		resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: entityID, Message: fmt.Sprintf("IP %s is inside the DHCP pool; a safe address was assigned instead", value)})
		return
	}
	if owner, used := owners[ip]; used || sa.Used[ip] {
		if owner == "" {
			owner = "another reservation"
		}
		resp.Conflicts = append(resp.Conflicts, models.Issue{NodeID: entityID, Message: fmt.Sprintf("IP %s conflicts with %s; a safe address was assigned instead", value, owner)})
		return
	}
	sa.Used[ip] = true
	owners[ip] = entityID
	accepted[entityID] = ip
}

func allocateInRange(sa *SubnetAllocator, start, end uint32) uint32 {
	if start <= sa.Network {
		start = sa.Network + 1
	}
	if sa.Capacity <= 1 {
		return 0
	}
	lastUsable := sa.Network + sa.Capacity - 1
	if end > lastUsable {
		end = lastUsable
	}
	for ip := start; ip <= end && ip >= start; ip++ {
		if sa.IsAvailable(ip) {
			return ip
		}
	}
	return 0
}

func appendUnique(values []string, value string) []string {
	for _, existing := range values {
		if existing == value {
			return values
		}
	}
	return append(values, value)
}

// connectedParts returns the connected part of the topology an id belongs to.
// A connection joins its two ends unless one of them is a non-network device
// (the Internet node ends every walk, so two sites behind it stay apart), and
// a synthetic id ("<node>:lan", "<node>:eth2", "<host>:nic-1") belongs with
// its node.
func connectedParts(req models.AllocateRequest) func(id string) string {
	parent := make(map[string]string)
	var find func(id string) string
	find = func(id string) string {
		p, ok := parent[id]
		if !ok || p == id {
			return id
		}
		root := find(p)
		parent[id] = root
		return root
	}
	union := func(a, b string) {
		ra, rb := find(a), find(b)
		if ra != rb {
			parent[rb] = ra
		}
	}
	nonNetwork := make(map[string]bool)
	for i := range req.Nodes {
		if NonNetworkTypes[req.Nodes[i].Type] {
			nonNetwork[req.Nodes[i].ID] = true
		}
	}
	known := make(map[string]bool, len(req.Nodes)+len(req.Routers))
	for i := range req.Routers {
		known[req.Routers[i].ID] = true
	}
	for i := range req.Nodes {
		n := &req.Nodes[i]
		known[n.ID] = true
		if nonNetwork[n.ID] {
			continue
		}
		for _, neighbor := range n.Connections {
			known[neighbor] = true
			if !nonNetwork[neighbor] {
				union(n.ID, neighbor)
			}
		}
	}
	for id := range known {
		if base, _, synthetic := strings.Cut(id, ":"); synthetic && known[base] && !nonNetwork[base] {
			union(base, id)
		}
	}
	return find
}

// skipNATBoundary keeps a synthetic gateway ("<node>:lan", "<node>:eth2")
// from walking back into the node that owns it, so the owner's own address
// stays in its upstream subnet.
func skipNATBoundary(routerID, current, neighbor string) bool {
	base, _, ok := strings.Cut(routerID, ":")
	return ok && current == routerID && neighbor == base
}

// devicesExpect is "1 device expects" or "<n> devices expect".
func devicesExpect(n int) string {
	if n == 1 {
		return "1 device expects"
	}
	return fmt.Sprintf("%d devices expect", n)
}
