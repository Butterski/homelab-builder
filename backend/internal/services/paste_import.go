package services

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/importers"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/stacks"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// PasteImportRequest is pasted output of another tool to turn into a proposal.
type PasteImportRequest struct {
	Format string `json:"format"` // nmap | compose | opnsense | pfsense
	Text   string `json:"text"`
	HostID string `json:"host_id"` // compose only
}

// PasteImportResult says whether a proposal was made.
type PasteImportResult struct {
	Outcome    string   `json:"outcome"` // proposal | nothing
	ProposalID string   `json:"proposal_id,omitempty"`
	Summary    string   `json:"summary"`
	Notes      []string `json:"notes"` // items left out, and addresses left to the plan
}

// ErrPasteInput marks a paste that cannot be read; errors.As a *PasteInputError
// gives the reason.
var ErrPasteInput = errors.New("paste input")

// PasteInputError is a reason the paste was refused.
type PasteInputError struct{ Reason string }

func (e *PasteInputError) Error() string        { return "paste input: " + e.Reason }
func (e *PasteInputError) Is(target error) bool { return target == ErrPasteInput }

func pasteInput(reason string) error { return &PasteInputError{Reason: reason} }

const (
	pasteOutcomeProposal = "proposal"
	pasteOutcomeNothing  = "nothing"
	maxPastedNameRunes   = 40
)

type PasteImportService struct {
	db        *gorm.DB
	builds    *BuildService
	proposals *ProposalService
}

func NewPasteImportService(db *gorm.DB, builds *BuildService, proposals *ProposalService) *PasteImportService {
	return &PasteImportService{db: db, builds: builds, proposals: proposals}
}

// pasteState collects the operations and notes of one import.
type pasteState struct {
	ips  map[string]string // address -> name of what holds it
	macs map[string]string // lower-case MAC -> name
	// gateways maps the addresses of routers and firewalls in the plan (node
	// IP and port addresses) to their names.
	gateways map[string]string
	routers  []NodeDTO
	ops      []TopologyOp
	notes    []string
}

func newPasteState(input SyncGraphInput) *pasteState {
	st := &pasteState{ips: map[string]string{}, macs: map[string]string{}, gateways: map[string]string{}, notes: []string{}}
	for _, node := range input.Nodes {
		st.remember(node.IP, node.MacAddress, node.Name)
		if node.Type == "router" || node.Type == "firewall" {
			if ip := strings.TrimSpace(node.IP); ip != "" {
				st.gateways[ip] = node.Name
			}
			for _, port := range wiring.ReadPortConfig(node.Details) {
				if ip, _, ok := strings.Cut(port.Address, "/"); ok && ip != "" {
					st.gateways[ip] = node.Name
				}
			}
		}
		if node.Type == "router" {
			st.routers = append(st.routers, node)
		}
		for _, vm := range node.VMs {
			st.remember(vm.IP, vm.MacAddress, vm.Name)
			if static, _ := vm.Details["static_ip"].(string); static != "" {
				st.remember(static, "", vm.Name)
			}
		}
	}
	return st
}

func (st *pasteState) remember(ip, mac, name string) {
	if ip = strings.TrimSpace(ip); ip != "" {
		st.ips[ip] = name
	}
	if mac = strings.ToLower(strings.TrimSpace(mac)); mac != "" {
		st.macs[mac] = name
	}
}

// known notes and reports an item whose address or MAC is already planned.
func (st *pasteState) known(item, ip, mac string) bool {
	name, ok := st.ips[ip]
	if !ok || ip == "" {
		name, ok = st.macs[strings.ToLower(mac)]
		ok = ok && mac != ""
	}
	if ok {
		st.notes = append(st.notes, fmt.Sprintf("%s: already in the plan as %s", item, name))
	}
	return ok
}

// add appends op unless the proposal is full.
func (st *pasteState) add(item string, op TopologyOp) bool {
	if len(st.ops) >= MaxTopologyOps {
		st.notes = append(st.notes, fmt.Sprintf("%s: not imported, a proposal holds at most %d changes", item, MaxTopologyOps))
		return false
	}
	st.ops = append(st.ops, op)
	return true
}

// address is the IP to pin, or nil when the address lies in a router's DHCP pool.
func (st *pasteState) address(ip, name string) *string {
	for _, router := range st.routers {
		if inDHCPPool(router, ip) {
			st.notes = append(st.notes, fmt.Sprintf("%s: inside the DHCP pool of %s, so the plan gives %s an address", ip, router.Name, name))
			return nil
		}
	}
	return &ip
}

// addDevice adds one scanned or reserved device.
func (st *pasteState) addDevice(ref, item, name, ip, mac, nodeType, category string) {
	if st.known(item, ip, mac) {
		return
	}
	op := TopologyOp{Op: "add_node", Ref: ref, Type: nodeType, Name: strPointer(name), IP: st.address(ip, name)}
	if mac != "" {
		op.MacAddress = strPointer(mac)
	}
	if nodeType == "device" && category != "" {
		op.Details = map[string]any{"category": category}
	}
	if st.add(item, op) {
		st.remember(ip, mac, name)
	}
}

func strPointer(s string) *string { return &s }

func cutRunes(s string, limit int) string {
	s = strings.TrimSpace(s)
	if runes := []rune(s); len(runes) > limit {
		return strings.TrimSpace(string(runes[:limit]))
	}
	return s
}

func sortByIPv4[T any](items []T, ip func(T) string) {
	sort.SliceStable(items, func(i, j int) bool {
		a, _ := ipv4Number(ip(items[i]))
		b, _ := ipv4Number(ip(items[j]))
		return a < b
	})
}

// Import reads the paste and stores what is new as a pending proposal of the build.
func (s *PasteImportService) Import(userID, buildID uuid.UUID, req PasteImportRequest) (*PasteImportResult, error) {
	build, err := s.builds.GetOwned(buildID, userID)
	if err != nil {
		return nil, err
	}
	input, err := BuildToSyncInput(build)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.Text) == "" {
		return nil, pasteInput("paste the output to import")
	}
	st := newPasteState(input)
	raw := []byte(req.Text)

	var summary, label string
	switch req.Format {
	case "nmap":
		hosts, err := importers.ParseNmap(raw)
		if err != nil {
			return nil, pasteInput(err.Error())
		}
		sortByIPv4(hosts, func(h importers.ScannedHost) string { return h.IP })
		for i, host := range hosts {
			name := nmapName(host)
			nodeType, category := importers.GuessType(host.Vendor, host.Hostname)
			st.addDevice(fmt.Sprintf("scan%d", i+1), fmt.Sprintf("%s (%s)", host.IP, name), name, host.IP, host.MAC, nodeType, category)
		}
		label, summary = "nmap scan", fmt.Sprintf("Import from an nmap scan: %d devices", len(st.ops))
	case "compose":
		host, err := s.composeOps(st, input, userID, req)
		if err != nil {
			return nil, err
		}
		label, summary = "Docker Compose", fmt.Sprintf("Import from Docker Compose: %d containers on %s", len(st.ops), host)
	case "opnsense", "pfsense":
		config, err := importers.ParseFirewall(raw, req.Format)
		if err != nil {
			return nil, pasteInput(err.Error())
		}
		label = map[string]string{"opnsense": "OPNsense", "pfsense": "pfSense"}[req.Format]
		if firewallOps(st, config, label) {
			summary = fmt.Sprintf("Import from %s: the firewall and %d devices", label, len(st.ops)-1)
		} else {
			summary = fmt.Sprintf("Import from %s: %d devices", label, len(st.ops))
		}
	default:
		return nil, pasteInput("choose nmap, compose, opnsense or pfsense as the format")
	}

	if len(st.ops) == 0 {
		return &PasteImportResult{Outcome: pasteOutcomeNothing, Summary: "Nothing new: everything in the paste is already in the plan.", Notes: st.notes}, nil
	}
	proposal, err := s.proposals.Propose(ProposeInput{
		BuildID: buildID, UserID: userID, Source: ProposalSourceImport, SourceLabel: label, Summary: summary, Ops: st.ops,
	})
	if err != nil {
		return nil, err
	}
	return &PasteImportResult{Outcome: pasteOutcomeProposal, ProposalID: proposal.ID.String(), Summary: summary, Notes: st.notes}, nil
}

func nmapName(host importers.ScannedHost) string {
	if label, _, _ := strings.Cut(strings.TrimSpace(host.Hostname), "."); label != "" {
		return cutRunes(label, maxPastedNameRunes)
	}
	if vendor := cutRunes(host.Vendor, maxPastedNameRunes); vendor != "" {
		return vendor
	}
	return "Device " + host.IP
}

// composeOps adds one container guest per service of the Compose file and
// returns the host's name.
func (s *PasteImportService) composeOps(st *pasteState, input SyncGraphInput, userID uuid.UUID, req PasteImportRequest) (string, error) {
	var host *NodeDTO
	for i := range input.Nodes {
		node := &input.Nodes[i]
		if node.ID == req.HostID && guestHostNodeTypes[node.Type] && node.Type != "router" {
			host = node
		}
	}
	if host == nil {
		return "", pasteInput("choose the host the containers run on")
	}
	services, err := importers.ParseCompose([]byte(req.Text))
	if err != nil {
		return "", pasteInput(err.Error())
	}
	taken := map[string]string{}
	for _, vm := range host.VMs {
		taken[strings.ToLower(vm.Name)] = vm.Name
	}
	// pasted holds the names this paste already added: a second service of
	// the same image takes its compose service name instead.
	pasted := map[string]bool{}
	for _, service := range services {
		name := service.Name
		entry, known := stacks.ByImage(service.Image)
		if known && !pasted[strings.ToLower(cutRunes(entry.Name, maxNameLength))] {
			name = entry.Name
		}
		name = cutRunes(name, maxNameLength)
		if existing, ok := taken[strings.ToLower(name)]; ok {
			st.notes = append(st.notes, fmt.Sprintf("%s: already in the plan as %s", service.Name, existing))
			continue
		}
		op := TopologyOp{Op: "add_vm", Host: host.ID, Type: "container", Name: strPointer(name)}
		if known {
			op.CatalogServiceID = s.catalogServiceID(entry.Name, userID)
		} else {
			image := service.Image
			if image == "" {
				image = "its image"
			}
			st.notes = append(st.notes, fmt.Sprintf("%s: %s is not in the service library, so its ports are unknown", service.Name, image))
		}
		if st.add(service.Name, op) {
			taken[strings.ToLower(name)] = name
			pasted[strings.ToLower(name)] = true
		}
	}
	return host.Name, nil
}

// catalogServiceID is the id of the active catalog service with this name the
// user may use, or "".
func (s *PasteImportService) catalogServiceID(name string, userID uuid.UUID) string {
	var service models.Service
	err := s.db.Select("id").
		Where("LOWER(name) = LOWER(?) AND is_active = ? AND ((user_id IS NULL AND visibility = ?) OR user_id = ?)", name, true, "public", userID).
		Order("user_id NULLS FIRST").First(&service).Error
	if err != nil {
		return ""
	}
	return service.ID.String()
}

// firewallInterfaceOrder puts lan first, then opt1, opt2... by number, then the rest by key.
func firewallInterfaceOrder(key string) (int, int, string) {
	if key == "lan" {
		return 0, 0, key
	}
	if rest, ok := strings.CutPrefix(key, "opt"); ok {
		if n, err := strconv.Atoi(rest); err == nil {
			return 1, n, key
		}
	}
	return 2, 0, key
}

func firewallPort(iface importers.FirewallInterface, role string, st *pasteState) map[string]any {
	settings := map[string]any{"role": role}
	if role != "wan" && strings.Contains(strings.ToLower(iface.Key+" "+iface.Name), "dmz") {
		settings["role"] = "dmz"
	}
	if iface.Address != "" {
		address := fmt.Sprintf("%s/%d", iface.Address, iface.Prefix)
		if wiring.IsIPv4CIDR(address) {
			settings["address"] = address
		} else {
			st.notes = append(st.notes, fmt.Sprintf("%s: the address %s is left out, a port address needs a prefix of 8 to 30", iface.Name, address))
		}
	}
	if role != "wan" {
		settings["dhcp"] = iface.DHCPServer
	}
	if iface.VLAN > 0 && iface.VLAN <= 4094 {
		settings["untagged_vlan"] = iface.VLAN
	}
	if comment := cutRunes(iface.Name, 80); comment != "" {
		settings["comment"] = comment
	}
	return settings
}

// firewallOps adds the firewall, unless one of its interface addresses
// belongs to a router or firewall already in the plan, then its reservations.
// It reports whether the firewall was added.
func firewallOps(st *pasteState, config *importers.FirewallConfig, label string) bool {
	var inside []importers.FirewallInterface
	ports := map[string]map[string]any{}
	for _, iface := range config.Interfaces {
		if iface.Key == "wan" {
			ports["target-0"] = firewallPort(iface, "wan", st)
		} else if iface.Enabled {
			inside = append(inside, iface)
		}
	}
	sort.SliceStable(inside, func(i, j int) bool {
		ag, an, ak := firewallInterfaceOrder(inside[i].Key)
		bg, bn, bk := firewallInterfaceOrder(inside[j].Key)
		if ag != bg {
			return ag < bg
		}
		if an != bn {
			return an < bn
		}
		return ak < bk
	})
	count := min(max(1+len(inside), 2), 96)
	for i, iface := range inside {
		if i >= count {
			break
		}
		ports[fmt.Sprintf("eth%d", i)] = firewallPort(iface, "lan", st)
	}
	name := cutRunes(config.Hostname, maxNameLength)
	if name == "" {
		name = label
	}
	existing := ""
	for _, iface := range config.Interfaces {
		if gateway, ok := st.gateways[iface.Address]; ok && iface.Address != "" {
			existing = gateway
			break
		}
	}
	added := false
	if existing != "" {
		st.notes = append(st.notes, fmt.Sprintf("%s: already in the plan as %s", name, existing))
	} else {
		added = st.add(name, TopologyOp{
			Op: "add_node", Ref: "fw", Type: "firewall", Name: strPointer(name),
			Details: map[string]any{"ports": count}, PortConfig: ports,
		})
	}

	maps := make([]importers.StaticMap, 0, len(config.StaticMaps))
	for _, m := range config.StaticMaps {
		if m.IP == "" {
			st.notes = append(st.notes, fmt.Sprintf("%s: the reservation has no IPv4 address", firstNonEmpty(m.Hostname, m.Description, m.MAC)))
			continue
		}
		maps = append(maps, m)
	}
	sortByIPv4(maps, func(m importers.StaticMap) string { return m.IP })
	for i, m := range maps {
		name := cutRunes(firstNonEmpty(m.Hostname, m.Description), maxPastedNameRunes)
		if name == "" {
			name = "Device " + m.IP
		}
		nodeType, category := importers.GuessType("", m.Hostname)
		st.addDevice(fmt.Sprintf("map%d", i+1), fmt.Sprintf("%s (%s)", m.IP, name), name, m.IP, m.MAC, nodeType, category)
	}
	return added
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}
