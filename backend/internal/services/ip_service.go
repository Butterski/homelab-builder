package services

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// IPService proxies IP calculation requests to the hlbIPAM microservice
// and persists results back into the database.
type IPService struct {
	db      *gorm.DB
	client  *http.Client
	ipamURL string
}

func NewIPService(db *gorm.DB) *IPService {
	url := os.Getenv("IPAM_URL")
	if url == "" {
		url = "http://localhost:8081"
	}
	return &IPService{
		db:      db,
		client:  &http.Client{Timeout: 10 * time.Second},
		ipamURL: url,
	}
}

// ── hlbIPAM request/response DTOs ──────────────────────────────────────────

type ipamRouter struct {
	ID          string       `json:"id"`
	GatewayIP   string       `json:"gateway_ip,omitempty"`
	Subnet      string       `json:"subnet,omitempty"`
	DHCPEnabled bool         `json:"dhcp_enabled,omitempty"`
	Plan        *NetworkPlan `json:"plan,omitempty"`
}

type ipamVM struct {
	ID         string `json:"id"`
	ExistingIP string `json:"existing_ip,omitempty"`
	Mode       string `json:"mode,omitempty"`
}

type ipamNode struct {
	ID          string   `json:"id"`
	Type        string   `json:"type"`
	Connections []string `json:"connections"`
	ExistingIP  string   `json:"existing_ip,omitempty"`
	Mode        string   `json:"mode,omitempty"`
	VMs         []ipamVM `json:"vms,omitempty"`
	// DHCPClients is the number of leases this node needs for devices that are
	// not on the canvas: seats at a LAN table, Wi-Fi clients on an access point.
	DHCPClients int `json:"dhcp_clients,omitempty"`
	// MirrorOf is the host of an extra NIC: the NIC takes the host's host
	// number in its own network when that address is free.
	MirrorOf string `json:"mirror_of,omitempty"`
}

type ipamRequest struct {
	Routers []ipamRouter `json:"routers"`
	Nodes   []ipamNode   `json:"nodes"`
}

type ipamVMResult struct {
	ID         string `json:"id"`
	AssignedIP string `json:"assigned_ip"`
}

type ipamNodeResult struct {
	ID         string         `json:"id"`
	Type       string         `json:"type"`
	AssignedIP string         `json:"assigned_ip"`
	VMs        []ipamVMResult `json:"vms,omitempty"`
	// RouterID is the network the node belongs to; empty when unreachable.
	RouterID string `json:"router_id,omitempty"`
}

type ipamRouterResult struct {
	ID          string `json:"id"`
	GatewayIP   string `json:"gateway_ip"`
	Subnet      string `json:"subnet"`
	DHCPStart   string `json:"dhcp_start,omitempty"`
	DHCPEnd     string `json:"dhcp_end,omitempty"`
	DHCPSize    int    `json:"dhcp_size,omitempty"`
	DHCPClients int    `json:"dhcp_clients,omitempty"`
	// Capacity is the number of usable host addresses of the subnet; Assigned
	// the fixed ones taken. HostStart and HostBlock are the values used.
	Capacity  int `json:"capacity"`
	Assigned  int `json:"assigned"`
	HostStart int `json:"host_start"`
	HostBlock int `json:"host_block"`
}

// withDHCPPool writes the address pool hlbIPAM carved for a gateway into its
// details, or removes a stale one when the gateway hands out no leases.
func withDHCPPool(raw json.RawMessage, pool *ipamRouterResult) (json.RawMessage, error) {
	details := map[string]any{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &details); err != nil || details == nil {
			return raw, nil // details that are not an object are left alone
		}
	}
	_, had := details["dhcp_pool"]
	// With DHCP off there is no pool, but devices may still expect a lease:
	// that count is kept so the gaming report can say so.
	if entry := dhcpPoolOf(pool); entry == nil {
		if !had {
			return raw, nil
		}
		delete(details, "dhcp_pool")
	} else {
		details["dhcp_pool"] = entry
	}
	return json.Marshal(details)
}

// dhcpPoolOf is the dhcp_pool entry for a gateway, nil when it hands out no
// leases and no device expects one.
func dhcpPoolOf(pool *ipamRouterResult) map[string]any {
	if pool == nil || (pool.DHCPStart == "" && pool.DHCPClients == 0) {
		return nil
	}
	return map[string]any{
		"start":   pool.DHCPStart,
		"end":     pool.DHCPEnd,
		"size":    pool.DHCPSize,
		"clients": pool.DHCPClients,
	}
}

// withPortNetworks writes the subnets hlbIPAM confirmed for the ports of a
// router or firewall into its details, or removes a stale entry.
func withPortNetworks(raw json.RawMessage, networks map[string]any) (json.RawMessage, error) {
	details := map[string]any{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &details); err != nil || details == nil {
			return raw, nil
		}
	}
	if len(networks) == 0 {
		if _, had := details["port_networks"]; !had {
			return raw, nil
		}
		delete(details, "port_networks")
	} else {
		details["port_networks"] = networks
	}
	return json.Marshal(details)
}

// interfaceAddresses groups the addresses hlbIPAM gave the extra interfaces
// of hosts ("<host>:nic-1", "<host>:bmc") by host and handle, each with the
// network it is in. They are never a node's own address.
func interfaceAddresses(result *ipamResponse) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, nr := range result.Nodes {
		host, handle, ok := strings.Cut(nr.ID, ":")
		if !ok || nr.AssignedIP == "" || !isSecondaryHandle(handle) {
			continue
		}
		if out[host] == nil {
			out[host] = map[string]any{}
		}
		out[host][handle] = map[string]any{"ip": nr.AssignedIP, "network_id": nr.RouterID}
	}
	return out
}

// withInterfaceAddresses writes details.iface_addresses of a host, or removes
// a stale entry when no extra interface has an address.
func withInterfaceAddresses(raw json.RawMessage, addresses map[string]any) (json.RawMessage, error) {
	details := map[string]any{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &details); err != nil || details == nil {
			return raw, nil
		}
	}
	if len(addresses) == 0 {
		if _, had := details["iface_addresses"]; !had {
			return raw, nil
		}
		delete(details, "iface_addresses")
	} else {
		details["iface_addresses"] = addresses
	}
	return json.Marshal(details)
}

// nodeDHCPClients reads the lease demand of a stored node.
func nodeDHCPClients(node models.Node) int {
	details := readNodeDetails(node)
	return dhcpClientsOf(node.Type, details)
}

type ipamResponse struct {
	Routers   []ipamRouterResult `json:"routers"`
	Nodes     []ipamNodeResult   `json:"nodes"`
	Conflicts []validationIssue  `json:"conflicts"`
	Warnings  []validationIssue  `json:"warnings"`
}

// assignedAddresses indexes the addresses hlbIPAM handed out to nodes and to
// guests; an empty answer is no address.
func assignedAddresses(result *ipamResponse) (nodes, guests map[string]string) {
	nodes = make(map[string]string, len(result.Nodes))
	guests = make(map[string]string)
	for _, nr := range result.Nodes {
		if nr.AssignedIP != "" {
			nodes[nr.ID] = nr.AssignedIP
		}
		for _, vmr := range nr.VMs {
			if vmr.AssignedIP != "" {
				guests[vmr.ID] = vmr.AssignedIP
			}
		}
	}
	return nodes, guests
}

// gatewayAddresses maps each gateway hlbIPAM confirmed, except router and
// firewall ports, to its address.
func gatewayAddresses(plan ipamPlan, result *ipamResponse) map[string]string {
	out := make(map[string]string, len(result.Routers))
	for _, rr := range result.Routers {
		if _, isPort := plan.portByRouterID[rr.ID]; isPort || rr.GatewayIP == "" {
			continue
		}
		out[rr.ID] = rr.GatewayIP
	}
	return out
}

// addressAfter is the address a save stores for a node once hlbIPAM
// answered: what it assigned, or the gateway address of a router. A static
// address hlbIPAM gave nothing for stays; any other device without an answer
// has no address.
func (p ipamPlan) addressAfter(n models.Node, ipByID, gatewayIPByID map[string]string) string {
	nid := n.ID.String()
	address := n.IP
	if ip, ok := ipByID[nid]; ok {
		address = ip
	} else if !nonNetworkTypes[n.Type] && !p.realGatewayIDs[nid] && p.detailsByID[nid].mode() != addressModeStatic {
		address = ""
	}
	if ip, ok := gatewayIPByID[nid]; ok {
		address = ip
	}
	return address
}

// ─── Non-network types that don't receive IPs ───────────────────────────────

var nonNetworkTypes = map[string]bool{
	"disk": true, "gpu": true, "cpu": true, "hba": true, "pcie": true, "pdu": true, "power_outlet": true, "ups": true, "rack": true,
	// A LAN table has no address of its own: its seats take leases from the pool.
	nodeTypeLANTable: true,
	// The Internet node is the outside world and ends every walk.
	nodeTypeInternet: true,
}

func ipInGatewaySubnet(ipValue string, gatewayValue string, maskValue string) bool {
	ip := net.ParseIP(ipValue).To4()
	gateway := net.ParseIP(gatewayValue).To4()
	if ip == nil || gateway == nil {
		return false
	}

	if maskValue == "" {
		maskValue = "255.255.255.0"
	}

	var mask net.IPMask
	if strings.Contains(maskValue, ".") {
		maskIP := net.ParseIP(maskValue).To4()
		if maskIP == nil {
			return false
		}
		mask = net.IPMask(maskIP)
	} else {
		_, subnet, err := net.ParseCIDR(gatewayValue + "/" + maskValue)
		if err != nil {
			return false
		}
		mask = subnet.Mask
	}

	return (&net.IPNet{IP: gateway.Mask(mask), Mask: mask}).Contains(ip)
}

// loadTopology reads a build's nodes, guests and edges in the order they were
// saved. hlbIPAM hands out addresses in the order it is given the devices, so
// an unordered read would let two devices of the same type swap addresses
// between saves whenever the database returns the rows differently.
func loadTopology(db *gorm.DB, buildID uuid.UUID) ([]models.Node, []models.Edge, error) {
	return queryTopology(db, buildID, false)
}

// queryTopology is loadTopology, with each node's internal components too
// when components is set.
func queryTopology(db *gorm.DB, buildID uuid.UUID, components bool) ([]models.Node, []models.Edge, error) {
	var nodes []models.Node
	query := db.Preload("VirtualMachines", byCreation)
	if components {
		query = query.Preload("InternalComponents", byCreation)
	}
	err := byCreation(query.Where("build_id = ?", buildID)).Find(&nodes).Error
	if err != nil {
		return nil, nil, err
	}
	var edges []models.Edge
	err = byEndpoints(db.Where("build_id = ?", buildID)).Find(&edges).Error
	if err != nil {
		return nil, nil, err
	}
	return nodes, edges, nil
}

// networkDetails are the node settings that shape address allocation.
type networkDetails struct {
	DHCPEnabled    bool   `json:"dhcp_enabled"`
	AddressMode    string `json:"address_mode"`
	SubnetMask     string `json:"subnet_mask"`
	NATEnabled     bool   `json:"nat_enabled"`
	RoutingEnabled bool   `json:"routing_enabled"`
	NetworkZone    string `json:"network_zone"`
	PublicIP       string `json:"public_ip"`
	LANGatewayIP   string `json:"lan_gateway_ip"`
	LANSubnet      string `json:"lan_subnet"`
	// AddressPlan is read entry by entry, so one that cannot be read does not
	// cost the others.
	AddressPlan map[string]json.RawMessage `json:"address_plan"`
}

func (d networkDetails) mode() string {
	return normalizeAddressMode(d.AddressMode)
}

// ipamPlan is the hlbIPAM request for a stored topology, together with the
// lookups CalculateNetwork needs to write the answer back.
type ipamPlan struct {
	request        ipamRequest
	detailsByID    map[string]networkDetails
	realGatewayIDs map[string]bool
	// natGatewayIDs maps a NAT-capable node to the id of the LAN router it
	// opens; natNodeByRouterID is the reverse.
	natGatewayIDs     map[string]string
	natNodeByRouterID map[string]string
	// portByRouterID maps the id of a gateway opened by a router or firewall
	// port ("<node>:eth1") back to that node and handle.
	portByRouterID map[string]portRef
}

// portRef names one port of a node.
type portRef struct {
	nodeID, handle string
}

// portGateway is a router or firewall port that serves its own subnet.
type portGateway struct {
	routerID, handle, ip, subnet string
	dhcp                         bool
}

// portGateways lists the LAN and DMZ ports of a router or firewall that carry
// an address, the uplink first and then by port number.
func portGateways(n models.Node) []portGateway {
	if n.Type != "router" && n.Type != "firewall" {
		return nil
	}
	details := readNodeDetails(n)
	config := wiring.ReadPortConfig(details)
	handles := make([]string, 0, len(config))
	for handle := range config {
		handles = append(handles, handle)
	}
	sort.Slice(handles, func(i, j int) bool {
		if (handles[i] == "target-0") != (handles[j] == "target-0") {
			return handles[i] == "target-0"
		}
		return handleNumber(handles[i]) < handleNumber(handles[j])
	})
	out := make([]portGateway, 0, len(handles))
	for _, handle := range handles {
		settings := config[handle]
		role := settings.Role
		if role == "" {
			role = wiring.DefaultRole(handle)
		}
		if (role != "lan" && role != "dmz") || !wiring.IsIPv4CIDR(settings.Address) {
			continue
		}
		ip, _, _ := strings.Cut(settings.Address, "/")
		out = append(out, portGateway{
			routerID: n.ID.String() + ":" + handle,
			handle:   handle,
			ip:       ip,
			subnet:   settings.Address,
			dhcp:     settings.DHCP,
		})
	}
	return out
}

// handleNumber reads the digits of a handle as one number ("eth10" is 10,
// "target-0" is 0); a handle without digits is 0. Neighbours are ordered by it.
func handleNumber(handle string) int {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, handle)
	index, _ := strconv.Atoi(digits)
	return index
}

// planIPAM builds the request hlbIPAM gets for a topology. Allocation and
// validation send the same request, so a validation reports on exactly what a
// save allocates.
func planIPAM(nodes []models.Node, edges []models.Edge) ipamPlan {
	nodeByID := make(map[string]models.Node, len(nodes))
	detailsByID := make(map[string]networkDetails, len(nodes))
	realGatewayIDs := make(map[string]bool, len(nodes))
	natGatewayIDs := make(map[string]string, len(nodes))
	natNodeByRouterID := make(map[string]string, len(nodes))
	// The extra interfaces of hosts: each cabled one is a node of its own, so
	// the walk never crosses a host from one network into another.
	hostDetails := make(map[string]map[string]any)
	hostBondLeads := make(map[string]map[string]string)
	cabledInterfaces := make(map[string]bool)
	for _, n := range nodes {
		nid := n.ID.String()
		var details networkDetails
		_ = json.Unmarshal(n.Details, &details)
		nodeByID[nid] = n
		detailsByID[nid] = details
		if multiNICNodeTypes[n.Type] {
			decoded := readNodeDetails(n)
			hostDetails[nid] = decoded
			hostBondLeads[nid] = bondLeads(decoded)
		}
		realGatewayIDs[nid] = n.Type == "router"
		if (n.Type == "server_v2" || n.Type == "vps" || n.Type == "firewall") &&
			(details.NATEnabled || (details.RoutingEnabled && details.DHCPEnabled)) {
			natGatewayIDs[nid] = nid + ":lan"
			natNodeByRouterID[nid+":lan"] = nid
		}
	}

	// Router and firewall ports with their own subnet become gateways of
	// their own: the devices behind such a port take addresses from it.
	portRouterIDs := make(map[string]map[string]string)
	portByRouterID := make(map[string]portRef)
	var portRouters []portGateway
	for _, n := range nodes {
		nid := n.ID.String()
		for _, gateway := range portGateways(n) {
			handle := gateway.handle
			if portRouterIDs[nid] == nil {
				portRouterIDs[nid] = make(map[string]string)
			}
			portRouterIDs[nid][handle] = gateway.routerID
			portByRouterID[gateway.routerID] = portRef{nodeID: nid, handle: handle}
			portRouters = append(portRouters, gateway)
		}
	}

	isUpstreamAnchor := func(id string) bool {
		n, ok := nodeByID[id]
		if !ok {
			return false
		}
		d := detailsByID[id]
		return n.Type == "router" || n.Type == "modem" || n.Type == nodeTypeInternet || d.PublicIP != "" || d.NetworkZone == "wan" || d.NetworkZone == "cloud"
	}

	// Adjacency from edges (as connection lists per node). NAT-capable gateway
	// nodes only traverse LAN/downstream edges, so a NAT boundary creates a real
	// downstream allocation island instead of one flattened subnet.
	adj := make(map[string][]string, len(nodes))

	// Map: nodeID -> neighborID -> port index
	edgePorts := make(map[string]map[string]int, len(nodes))

	addConnection := func(src, tgt string, port int) {
		adj[src] = append(adj[src], tgt)
		if edgePorts[src] == nil {
			edgePorts[src] = make(map[string]int)
		}
		edgePorts[src][tgt] = port
	}
	isAutoLANPort := func(handle string, isSourceEndpoint bool) bool {
		if handle == "" {
			return isSourceEndpoint
		}
		return handle != "target-0"
	}

	for _, e := range edges {
		if e.Type == "vpn" || e.Type == wiring.EdgeTypePower {
			continue
		}
		src := e.SourceNodeID.String()
		tgt := e.TargetNodeID.String()
		direction := e.Direction
		if direction == "" {
			direction = "auto"
		}
		sourcePort, targetPort := handleNumber(e.SourceHandle), handleNumber(e.TargetHandle)

		srcHandle, tgtHandle := e.SourceHandle, e.TargetHandle
		if srcHandle == "" {
			srcHandle = "eth0"
		}
		if tgtHandle == "" {
			tgtHandle = "target-0"
		}
		// A bond carries its traffic on its first member: a cable on any other
		// member adds no path. A host's extra interface is a node of its own.
		if lead, bonded := hostBondLeads[src][srcHandle]; bonded && lead != srcHandle {
			continue
		}
		if lead, bonded := hostBondLeads[tgt][tgtHandle]; bonded && lead != tgtHandle {
			continue
		}
		src = endpointID(src, nodeByID[src].Type, srcHandle)
		tgt = endpointID(tgt, nodeByID[tgt].Type, tgtHandle)
		cabledInterfaces[src], cabledInterfaces[tgt] = true, true
		srcID, srcPortRouter := portRouterIDs[src][srcHandle]
		tgtID, tgtPortRouter := portRouterIDs[tgt][tgtHandle]
		if srcPortRouter || tgtPortRouter {
			if !srcPortRouter {
				srcID = src
			}
			if !tgtPortRouter {
				tgtID = tgt
			}
			addConnection(srcID, tgtID, sourcePort)
			addConnection(tgtID, srcID, targetPort)
			continue
		}

		if natRouterID, ok := natGatewayIDs[src]; ok {
			if direction == "lan" || (direction == "auto" && isAutoLANPort(e.SourceHandle, true) && !isUpstreamAnchor(tgt)) {
				addConnection(natRouterID, tgt, sourcePort)
				addConnection(tgt, natRouterID, targetPort)
			} else {
				addConnection(src, tgt, sourcePort)
				addConnection(tgt, src, targetPort)
			}
			continue
		}

		if natRouterID, ok := natGatewayIDs[tgt]; ok {
			if direction == "lan" || (direction == "auto" && isAutoLANPort(e.TargetHandle, false) && !isUpstreamAnchor(src)) {
				addConnection(natRouterID, src, targetPort)
				addConnection(src, natRouterID, sourcePort)
			} else {
				addConnection(src, tgt, sourcePort)
				addConnection(tgt, src, targetPort)
			}
			continue
		}

		addConnection(src, tgt, sourcePort)
		addConnection(tgt, src, targetPort)
	}

	// Sort adj arrays by port index. Note that React Flow edges might be drawn:
	// Switch(ethX) -> Server(target-0) OR Server(eth0) -> Switch(target-0).
	// We want to sort primarily by the port number ON the current node.
	for nodeID, neighbors := range adj {
		sort.Slice(neighbors, func(i, j int) bool {
			return edgePorts[nodeID][neighbors[i]] < edgePorts[nodeID][neighbors[j]]
		})
	}

	usedGatewayIPs := make(map[string]bool, len(nodes))
	for _, n := range nodes {
		if n.IP != "" {
			usedGatewayIPs[n.IP] = true
		}
		if details := detailsByID[n.ID.String()]; details.LANGatewayIP != "" {
			usedGatewayIPs[details.LANGatewayIP] = true
		}
	}
	for _, gateway := range portRouters {
		usedGatewayIPs[gateway.ip] = true
	}
	nextNATLAN := func(nid string) (string, string) {
		details := detailsByID[nid]
		if details.LANGatewayIP != "" {
			return details.LANGatewayIP, details.LANSubnet
		}
		for _, neighborID := range adj[nid] {
			if !realGatewayIDs[neighborID] {
				continue
			}
			parent := net.ParseIP(nodeByID[neighborID].IP).To4()
			if parent == nil {
				continue
			}
			for offset := 1; offset < 255; offset++ {
				third := (int(parent[2]) + offset) % 255
				if third == 0 {
					third = 1
				}
				gateway := fmt.Sprintf("%d.%d.%d.1", parent[0], parent[1], third)
				if !usedGatewayIPs[gateway] {
					usedGatewayIPs[gateway] = true
					return gateway, gateway + "/24"
				}
			}
		}
		return "", ""
	}

	req := ipamRequest{
		Routers: make([]ipamRouter, 0),
		Nodes:   make([]ipamNode, 0, len(nodes)),
	}

	for _, n := range nodes {
		nid := n.ID.String()
		if !realGatewayIDs[nid] {
			continue
		}
		details := detailsByID[nid]
		subnet := ""
		if n.IP != "" && details.SubnetMask != "" {
			subnet = n.IP + "/" + details.SubnetMask // IPAM can parse IP and Mask
		}
		req.Routers = append(req.Routers, ipamRouter{
			ID:          nid,
			GatewayIP:   n.IP,
			Subnet:      subnet,
			DHCPEnabled: details.DHCPEnabled,
			Plan:        networkPlanOf(details.AddressPlan, addressPlanLAN),
		})
	}

	for _, n := range nodes {
		nid := n.ID.String()
		natRouterID, ok := natGatewayIDs[nid]
		if !ok {
			continue
		}
		details := detailsByID[nid]
		lanGateway, lanSubnet := nextNATLAN(nid)
		if lanSubnet == "" && lanGateway != "" {
			lanSubnet = lanGateway + "/24"
		}
		req.Routers = append(req.Routers, ipamRouter{
			ID:          natRouterID,
			GatewayIP:   lanGateway,
			Subnet:      lanSubnet,
			DHCPEnabled: details.DHCPEnabled || details.NATEnabled,
			Plan:        networkPlanOf(details.AddressPlan, addressPlanLAN),
		})
	}
	for _, gateway := range portRouters {
		owner := portByRouterID[gateway.routerID].nodeID
		req.Routers = append(req.Routers, ipamRouter{
			ID:          gateway.routerID,
			GatewayIP:   gateway.ip,
			Subnet:      gateway.subnet,
			DHCPEnabled: gateway.dhcp,
			Plan:        networkPlanOf(detailsByID[owner].AddressPlan, gateway.handle),
		})
	}

	for _, n := range nodes {
		nid := n.ID.String()
		details := detailsByID[nid]

		// Gateways and static addresses are kept; devices that are not on the
		// network own no address, and neither do those on DHCP or without one.
		existingIP, mode := "", ""
		switch {
		case nonNetworkTypes[n.Type]:
		case realGatewayIDs[nid]:
			existingIP = n.IP
		case details.mode() == addressModeStatic:
			preserveStatic := true
			if _, isNATGateway := natGatewayIDs[nid]; isNATGateway {
				preserveStatic = false
				for _, neighborID := range adj[nid] {
					if realGatewayIDs[neighborID] &&
						ipInGatewaySubnet(n.IP, nodeByID[neighborID].IP, detailsByID[neighborID].SubnetMask) {
						preserveStatic = true
						break
					}
				}
			}
			if preserveStatic {
				existingIP, mode = n.IP, addressModeStatic
			}
		default:
			mode = ipamMode(details.mode())
		}

		req.Nodes = append(req.Nodes, ipamNode{
			ID:          nid,
			Type:        n.Type,
			Connections: adj[nid],
			ExistingIP:  existingIP,
			Mode:        mode,
			VMs:         virtualIPAMGuests(n, realGatewayIDs[nid]),
			DHCPClients: nodeDHCPClients(n),
		})

		// Cabled extra interfaces follow their host; uncabled ones are not sent.
		for _, handle := range secondaryHandles(n.Type, hostDetails[nid]) {
			pid := nid + ":" + handle
			if !cabledInterfaces[pid] {
				continue
			}
			iface := hostIfaceOf(hostDetails[nid], handle)
			pseudo := ipamNode{ID: pid, Type: interfaceType(handle), Connections: adj[pid], Mode: ipamMode(iface.Mode)}
			if iface.Mode == addressModeStatic {
				pseudo.ExistingIP = iface.IP
			}
			if handle != bmcHandle {
				pseudo.MirrorOf = nid
			}
			req.Nodes = append(req.Nodes, pseudo)
		}
	}

	return ipamPlan{
		request:           req,
		detailsByID:       detailsByID,
		realGatewayIDs:    realGatewayIDs,
		natGatewayIDs:     natGatewayIDs,
		natNodeByRouterID: natNodeByRouterID,
		portByRouterID:    portByRouterID,
	}
}

// ─── Public API ─────────────────────────────────────────────────────────────

// CalculateNetwork loads the build's topology from the DB, sends it to
// hlbIPAM for allocation, and writes the assigned IPs back.
func (s *IPService) CalculateNetwork(buildID uuid.UUID) error {
	_, _, err := s.calculateNetwork(buildID)
	return err
}

// calculateNetwork is CalculateNetwork; it returns the topology as written:
// the nodes, with their guests, carry the calculated addresses and details.
func (s *IPService) calculateNetwork(buildID uuid.UUID) (nodes []models.Node, edges []models.Edge, err error) {
	err = s.db.Transaction(func(tx *gorm.DB) error {
		var err error
		nodes, edges, err = loadTopology(tx, buildID)
		if err != nil {
			return err
		}
		if len(nodes) == 0 {
			return nil
		}

		plan := planIPAM(nodes, edges)
		detailsByID, natGatewayIDs := plan.detailsByID, plan.natGatewayIDs

		result, err := s.callIPAM(plan.request)
		if err != nil {
			return fmt.Errorf("hlbIPAM call failed: %w", err)
		}

		ipByID, vmIPByID := assignedAddresses(result)
		routerIPByID := gatewayAddresses(plan, result)
		ifaceAddresses := interfaceAddresses(result)

		var stored models.Build
		if err := tx.Select("id", "settings").First(&stored, "id = ?", buildID).Error; err != nil {
			return err
		}
		ipv6, ipv6On := calculatedIPv6Planner(ReadIPv6Settings(stored.Settings), plan, result)
		networkByNode := make(map[string]string, len(result.Nodes))
		for _, nr := range result.Nodes {
			if nr.RouterID != "" {
				networkByNode[nr.ID] = nr.RouterID
			}
		}

		type natInterfaceAllocation struct {
			gatewayIP string
			subnet    string
		}
		natLANByNodeID := make(map[string]natInterfaceAllocation, len(natGatewayIDs))
		poolByNodeID := make(map[string]ipamRouterResult, len(result.Routers))
		portNetworks := make(map[string]map[string]any)
		for _, rr := range result.Routers {
			if port, ok := plan.portByRouterID[rr.ID]; ok {
				network := map[string]any{"ip": rr.GatewayIP, "subnet": rr.Subnet}
				if pool := dhcpPoolOf(&rr); pool != nil {
					network["dhcp_pool"] = pool
				}
				if portNetworks[port.nodeID] == nil {
					portNetworks[port.nodeID] = make(map[string]any)
				}
				portNetworks[port.nodeID][port.handle] = network
				continue
			}
			if nodeID, ok := plan.natNodeByRouterID[rr.ID]; ok {
				poolByNodeID[nodeID] = rr
				natLANByNodeID[nodeID] = natInterfaceAllocation{
					gatewayIP: rr.GatewayIP,
					subnet:    rr.Subnet,
				}
			} else {
				poolByNodeID[rr.ID] = rr
			}
		}

		// Persist assigned IPs: only rows whose address or details changed are
		// written, in a few statements.
		var nodeRows []nodeAddressRow
		var guestRows []guestAddressRow
		for i := range nodes {
			nid := nodes[i].ID.String()
			storedIP, storedDetails := nodes[i].IP, nodes[i].Details
			storedGuestIPs := make([]string, len(nodes[i].VirtualMachines))
			for j := range nodes[i].VirtualMachines {
				storedGuestIPs[j] = nodes[i].VirtualMachines[j].IP
			}
			nodes[i].IP = plan.addressAfter(nodes[i], ipByID, routerIPByID)
			if _, isNatCapable := natGatewayIDs[nid]; isNatCapable || nodes[i].Type == "server_v2" || nodes[i].Type == "vps" {
				details, _ := detailsMap(nodes[i].Details)

				if lan, ok := natLANByNodeID[nid]; ok && lan.gatewayIP != "" {
					dhcpEnabled := detailsByID[nid].DHCPEnabled || detailsByID[nid].NATEnabled
					details["wan_ip"] = nodes[i].IP
					details["lan_gateway_ip"] = lan.gatewayIP
					details["lan_subnet"] = lan.subnet

					interfaces := make([]map[string]any, 0, 3)
					if existing, ok := details["interfaces"].([]any); ok {
						for _, item := range existing {
							if iface, ok := item.(map[string]any); ok {
								role, _ := iface["role"].(string)
								if role != "wan" && role != "lan" {
									interfaces = append(interfaces, iface)
								}
							}
						}
					}
					interfaces = append(interfaces,
						map[string]any{
							"name": "WAN",
							"role": "wan",
							"ip":   nodes[i].IP,
						},
						map[string]any{
							"name":         "LAN",
							"role":         "lan",
							"ip":           lan.gatewayIP,
							"subnet":       lan.subnet,
							"dhcp_enabled": dhcpEnabled,
						},
					)
					details["interfaces"] = interfaces
				} else {
					delete(details, "wan_ip")
					delete(details, "lan_gateway_ip")
					delete(details, "lan_subnet")
					delete(details, "interfaces")
				}

				updatedDetails, err := json.Marshal(details)
				if err != nil {
					return fmt.Errorf("marshal node details: %w", err)
				}
				nodes[i].Details = updatedDetails
			}
			var pool *ipamRouterResult
			if found, ok := poolByNodeID[nid]; ok {
				pool = &found
			}
			withPool, err := withDHCPPool(nodes[i].Details, pool)
			if err != nil {
				return fmt.Errorf("marshal node details: %w", err)
			}
			nodes[i].Details = withPool
			if nodes[i].Type == "router" || nodes[i].Type == "firewall" {
				withPorts, err := withPortNetworks(nodes[i].Details, portNetworks[nid])
				if err != nil {
					return fmt.Errorf("marshal node details: %w", err)
				}
				nodes[i].Details = withPorts
			}
			details, _ := detailsMap(nodes[i].Details)
			nodeIPv6 := ""
			if ipv6On {
				mode := addressModeAuto
				if !plan.realGatewayIDs[nid] {
					mode = detailsByID[nid].mode()
				}
				ipv6Mode, override := ipv6Choice(details, mode)
				networkID, _ := ipv6.network(networkByNode[nid], nid)
				nodeIPv6, _ = ipv6.address(networkID, nodes[i].IP, ipv6Mode, override)
				ifaces, _ := details["host_ifaces"].(map[string]any)
				for handle, value := range ifaceAddresses[nid] {
					address, _ := value.(map[string]any)
					ifaceSettings, _ := ifaces[handle].(map[string]any)
					ipv6Mode, override := ipv6Choice(ifaceSettings, hostIfaceOf(details, handle).Mode)
					ip, _ := address["ip"].(string)
					networkID, _ := address["network_id"].(string)
					if v6, _ := ipv6.address(networkID, ip, ipv6Mode, override); v6 != "" {
						address["ipv6"] = v6
					}
				}
			}
			withV6, err := withIPv6(nodes[i].Details, nodeIPv6)
			if err != nil {
				return fmt.Errorf("marshal node details: %w", err)
			}
			nodes[i].Details = withV6
			if multiNICNodeTypes[nodes[i].Type] {
				withIfaces, err := withInterfaceAddresses(nodes[i].Details, ifaceAddresses[nid])
				if err != nil {
					return fmt.Errorf("marshal node details: %w", err)
				}
				nodes[i].Details = withIfaces
			}
			for j := range nodes[i].VirtualMachines {
				vmid := nodes[i].VirtualMachines[j].ID.String()
				nodes[i].VirtualMachines[j].IP = vmIPByID[vmid]
			}
			network, _ := readVirtualNetwork(nodes[i].Details)
			if network != nil {
				reached := virtualReachable(network)
				for _, vm := range nodes[i].VirtualMachines {
					requested := requestedVMIP(vm)
					if reached[vm.ID.String()] && nodes[i].IP != "" && requested != "" && vm.IP != requested {
						return fmt.Errorf("%w: requested IP %s for %s is unavailable or outside the host subnet", ErrInvalidTopology, requested, vm.Name)
					}
				}
			}

			if nodes[i].IP != storedIP || !bytes.Equal(nodes[i].Details, storedDetails) {
				nodeRows = append(nodeRows, nodeAddressRow{id: nodes[i].ID, ip: nodes[i].IP, details: nodes[i].Details})
			}
			for j, vm := range nodes[i].VirtualMachines {
				if vm.IP != storedGuestIPs[j] {
					guestRows = append(guestRows, guestAddressRow{id: vm.ID, ip: vm.IP})
				}
			}
		}
		return writeAddresses(tx, nodeRows, guestRows)
	})
	return nodes, edges, err
}

type nodeAddressRow struct {
	id      uuid.UUID
	ip      string
	details json.RawMessage
}

type guestAddressRow struct {
	id uuid.UUID
	ip string
}

// addressWriteBatch rows per UPDATE keep the parameters under Postgres' limit.
const addressWriteBatch = 1000

// writeAddresses stores calculated addresses and details with one UPDATE per
// batch of rows instead of one per row.
func writeAddresses(tx *gorm.DB, nodes []nodeAddressRow, guests []guestAddressRow) error {
	now := time.Now()
	for start := 0; start < len(nodes); start += addressWriteBatch {
		batch := nodes[start:min(start+addressWriteBatch, len(nodes))]
		values := make([]string, len(batch))
		args := make([]any, 0, len(batch)*3+1)
		args = append(args, now)
		for i, row := range batch {
			details := string(row.details)
			if details == "" {
				details = "{}"
			}
			values[i] = "(?::uuid, ?, ?::jsonb)"
			args = append(args, row.id, row.ip, details)
		}
		query := "UPDATE nodes AS n SET ip = v.ip, details = v.details, updated_at = ? FROM (VALUES " +
			strings.Join(values, ", ") + ") AS v(id, ip, details) WHERE n.id = v.id"
		if err := tx.Exec(query, args...).Error; err != nil {
			return err
		}
	}
	for start := 0; start < len(guests); start += addressWriteBatch {
		batch := guests[start:min(start+addressWriteBatch, len(guests))]
		values := make([]string, len(batch))
		args := make([]any, 0, len(batch)*2+1)
		args = append(args, now)
		for i, row := range batch {
			values[i] = "(?::uuid, ?)"
			args = append(args, row.id, row.ip)
		}
		query := "UPDATE virtual_machines AS g SET ip = v.ip, updated_at = ? FROM (VALUES " +
			strings.Join(values, ", ") + ") AS v(id, ip) WHERE g.id = v.id"
		if err := tx.Exec(query, args...).Error; err != nil {
			return err
		}
	}
	return nil
}

// WithDB returns a copy of the service bound to db, usually an open transaction.
func (s *IPService) WithDB(db *gorm.DB) *IPService {
	scoped := *s
	scoped.db = db
	return &scoped
}

// callIPAM sends a topology to the hlbIPAM /allocate endpoint and returns the result.
func (s *IPService) callIPAM(req ipamRequest) (*ipamResponse, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("marshal request: %w", err)
	}

	url := s.ipamURL + "/api/v1/allocate"
	log.Printf("Calling hlbIPAM at %s (%d routers, %d nodes)", url, len(req.Routers), len(req.Nodes))

	resp, err := s.client.Post(url, "application/json", bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("POST %s: %w", url, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, fmt.Errorf("hlbIPAM returned %d: %s", resp.StatusCode, string(errBody))
	}

	var result ipamResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	return &result, nil
}

// trafficValidation is what the traffic rules of a build cut off or leave
// open. A build without traffic rules has none, and costs no extra call. build
// holds the settings and revision; nodes, edges and plan are the topology the
// validation loaded and its planIPAM.
func (s *IPService) trafficValidation(build models.Build, nodes []models.Node, edges []models.Edge, plan ipamPlan) ([]validationIssue, error) {
	if _, traffic := ReadNetworkSettings(build.Settings); traffic == nil {
		return nil, nil
	}
	addressPlan, err := s.addressPlanFor(build, nodes, plan)
	if err != nil {
		return nil, err
	}
	build.Nodes, build.Edges = nodes, edges
	report := TrafficReportFor(&build, addressPlan)
	var issues []validationIssue
	for _, issue := range report.Issues {
		if issue.Level == "error" || issue.Level == "warning" {
			issues = append(issues, validationIssue{NodeID: issue.NodeID, Message: issue.Message, Code: issue.Code})
		}
	}
	return issues, nil
}

// validationIssue is one hlbIPAM or wiring finding, attached to a node. Code
// tells the kinds apart: "address_conflict" and "address" for hlbIPAM's
// errors and warnings, the wiring and traffic codes for the rest.
type validationIssue struct {
	NodeID  string `json:"node_id,omitempty"`
	Message string `json:"message"`
	Code    string `json:"code,omitempty"`
}

// ValidateNetwork sends the current topology to the hlbIPAM validate endpoint
// and adds the wiring warnings (power, port roles, VLANs). Issue node ids are
// plain node ids: hlbIPAM's ":lan" and ":ethN" suffixes are cut off.
func (s *IPService) ValidateNetwork(buildID uuid.UUID) (json.RawMessage, error) {
	var build models.Build
	if err := s.db.Select("id", "revision", "settings").First(&build, "id = ?", buildID).Error; err != nil {
		return nil, err
	}
	nodes, edges, err := queryTopology(s.db, buildID, true)
	if err != nil {
		return nil, err
	}
	decodeDetails(nodes)

	plan := planIPAM(nodes, edges)
	payload, err := json.Marshal(plan.request)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal validation payload: %w", err)
	}

	resp, err := s.client.Post(s.ipamURL+"/api/v1/validate", "application/json", bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("failed to call hlbIPAM validate: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("ipam service returned %d: %s", resp.StatusCode, string(body))
	}

	var result struct {
		Valid    bool              `json:"valid"`
		Errors   []validationIssue `json:"errors"`
		Warnings []validationIssue `json:"warnings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("failed to read validation response: %w", err)
	}
	for _, group := range []struct {
		list []validationIssue
		code string
	}{{result.Errors, "address_conflict"}, {result.Warnings, "address"}} {
		for i := range group.list {
			group.list[i].NodeID, _, _ = strings.Cut(group.list[i].NodeID, ":")
			group.list[i].Code = group.code
		}
	}

	wiringNodes, wiringEdges := wiringInput(nodes, edges, componentDraws(nodes))
	for _, issue := range wiring.Warnings(wiringNodes, wiringEdges) {
		result.Warnings = append(result.Warnings, validationIssue{NodeID: issue.NodeID, Message: issue.Message, Code: issue.Code})
	}
	result.Warnings = append(result.Warnings, hostInterfaceWarnings(nodes, edges)...)
	result.Warnings = append(result.Warnings, storageWarnings(poolHosts(nodes))...)
	result.Warnings = append(result.Warnings, rackWidthWarnings(nodes)...)
	trafficIssues, err := s.trafficValidation(build, nodes, edges, plan)
	if err != nil {
		return nil, err
	}
	result.Warnings = append(result.Warnings, trafficIssues...)
	appendBackupIssues(build, nodes, edges, &result.Errors, &result.Warnings)
	if result.Errors == nil {
		result.Errors = []validationIssue{}
	}
	if result.Warnings == nil {
		result.Warnings = []validationIssue{}
	}

	out, err := json.Marshal(result)
	if err != nil {
		return nil, fmt.Errorf("failed to encode validation response: %w", err)
	}
	return out, nil
}
