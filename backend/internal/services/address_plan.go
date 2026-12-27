package services

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
)

// ── Address modes ───────────────────────────────────────────────────────────

// How a device or a guest gets its address (details.address_mode). Absent or
// unknown is auto: the address hlbIPAM hands out by role, as before modes.
// Routers have no mode: their address is the gateway of their network.
const (
	addressModeAuto   = "auto"
	addressModeStatic = "static"
	addressModeDHCP   = "dhcp"
	addressModeNone   = "none"
)

var addressModes = map[string]bool{
	addressModeAuto: true, addressModeStatic: true, addressModeDHCP: true, addressModeNone: true,
}

// normalizeAddressMode turns a stored value into a mode; anything unknown is auto.
func normalizeAddressMode(mode string) string {
	if addressModes[mode] {
		return mode
	}
	return addressModeAuto
}

// addressModeOf reads the mode from decoded details.
func addressModeOf(details map[string]any) string {
	mode, _ := details["address_mode"].(string)
	return normalizeAddressMode(mode)
}

// storedAddressMode reads the mode from stored details.
func storedAddressMode(raw json.RawMessage) string {
	var details struct {
		AddressMode string `json:"address_mode"`
	}
	_ = json.Unmarshal(raw, &details)
	return normalizeAddressMode(details.AddressMode)
}

// ipamMode is the mode as hlbIPAM takes it: auto is left out.
func ipamMode(mode string) string {
	if mode == addressModeAuto {
		return ""
	}
	return mode
}

// ── Network plan ────────────────────────────────────────────────────────────

// NetworkPlan is the owner's plan for one network, stored on its gateway as
// details.address_plan[key] ("lan", or a port handle such as "eth1") and sent
// to hlbIPAM with that network. An empty plan is today's defaults.
type NetworkPlan struct {
	Ranges       map[string]RoleRange `json:"ranges,omitempty"`
	HostStart    int                  `json:"host_start,omitempty"`
	HostBlock    int                  `json:"host_block,omitempty"`
	DHCPStart    string               `json:"dhcp_start,omitempty"`
	DHCPEnd      string               `json:"dhcp_end,omitempty"`
	Reservations []AddressReservation `json:"reservations,omitempty"`
}

// RoleRange is where devices of one type take their addresses: offsets from
// the network address, inclusive. End 0 is open-ended.
type RoleRange struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// AddressReservation is an address the owner keeps for something that is not
// on the canvas.
type AddressReservation struct {
	IP    string `json:"ip"`
	Label string `json:"label"`
}

func (p NetworkPlan) empty() bool {
	return len(p.Ranges) == 0 && p.HostStart == 0 && p.HostBlock == 0 &&
		p.DHCPStart == "" && p.DHCPEnd == "" && len(p.Reservations) == 0
}

// The key of the LAN of a router, and of the NAT LAN of a firewall, server or VPS.
const addressPlanLAN = "lan"

// Limits of an address plan.
const (
	maxPlanOffset       = 65534
	maxHostBlock        = 256
	maxReservations     = 256
	maxReservationLabel = 64
	maxPlanNetworks     = 64
)

// addressPlanHolders are the types that can be the gateway of a network.
var addressPlanHolders = map[string]bool{"router": true, "firewall": true, "server_v2": true, "vps": true}

// rangeTypes are the networked infrastructure types an owner can give a range.
var rangeTypes = map[string]bool{
	"firewall": true, "modem": true, "switch": true, "access_point": true, nodeTypeConsole: true,
	nodeTypeDevice: true, "bmc": true, "nic": true,
}

var networkPlanKeys = map[string]bool{
	"ranges": true, "host_start": true, "host_block": true,
	"dhcp_start": true, "dhcp_end": true, "reservations": true,
}

// networkPlanOf reads the stored plan of one network of a gateway; a plan
// that cannot be read or holds nothing is nil, so the request stays as it was
// before plans existed.
func networkPlanOf(plans map[string]json.RawMessage, key string) *NetworkPlan {
	raw, ok := plans[key]
	if !ok {
		return nil
	}
	var plan NetworkPlan
	if err := json.Unmarshal(raw, &plan); err != nil || plan.empty() {
		return nil
	}
	for i := range plan.Reservations {
		plan.Reservations[i].Label = strings.TrimSpace(plan.Reservations[i].Label)
	}
	return &plan
}

// ── Save validation ─────────────────────────────────────────────────────────

// validateAddressSettings checks the address modes, static addresses and
// address plans a save carries.
func validateAddressSettings(nodes []NodeDTO) error {
	for _, node := range nodes {
		if err := validateNodeAddress(node); err != nil {
			return fmt.Errorf("%w: %s: %v", ErrInvalidTopology, node.Name, err)
		}
		for _, vm := range node.VMs {
			if err := validateGuestAddress(vm); err != nil {
				return fmt.Errorf("%w: %s on %s: %v", ErrInvalidTopology, vm.Name, node.Name, err)
			}
			if network, present := vm.Details["container_network"]; present && (network != "macvlan" || vm.Type != "container" || guestGame(vm.Details) != nil) {
				return fmt.Errorf(`%w: %s on %s: details.container_network must be "macvlan" and only on a container`, ErrInvalidTopology, vm.Name, node.Name)
			}
		}
	}
	return nil
}

// addressModeSetting reads details.address_mode, refusing a value that is not a mode.
func addressModeSetting(details map[string]any) (string, error) {
	value, present := details["address_mode"]
	if !present || value == nil {
		return addressModeAuto, nil
	}
	mode, ok := value.(string)
	if !ok || !addressModes[mode] {
		return "", errors.New("address_mode must be auto, static, dhcp or none")
	}
	return mode, nil
}

func validateNodeAddress(node NodeDTO) error {
	mode, err := addressModeSetting(node.Details)
	if err != nil {
		return err
	}
	if mode == addressModeStatic && node.Type != "router" && !nonNetworkTypes[node.Type] && !isIPv4(node.IP) {
		return errors.New("a static address needs a valid IPv4 address")
	}
	if err := validateIPv6Device(node.Details); err != nil {
		return err
	}
	if ifaces, ok := node.Details["host_ifaces"].(map[string]any); ok {
		handles := make([]string, 0, len(ifaces))
		for handle := range ifaces {
			handles = append(handles, handle)
		}
		sort.Strings(handles)
		for _, handle := range handles {
			if entry, ok := ifaces[handle].(map[string]any); ok {
				if err := validateIPv6Device(entry); err != nil {
					return fmt.Errorf("interface %s: %w", handle, err)
				}
			}
		}
	}
	value, present := node.Details["address_plan"]
	if !present || value == nil {
		return nil
	}
	if !addressPlanHolders[node.Type] {
		return errors.New("only routers, firewalls, servers and VPS have an address plan")
	}
	plans, ok := value.(map[string]any)
	if !ok {
		return errors.New("address_plan must be an object keyed by network")
	}
	if len(plans) > maxPlanNetworks {
		return fmt.Errorf("address_plan holds at most %d networks", maxPlanNetworks)
	}
	keys := make([]string, 0, len(plans))
	for key := range plans {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if !planKeyAllowed(node, key) {
			return fmt.Errorf("address_plan names %q, which is not a network of this %s", key, node.Type)
		}
		subnet, gateway, known := planSubnet(node, key)
		if err := validateNetworkPlan(plans[key], subnet, gateway, known); err != nil {
			return fmt.Errorf("address plan of %s: %w", key, err)
		}
	}
	return nil
}

func validateGuestAddress(vm VMDTO) error {
	mode, err := addressModeSetting(vm.Details)
	if err != nil {
		return err
	}
	if mode == addressModeStatic {
		if static, _ := vm.Details["static_ip"].(string); !isIPv4(static) {
			return errors.New("a static address needs a valid IPv4 static_ip")
		}
	}
	return validateIPv6Device(vm.Details)
}

// planKeyAllowed reports whether key names a network the node can serve: its
// LAN, or a port of a router or firewall.
func planKeyAllowed(node NodeDTO, key string) bool {
	if key == addressPlanLAN {
		return true
	}
	if node.Type != "router" && node.Type != "firewall" {
		return false
	}
	if key == TargetHandle {
		return true
	}
	rest, ok := strings.CutPrefix(key, "eth")
	if !ok || rest == "" || (len(rest) > 1 && rest[0] == '0') {
		return false
	}
	index, err := strconv.Atoi(rest)
	return err == nil && index >= 0 && index < PortCount(node.Type, node.Details)
}

// planSubnet is the subnet and gateway of one network of a node when a save
// already says them: a router's own LAN, or a port with an address. The NAT
// LAN of a firewall, server or VPS is picked by the address calculation, so it
// is not known here; hlbIPAM checks those plans.
func planSubnet(node NodeDTO, key string) (netip.Prefix, netip.Addr, bool) {
	if key == addressPlanLAN {
		if node.Type != "router" {
			return netip.Prefix{}, netip.Addr{}, false
		}
		mask := node.SubnetMask
		if mask == "" {
			mask, _ = node.Details["subnet_mask"].(string)
		}
		return gatewayNetwork(node.IP, mask)
	}
	settings, ok := wiring.ReadPortConfig(node.Details)[key]
	if !ok || !wiring.IsIPv4CIDR(settings.Address) {
		return netip.Prefix{}, netip.Addr{}, false
	}
	prefix, err := netip.ParsePrefix(settings.Address)
	if err != nil {
		return netip.Prefix{}, netip.Addr{}, false
	}
	return prefix.Masked(), prefix.Addr(), true
}

// gatewayNetwork is the network of a gateway address and a mask written as
// "255.255.255.0" or "24"; no mask is a /24, as in the address calculation.
func gatewayNetwork(gatewayIP, mask string) (netip.Prefix, netip.Addr, bool) {
	addr, err := netip.ParseAddr(gatewayIP)
	if err != nil || !addr.Is4() {
		return netip.Prefix{}, netip.Addr{}, false
	}
	bits := 24
	if mask != "" {
		if n, err := strconv.Atoi(mask); err == nil {
			bits = n
		} else if dotted := net.ParseIP(mask).To4(); dotted != nil {
			ones, size := net.IPMask(dotted).Size()
			if size != 32 {
				return netip.Prefix{}, netip.Addr{}, false
			}
			bits = ones
		} else {
			return netip.Prefix{}, netip.Addr{}, false
		}
	}
	if bits < 1 || bits > 30 {
		return netip.Prefix{}, netip.Addr{}, false
	}
	prefix, err := addr.Prefix(bits)
	if err != nil {
		return netip.Prefix{}, netip.Addr{}, false
	}
	return prefix, addr, true
}

// usableIn reports whether addr is a host address of prefix: inside it, and
// neither its network nor its broadcast address.
func usableIn(prefix netip.Prefix, addr netip.Addr) bool {
	if !prefix.Contains(addr) || addr == prefix.Addr() {
		return false
	}
	broadcast := prefix.Addr().As4()
	mask := net.CIDRMask(prefix.Bits(), 32)
	for i := range broadcast {
		broadcast[i] |= ^mask[i]
	}
	return addr != netip.AddrFrom4(broadcast)
}

func validateNetworkPlan(value any, subnet netip.Prefix, gateway netip.Addr, subnetKnown bool) error {
	entry, ok := value.(map[string]any)
	if !ok {
		return errors.New("must be an object")
	}
	fields := make([]string, 0, len(entry))
	for field := range entry {
		fields = append(fields, field)
	}
	sort.Strings(fields)
	for _, field := range fields {
		if !networkPlanKeys[field] {
			return fmt.Errorf("unknown setting %q", field)
		}
	}
	raw, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	var plan NetworkPlan
	if err := json.NewDecoder(bytes.NewReader(raw)).Decode(&plan); err != nil {
		return errors.New("a setting has a value of the wrong kind (offsets are whole numbers, addresses are text)")
	}

	types := make([]string, 0, len(plan.Ranges))
	for nodeType := range plan.Ranges {
		types = append(types, nodeType)
	}
	sort.Strings(types)
	for _, nodeType := range types {
		r := plan.Ranges[nodeType]
		if !rangeTypes[nodeType] {
			return fmt.Errorf("%s devices cannot have an address range", nodeType)
		}
		if r.Start < 1 || r.Start > maxPlanOffset {
			return fmt.Errorf("the %s range must start between 1 and %d", nodeType, maxPlanOffset)
		}
		if r.End != 0 && (r.End < r.Start || r.End > maxPlanOffset) {
			return fmt.Errorf("the %s range must end at 0 (open) or between its start and %d", nodeType, maxPlanOffset)
		}
	}
	if plan.HostStart < 0 || plan.HostStart > maxPlanOffset {
		return fmt.Errorf("host_start must be between 1 and %d, or 0 for the default", maxPlanOffset)
	}
	if plan.HostBlock < 0 || plan.HostBlock > maxHostBlock {
		return fmt.Errorf("host_block must be between 1 and %d, or 0 for the default", maxHostBlock)
	}

	if (plan.DHCPStart == "") != (plan.DHCPEnd == "") {
		return errors.New("dhcp_start and dhcp_end are set together")
	}
	if plan.DHCPStart != "" {
		start, startErr := netip.ParseAddr(plan.DHCPStart)
		end, endErr := netip.ParseAddr(plan.DHCPEnd)
		if startErr != nil || endErr != nil || !start.Is4() || !end.Is4() {
			return errors.New("dhcp_start and dhcp_end must be IPv4 addresses")
		}
		if start.Compare(end) > 0 {
			return errors.New("dhcp_start must not come after dhcp_end")
		}
		if subnetKnown {
			if !usableIn(subnet, start) || !usableIn(subnet, end) {
				return fmt.Errorf("the DHCP range must lie inside %s", subnet)
			}
			if start.Compare(gateway) <= 0 && gateway.Compare(end) <= 0 {
				return fmt.Errorf("the DHCP range must leave out the gateway %s", gateway)
			}
		}
	}

	if len(plan.Reservations) > maxReservations {
		return fmt.Errorf("at most %d reservations", maxReservations)
	}
	for _, reservation := range plan.Reservations {
		if addr, err := netip.ParseAddr(reservation.IP); err != nil || !addr.Is4() {
			return fmt.Errorf("reservation %q is not an IPv4 address", reservation.IP)
		}
		label := strings.TrimSpace(reservation.Label)
		if length := utf8.RuneCountInString(label); length < 1 || length > maxReservationLabel {
			return fmt.Errorf("the label of reservation %s must be 1 to %d characters", reservation.IP, maxReservationLabel)
		}
	}
	return nil
}

// ── Address plan view ───────────────────────────────────────────────────────

// AddressPlan is every network of a build with its plan and use, every
// address, and what hlbIPAM found, as the last save calculated them.
type AddressPlan struct {
	Revision uint64                 `json:"revision"`
	Zones    map[string]AddressZone `json:"zones"`
	Networks []AddressNetwork       `json:"networks"`
	Entries  []AddressEntry         `json:"entries"`
	Issues   []AddressIssue         `json:"issues"`
	IPv6     *AddressPlanIPv6       `json:"ipv6,omitempty"`
}

// AddressPlanIPv6 is the IPv6 prefix every network takes its /64 from.
type AddressPlanIPv6 struct {
	Enabled bool   `json:"enabled"`
	Prefix  string `json:"prefix"`
}

// AddressZone is where hlbIPAM places a device type by default.
type AddressZone struct {
	BaseOffset int  `json:"base_offset"`
	Step       int  `json:"step"`
	CanHostVMs bool `json:"can_host_vms"`
}

// AddressNetwork is one network: a router's LAN, the NAT LAN of a gateway, or
// a router or firewall port with its own subnet.
type AddressNetwork struct {
	ID          string         `json:"id"`
	NodeID      string         `json:"node_id"`
	Key         string         `json:"key"`
	Kind        string         `json:"kind"`
	Name        string         `json:"name"`
	Subnet      string         `json:"subnet"`
	Gateway     string         `json:"gateway"`
	DHCPEnabled bool           `json:"dhcp_enabled"`
	DHCPPool    map[string]any `json:"dhcp_pool"`
	Capacity    int            `json:"capacity"`
	Assigned    int            `json:"assigned"`
	Free        int            `json:"free"`
	HostStart   int            `json:"host_start"`
	HostBlock   int            `json:"host_block"`
	Plan        NetworkPlan    `json:"plan"`
	IPv6Prefix  string         `json:"ipv6_prefix,omitempty"`
}

// AddressEntry is the address of one networked device or guest.
type AddressEntry struct {
	ID        string  `json:"id"`
	Kind      string  `json:"kind"`
	HostID    string  `json:"host_id,omitempty"`
	Name      string  `json:"name"`
	Type      string  `json:"type"`
	NetworkID *string `json:"network_id"`
	Mode      string  `json:"mode"`
	IP        string  `json:"ip"`
	IPv6Mode  string  `json:"ipv6_mode,omitempty"`
	IPv6      string  `json:"ipv6,omitempty"`
}

// AddressIssue is a conflict (error) or a warning hlbIPAM reported.
type AddressIssue struct {
	NodeID  string `json:"node_id"`
	Message string `json:"message"`
	Level   string `json:"level"`
}

// AddressPlan calculates the addresses of the stored build again, without
// writing anything, and describes its networks.
func (s *IPService) AddressPlan(buildID uuid.UUID) (*AddressPlan, error) {
	var build models.Build
	if err := s.db.Select("id", "revision", "settings").First(&build, "id = ?", buildID).Error; err != nil {
		return nil, err
	}
	nodes, edges, err := loadTopology(s.db, buildID)
	if err != nil {
		return nil, err
	}
	decodeDetails(nodes)
	return s.addressPlanFor(build, nodes, planIPAM(nodes, edges))
}

// addressPlanFor is AddressPlan of a build already read: build holds its id,
// revision and settings, nodes (with guests) come from loadTopology, and plan
// is planIPAM of those nodes and their edges.
func (s *IPService) addressPlanFor(build models.Build, nodes []models.Node, plan ipamPlan) (*AddressPlan, error) {
	zones, err := s.callZones()
	if err != nil {
		return nil, fmt.Errorf("hlbIPAM zones: %w", err)
	}
	view := &AddressPlan{
		Revision: build.Revision,
		Zones:    zones,
		Networks: []AddressNetwork{},
		Entries:  []AddressEntry{},
		Issues:   []AddressIssue{},
	}
	if len(nodes) == 0 {
		return view, nil
	}

	result, err := s.callIPAM(plan.request)
	if err != nil {
		return nil, fmt.Errorf("hlbIPAM call failed: %w", err)
	}
	ipByID, vmIPByID := assignedAddresses(result)
	gatewayIPByID := gatewayAddresses(plan, result)

	nameByID := make(map[string]string, len(nodes))
	for _, n := range nodes {
		nameByID[n.ID.String()] = n.Name
	}
	resultByID := make(map[string]ipamRouterResult, len(result.Routers))
	for _, rr := range result.Routers {
		resultByID[rr.ID] = rr
	}
	for _, router := range plan.request.Routers {
		network := AddressNetwork{ID: router.ID, NodeID: router.ID, Key: addressPlanLAN, Kind: "router", DHCPEnabled: router.DHCPEnabled}
		if port, ok := plan.portByRouterID[router.ID]; ok {
			network.NodeID, network.Key, network.Kind = port.nodeID, port.handle, "port"
		} else if nodeID, ok := plan.natNodeByRouterID[router.ID]; ok {
			network.NodeID, network.Kind = nodeID, "nat"
		}
		label := network.Key
		if label == addressPlanLAN {
			label = "LAN"
		}
		network.Name = nameByID[network.NodeID] + " · " + label
		if router.Plan != nil {
			network.Plan = *router.Plan
		}
		network.Subnet, network.Gateway = router.Subnet, router.GatewayIP
		if rr, ok := resultByID[router.ID]; ok {
			network.Subnet, network.Gateway = rr.Subnet, rr.GatewayIP
			network.DHCPPool = dhcpPoolOf(&rr)
			network.Capacity, network.Assigned = rr.Capacity, rr.Assigned
			network.HostStart, network.HostBlock = rr.HostStart, rr.HostBlock
			network.Free = max(rr.Capacity-rr.Assigned-rr.DHCPSize, 0)
		}
		network.Subnet = networkCIDR(network.Subnet)
		view.Networks = append(view.Networks, network)
	}

	networkByNode := make(map[string]string, len(result.Nodes))
	for _, nr := range result.Nodes {
		if nr.RouterID != "" {
			networkByNode[nr.ID] = nr.RouterID
		}
	}
	sentGuests := map[string]bool{}
	for _, node := range plan.request.Nodes {
		for _, vm := range node.VMs {
			sentGuests[vm.ID] = true
		}
	}
	networkOf := func(id string) *string {
		if network, ok := networkByNode[id]; ok {
			return &network
		}
		return nil
	}
	for _, n := range nodes {
		nid := n.ID.String()
		if !nonNetworkTypes[n.Type] {
			mode := addressModeAuto
			if !plan.realGatewayIDs[nid] {
				mode = plan.detailsByID[nid].mode()
			}
			view.Entries = append(view.Entries, AddressEntry{
				ID: nid, Kind: "node", Name: n.Name, Type: n.Type, NetworkID: networkOf(nid),
				Mode: mode, IP: plan.addressAfter(n, ipByID, gatewayIPByID),
			})
		}
		if multiNICNodeTypes[n.Type] {
			details := readNodeDetails(n)
			for _, handle := range secondaryHandles(n.Type, details) {
				pid := nid + ":" + handle
				view.Entries = append(view.Entries, AddressEntry{
					ID: pid, Kind: "interface", HostID: nid, Name: interfaceName(n.Name, handle),
					Type: interfaceType(handle), NetworkID: networkOf(pid),
					Mode: hostIfaceOf(details, handle).Mode, IP: ipByID[pid],
				})
			}
		}
		for _, vm := range n.VirtualMachines {
			vmid := vm.ID.String()
			entry := AddressEntry{
				ID: vmid, Kind: "guest", HostID: nid, Name: vm.Name, Type: vm.Type,
				Mode: storedAddressMode(vm.Details), IP: vmIPByID[vmid],
			}
			if sentGuests[vmid] {
				entry.NetworkID = networkOf(nid)
			}
			view.Entries = append(view.Entries, entry)
		}
	}

	for _, issue := range result.Conflicts {
		view.Issues = append(view.Issues, AddressIssue{NodeID: issue.NodeID, Message: issue.Message, Level: "error"})
	}
	for _, issue := range result.Warnings {
		view.Issues = append(view.Issues, AddressIssue{NodeID: issue.NodeID, Message: issue.Message, Level: "warning"})
	}
	if settings := ReadIPv6Settings(build.Settings); settings.Enabled {
		build.Nodes = nodes
		applyIPv6(view, &build, settings)
	}
	return view, nil
}

// callZones reads the default placement of each device type from hlbIPAM.
func (s *IPService) callZones() (map[string]AddressZone, error) {
	url := s.ipamURL + "/api/v1/zones"
	resp, err := s.client.Get(url)
	if err != nil {
		return nil, fmt.Errorf("GET %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, fmt.Errorf("hlbIPAM returned %d: %s", resp.StatusCode, string(errBody))
	}
	var payload struct {
		Zones map[string]AddressZone `json:"zones"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("decode zones: %w", err)
	}
	if payload.Zones == nil {
		payload.Zones = map[string]AddressZone{}
	}
	return payload.Zones, nil
}

// networkCIDR turns a gateway with its mask, as hlbIPAM answers it
// ("192.168.1.1/24" or "192.168.1.1/255.255.255.0"), into the network
// ("192.168.1.0/24"). A value it cannot read is returned unchanged.
func networkCIDR(subnet string) string {
	address, mask, _ := strings.Cut(subnet, "/")
	if prefix, _, ok := gatewayNetwork(address, mask); ok {
		return prefix.Masked().String()
	}
	return subnet
}
