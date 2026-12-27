package services

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/netip"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// IPv6 modes of a device. The address of a static device mirrors its IPv4
// host part unless details.ipv6_address overrides it.
const (
	ipv6ModeStatic = "static"
	ipv6ModeSLAAC  = "slaac"
	ipv6ModeDHCPv6 = "dhcpv6"
	ipv6ModeNone   = "none"
)

var ipv6Modes = map[string]bool{ipv6ModeStatic: true, ipv6ModeSLAAC: true, ipv6ModeDHCPv6: true, ipv6ModeNone: true}

var ipv6NetworkIDPattern = regexp.MustCompile(`^[0-9a-f-]{36}(:[a-z0-9-]{1,16})?$`)

const ipv6PrefixError = "settings.ipv6.prefix must be an IPv6 network such as fd12:3456:789a::/48 (64 bits at most)"

// IPv6Settings is settings.ipv6 of a build.
type IPv6Settings struct {
	Enabled bool           `json:"enabled"`
	Prefix  string         `json:"prefix"`
	Subnets map[string]int `json:"subnets"`
}

// ReadIPv6Settings reads settings.ipv6 of stored build settings; the zero
// value when it is absent or unreadable.
func ReadIPv6Settings(raw json.RawMessage) IPv6Settings {
	var settings struct {
		IPv6 IPv6Settings `json:"ipv6"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &settings)
	}
	return settings.IPv6
}

// prefix is the parsed prefix of enabled settings; false when IPv6 is off
// or the prefix is not usable.
func (s IPv6Settings) prefix() (netip.Prefix, bool) {
	if !s.Enabled {
		return netip.Prefix{}, false
	}
	prefix, err := parseIPv6Prefix(s.Prefix)
	return prefix, err == nil
}

func parseIPv6Prefix(value string) (netip.Prefix, error) {
	prefix, err := netip.ParsePrefix(strings.TrimSpace(value))
	if err != nil || !prefix.Addr().Is6() || prefix.Addr().Is4In6() || prefix.Addr().Zone() != "" ||
		prefix.Bits() < 1 || prefix.Bits() > 64 || prefix != prefix.Masked() {
		return netip.Prefix{}, errors.New(ipv6PrefixError)
	}
	return prefix, nil
}

// subnetCapacity is how many /64 subnet ids a prefix offers, at most 65536.
func subnetCapacity(bits int) int {
	if 64-bits >= 16 {
		return 65536
	}
	return 1 << (64 - bits)
}

// validateIPv6Settings checks settings.ipv6 of a save.
func validateIPv6Settings(raw any) error {
	object, ok := raw.(map[string]any)
	if !ok {
		return errors.New("settings.ipv6 must be an object")
	}
	enabled := false
	if value, present := object["enabled"]; present {
		flag, isBool := value.(bool)
		if !isBool {
			return errors.New("settings.ipv6.enabled must be true or false")
		}
		enabled = flag
	}
	capacity := 65536
	prefixValue, present := object["prefix"]
	text, isString := prefixValue.(string)
	if present && !isString {
		return errors.New(ipv6PrefixError)
	}
	if enabled || strings.TrimSpace(text) != "" {
		prefix, err := parseIPv6Prefix(text)
		if err != nil {
			return err
		}
		capacity = subnetCapacity(prefix.Bits())
	}
	value, present := object["subnets"]
	if !present || value == nil {
		return nil
	}
	subnets, ok := value.(map[string]any)
	if !ok {
		return errors.New("settings.ipv6.subnets: must be an object keyed by network")
	}
	keys := make([]string, 0, len(subnets))
	for key := range subnets {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	usedBy := map[int]string{}
	for _, key := range keys {
		if !ipv6NetworkIDPattern.MatchString(key) {
			return fmt.Errorf("settings.ipv6.subnets: %q is not a network", key)
		}
		number, isNumber := subnets[key].(float64)
		if !isNumber || number != math.Trunc(number) || number < 0 || number > float64(capacity-1) {
			return fmt.Errorf("settings.ipv6.subnets: the subnet of %s must be a whole number from 0 to %d", key, capacity-1)
		}
		id := int(number)
		if other, taken := usedBy[id]; taken {
			return fmt.Errorf("settings.ipv6.subnets: %s and %s both use subnet %d", other, key, id)
		}
		usedBy[id] = key
	}
	return nil
}

// validateIPv6Device checks ipv6_mode and ipv6_address of node, guest or
// interface details.
func validateIPv6Device(details map[string]any) error {
	if value, present := details["ipv6_mode"]; present && value != nil {
		mode, ok := value.(string)
		if !ok || !ipv6Modes[mode] {
			return errors.New("ipv6_mode must be static, slaac, dhcpv6 or none")
		}
	}
	if value, present := details["ipv6_address"]; present && value != nil {
		text, ok := value.(string)
		if !ok {
			return errors.New("ipv6_address must be a global or unique local IPv6 address")
		}
		if text = strings.TrimSpace(text); text != "" {
			if _, ok := parseIPv6Host(text); !ok {
				return errors.New("ipv6_address must be a global or unique local IPv6 address")
			}
		}
	}
	return nil
}

// parseIPv6Host parses a global or unique local IPv6 address.
func parseIPv6Host(text string) (netip.Addr, bool) {
	addr, err := netip.ParseAddr(strings.TrimSpace(text))
	if err != nil || !addr.Is6() || addr.Is4In6() || addr.Zone() != "" || !addr.IsGlobalUnicast() {
		return netip.Addr{}, false
	}
	return addr, true
}

// defaultIPv6Mode is the IPv6 mode a device takes from its IPv4 mode.
func defaultIPv6Mode(ipv4Mode string) string {
	switch ipv4Mode {
	case addressModeDHCP:
		return ipv6ModeSLAAC
	case addressModeNone:
		return ipv6ModeNone
	}
	return ipv6ModeStatic
}

// ipv6Choice reads the IPv6 mode and override of device details.
func ipv6Choice(details map[string]any, ipv4Mode string) (mode, override string) {
	mode, _ = details["ipv6_mode"].(string)
	if !ipv6Modes[mode] {
		mode = defaultIPv6Mode(ipv4Mode)
	}
	override, _ = details["ipv6_address"].(string)
	return mode, strings.TrimSpace(override)
}

// defaultSubnetIDs: explicit ids first; every other network, in the order given, takes the smallest unused id from 0.
func defaultSubnetIDs(networkIDs []string, explicit map[string]int) map[string]int {
	out := make(map[string]int, len(networkIDs))
	// Only networks that exist reserve their explicit id: a stale key reserves nothing.
	used := make(map[int]bool, len(explicit))
	for _, networkID := range networkIDs {
		if id, ok := explicit[networkID]; ok {
			used[id] = true
		}
	}
	next := 0
	for _, networkID := range networkIDs {
		if id, ok := explicit[networkID]; ok {
			out[networkID] = id
			continue
		}
		for used[next] {
			next++
		}
		out[networkID] = next
		used[next] = true
	}
	return out
}

// net64 puts the subnet id into the bits between the prefix and /64.
func net64(prefix netip.Prefix, id int) netip.Prefix {
	bytes := prefix.Masked().Addr().As16()
	high := binary.BigEndian.Uint64(bytes[:8]) | uint64(id)
	binary.BigEndian.PutUint64(bytes[:8], high)
	clear(bytes[8:])
	return netip.PrefixFrom(netip.AddrFrom16(bytes), 64)
}

// mirrorAddress writes the IPv4 host offset in decimal into the interface id, four digits per group from the right:
// offset 150 -> <net>::150, 1234 -> <net>::1234, 12345 -> <net>::1:2345.
func mirrorAddress(network netip.Prefix, ipv4, subnetV4 string) (netip.Addr, bool) {
	addr, err := netip.ParseAddr(strings.TrimSpace(ipv4))
	if err != nil || !addr.Is4() {
		return netip.Addr{}, false
	}
	subnet, err := netip.ParsePrefix(strings.TrimSpace(subnetV4))
	if err != nil || !subnet.Addr().Is4() || !subnet.Contains(addr) {
		return netip.Addr{}, false
	}
	base, host := subnet.Masked().Addr().As4(), addr.As4()
	offset := binary.BigEndian.Uint32(host[:]) - binary.BigEndian.Uint32(base[:])
	if offset == 0 {
		return netip.Addr{}, false
	}
	var id uint64
	digits := strconv.FormatUint(uint64(offset), 10)
	for shift := 0; digits != ""; shift += 16 {
		cut := max(len(digits)-4, 0)
		group, _ := strconv.ParseUint(digits[cut:], 16, 16)
		id |= group << shift
		digits = digits[:cut]
	}
	bytes := network.Masked().Addr().As16()
	binary.BigEndian.PutUint64(bytes[8:], id)
	return netip.AddrFrom16(bytes), true
}

// ipv6Planner gives networks their /64 and devices their IPv6 address.
type ipv6Planner struct {
	nets map[string]netip.Prefix // network id -> /64
	v4   map[string]string       // network id -> IPv4 subnet
}

// newIPv6Planner numbers the networks, given in the order of the hlbIPAM
// routers with their IPv4 subnets. False when IPv6 is off.
func newIPv6Planner(settings IPv6Settings, networkIDs, subnets []string) (*ipv6Planner, bool) {
	prefix, ok := settings.prefix()
	if !ok {
		return nil, false
	}
	capacity := subnetCapacity(prefix.Bits())
	ids := defaultSubnetIDs(networkIDs, settings.Subnets)
	p := &ipv6Planner{nets: make(map[string]netip.Prefix, len(networkIDs)), v4: make(map[string]string, len(networkIDs))}
	for i, networkID := range networkIDs {
		if id := ids[networkID]; id >= 0 && id < capacity {
			p.nets[networkID] = net64(prefix, id)
			p.v4[networkID] = subnets[i]
		}
	}
	return p, true
}

// network is the /64 of a device: of its network, or of the network it gates.
func (p *ipv6Planner) network(networkID, deviceID string) (string, bool) {
	if _, ok := p.nets[networkID]; ok {
		return networkID, true
	}
	if _, ok := p.nets[deviceID]; ok {
		return deviceID, true
	}
	return "", false
}

// address is the IPv6 address of a device in a static mode: its override,
// else the mirror of its IPv4 address. outside names the /64 an override
// does not lie in.
func (p *ipv6Planner) address(networkID, ipv4, mode, override string) (address, outside string) {
	if mode != ipv6ModeStatic {
		return "", ""
	}
	network, known := p.nets[networkID]
	if override != "" {
		addr, ok := parseIPv6Host(override)
		if !ok {
			return "", ""
		}
		if known && !network.Contains(addr) {
			outside = network.String()
		}
		return addr.String(), outside
	}
	if !known {
		return "", ""
	}
	if addr, ok := mirrorAddress(network, ipv4, p.v4[networkID]); ok {
		return addr.String(), ""
	}
	return "", ""
}

// applyIPv6 gives the networks of an address plan their /64 and its entries
// their IPv6 mode and address. Networks are numbered in plan order, which
// is the order of the hlbIPAM routers, as CalculateNetwork numbers them.
func applyIPv6(plan *AddressPlan, build *models.Build, settings IPv6Settings) {
	ids := make([]string, len(plan.Networks))
	subnets := make([]string, len(plan.Networks))
	for i, network := range plan.Networks {
		ids[i], subnets[i] = network.ID, network.Subnet
	}
	planner, ok := newIPv6Planner(settings, ids, subnets)
	if !ok {
		return
	}
	prefix, _ := settings.prefix()
	plan.IPv6 = &AddressPlanIPv6{Enabled: true, Prefix: prefix.String()}
	for i := range plan.Networks {
		if network, ok := planner.nets[plan.Networks[i].ID]; ok {
			plan.Networks[i].IPv6Prefix = network.String()
		}
	}

	nodeDetails := map[string]map[string]any{}
	guests := map[string]models.VirtualMachine{}
	for _, node := range build.Nodes {
		details, _ := detailsMap(node.Details)
		nodeDetails[node.ID.String()] = details
		for _, vm := range node.VirtualMachines {
			guests[vm.ID.String()] = vm
		}
	}
	networkOf := map[string]string{}
	for i := range plan.Entries {
		entry := &plan.Entries[i]
		networkID := ""
		if entry.NetworkID != nil {
			networkID = *entry.NetworkID
		} else if entry.Kind == "guest" {
			networkID = networkOf[entry.HostID]
		}
		networkID, _ = planner.network(networkID, entry.ID)
		if entry.Kind == "node" {
			networkOf[entry.ID] = networkID
		}
		var details map[string]any
		switch entry.Kind {
		case "node":
			details = nodeDetails[entry.ID]
		case "interface":
			_, handle, _ := strings.Cut(entry.ID, ":")
			ifaces, _ := nodeDetails[entry.HostID]["host_ifaces"].(map[string]any)
			details, _ = ifaces[handle].(map[string]any)
		case "guest":
			vm := guests[entry.ID]
			details, _ = detailsMap(vm.Details)
			if vm.Type == "container" && !isMacvlanGuest(vm) {
				entry.IPv6Mode = ipv6ModeNone
				continue
			}
		}
		mode, override := ipv6Choice(details, normalizeAddressMode(entry.Mode))
		entry.IPv6Mode = mode
		address, outside := planner.address(networkID, entry.IP, mode, override)
		entry.IPv6 = address
		if outside != "" {
			nodeID := entry.ID
			if entry.HostID != "" {
				nodeID = entry.HostID
			}
			plan.Issues = append(plan.Issues, AddressIssue{
				NodeID: nodeID, Level: "warning",
				Message: fmt.Sprintf("The IPv6 address of %s lies outside %s", entry.Name, outside),
			})
		}
	}
}

// withIPv6 writes the derived details.ipv6 of a node, or removes it.
func withIPv6(raw json.RawMessage, address string) (json.RawMessage, error) {
	details := map[string]any{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &details); err != nil || details == nil {
			return raw, nil
		}
	}
	if address == "" {
		if _, had := details["ipv6"]; !had {
			return raw, nil
		}
		delete(details, "ipv6")
	} else {
		if details["ipv6"] == address {
			return raw, nil
		}
		details["ipv6"] = address
	}
	return json.Marshal(details)
}

// calculatedIPv6Planner numbers the networks of a calculation as
// AddressPlan does: in the order of the hlbIPAM routers.
func calculatedIPv6Planner(settings IPv6Settings, plan ipamPlan, result *ipamResponse) (*ipv6Planner, bool) {
	if !settings.Enabled {
		return nil, false
	}
	subnetByID := make(map[string]string, len(result.Routers))
	for _, rr := range result.Routers {
		subnetByID[rr.ID] = rr.Subnet
	}
	ids := make([]string, len(plan.request.Routers))
	subnets := make([]string, len(plan.request.Routers))
	for i, router := range plan.request.Routers {
		ids[i], subnets[i] = router.ID, networkCIDR(router.Subnet)
		if subnet, ok := subnetByID[router.ID]; ok {
			subnets[i] = networkCIDR(subnet)
		}
	}
	return newIPv6Planner(settings, ids, subnets)
}
