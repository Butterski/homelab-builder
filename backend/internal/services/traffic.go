package services

import (
	"fmt"
	"net/netip"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
)

const (
	CellAll   = "all"
	CellNone  = "none"
	CellPorts = "ports"

	cellSourceRule    = "rule"
	cellSourceDefault = "default"
)

// TrafficZone is one network of the build, or the Internet.
type TrafficZone struct {
	ID       string        `json:"id"`
	Name     string        `json:"name"`
	Kind     string        `json:"kind"`
	Role     string        `json:"role"`
	Subnet   string        `json:"subnet"`
	Members  int           `json:"members"`
	Services []ZoneService `json:"services"`
}

// ZoneService is a guest that listens on known ports in a zone.
type ZoneService struct {
	GuestID string   `json:"guest_id"`
	HostID  string   `json:"host_id"`
	Name    string   `json:"name"`
	Ports   []string `json:"ports"`
}

// TrafficCell says what one zone may reach in another.
type TrafficCell struct {
	From    string   `json:"from"`
	To      string   `json:"to"`
	Allowed string   `json:"allowed"`
	Ports   []string `json:"ports"`
	Source  string   `json:"source"`
}

// TrafficIssue is something the traffic rules get in the way of, or leave open.
type TrafficIssue struct {
	Code    string `json:"code"`
	Level   string `json:"level"`
	Message string `json:"message"`
	From    string `json:"from,omitempty"`
	To      string `json:"to,omitempty"`
	NodeID  string `json:"node_id,omitempty"`
}

// TrafficReport is the zone matrix of a build and what it means for the
// services planned there.
type TrafficReport struct {
	Revision uint64         `json:"revision"`
	Zones    []TrafficZone  `json:"zones"`
	Rules    []TrafficRule  `json:"rules"`
	Cells    []TrafficCell  `json:"cells"`
	Issues   []TrafficIssue `json:"issues"`
	Enabled  bool           `json:"enabled"`
}

// Cell returns the cell from one zone to another, if both exist.
func (r *TrafficReport) Cell(from, to string) (TrafficCell, bool) {
	for _, cell := range r.Cells {
		if cell.From == from && cell.To == to {
			return cell, true
		}
	}
	return TrafficCell{}, false
}

// cellCovers reports whether a cell lets proto/port through.
func cellCovers(cell TrafficCell, proto string, port int) bool {
	switch cell.Allowed {
	case CellAll:
		return true
	case CellPorts:
		for _, token := range parsePortTokens(cell.Ports) {
			if token.Covers(proto, port) {
				return true
			}
		}
	}
	return false
}

// zoneService is a guest's listening ports, placed in a zone.
type zoneService struct {
	guest   models.VirtualMachine
	hostID  string
	zoneID  string
	ports   []PortToken
	forward []PortToken
}

// TrafficReportFor computes the matrix of a build from its address plan.
// It reads only what it is given.
func TrafficReportFor(build *models.Build, plan *AddressPlan) *TrafficReport {
	return trafficReport(build, plan, publishedPortsByGuest(PlanDeployments(build, plan, buildLabels(build))))
}

// trafficReport is TrafficReportFor with the published container ports of
// the build's deployments already worked out.
func trafficReport(build *models.Build, plan *AddressPlan, published map[string][]PublishedPort) *TrafficReport {
	_, traffic := ReadNetworkSettings(build.Settings)
	report := &TrafficReport{
		Revision: build.Revision,
		Rules:    []TrafficRule{},
		Cells:    []TrafficCell{},
		Issues:   []TrafficIssue{},
		Enabled:  traffic != nil,
	}
	if traffic != nil {
		report.Rules = traffic.Rules
	}

	nodeByID := make(map[string]models.Node, len(build.Nodes))
	for _, node := range build.Nodes {
		nodeByID[node.ID.String()] = node
	}
	members := map[string]int{}
	entryNetwork := map[string]string{}
	for _, entry := range plan.Entries {
		if entry.NetworkID != nil {
			members[*entry.NetworkID]++
			entryNetwork[entry.ID] = *entry.NetworkID
		}
	}

	report.Zones = append(report.Zones, TrafficZone{ID: TrafficInternet, Name: "Internet", Kind: "internet", Role: "wan", Services: []ZoneService{}})
	zoneIndex := map[string]int{TrafficInternet: 0}
	sites := sitesOf(build.Nodes, build.Edges)
	siteByNode := siteOfNode(sites)
	for _, network := range plan.Networks {
		zone := TrafficZone{
			ID: network.ID, Name: network.Name, Kind: network.Kind, Role: "lan",
			Subnet: network.Subnet, Members: members[network.ID], Services: []ZoneService{},
		}
		gateway := nodeByID[network.NodeID]
		details := readNodeDetails(gateway)
		if zoneName, _ := details["network_zone"].(string); strings.EqualFold(zoneName, "dmz") {
			zone.Role = "dmz"
		}
		if network.Kind == "port" {
			port := wiring.ReadPortConfig(details)[network.Key]
			if port.Role == "dmz" {
				zone.Role = "dmz"
			}
			if port.UntaggedVLAN > 0 {
				zone.Name = fmt.Sprintf("%s · VLAN %d", zone.Name, port.UntaggedVLAN)
			}
		}
		if site := siteByNode[network.NodeID]; len(sites) > 1 && site != nil {
			zone.Name = site.Name + " · " + zone.Name
		}
		zoneIndex[zone.ID] = len(report.Zones)
		report.Zones = append(report.Zones, zone)
	}

	// Services by zone: a container answers on its host, a VM on its own address.
	var services []zoneService
	for _, node := range build.Nodes {
		hostID := node.ID.String()
		for _, vm := range node.VirtualMachines {
			ports := guestPorts(vm, published)
			if len(ports) == 0 {
				continue
			}
			zoneID := entryNetwork[hostID]
			if vm.Type != "container" || isMacvlanGuest(vm) {
				if own, ok := entryNetwork[vm.ID.String()]; ok {
					zoneID = own
				}
			}
			if _, ok := zoneIndex[zoneID]; !ok || zoneID == "" {
				continue
			}
			service := zoneService{guest: vm, hostID: hostID, zoneID: zoneID, ports: ports, forward: gameForwardPorts(vm)}
			services = append(services, service)
			listed := make([]string, len(ports))
			for i, port := range ports {
				listed[i] = port.String()
			}
			zone := &report.Zones[zoneIndex[zoneID]]
			zone.Services = append(zone.Services, ZoneService{GuestID: vm.ID.String(), HostID: hostID, Name: vm.Name, Ports: listed})
		}
	}

	// Cells: defaults, then the rules.
	ruleByPair := map[string]TrafficRule{}
	for i, rule := range report.Rules {
		_, fromKnown := zoneIndex[rule.From]
		_, toKnown := zoneIndex[rule.To]
		if !fromKnown || !toKnown {
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "rule_unknown_zone", Level: "warning", From: rule.From, To: rule.To,
				Message: "A traffic rule points at a network that no longer exists; remove it.",
			})
			continue
		}
		ruleByPair[rule.From+"\x00"+rule.To] = report.Rules[i]
	}
	report.Issues = append(report.Issues, vpnSubnetOverlaps(build.Edges, plan.Networks, siteByNode)...)
	for _, from := range report.Zones {
		for _, to := range report.Zones {
			if from.ID == to.ID {
				continue
			}
			cell := TrafficCell{From: from.ID, To: to.ID, Allowed: CellNone, Ports: []string{}, Source: cellSourceDefault}
			if to.ID == TrafficInternet {
				cell.Allowed = CellAll
			}
			if rule, ok := ruleByPair[from.ID+"\x00"+to.ID]; ok {
				cell.Source = cellSourceRule
				switch {
				case rule.Action == TrafficBlock:
					cell.Allowed = CellNone
				case len(rule.Ports) == 1 && strings.EqualFold(strings.TrimSpace(rule.Ports[0]), "any"):
					cell.Allowed = CellAll
				default:
					cell.Allowed = CellPorts
					for _, token := range parsePortTokens(rule.Ports) {
						cell.Ports = append(cell.Ports, token.String())
					}
				}
			}
			report.Cells = append(report.Cells, cell)
		}
	}

	zoneName := func(id string) string { return report.Zones[zoneIndex[id]].Name }

	// A game forwarded from the Internet needs its ports open to its zone.
	for _, service := range services {
		instance := guestGame(readGuestDetails(service.guest))
		if instance == nil || instance.Exposure != gaming.ExposurePortForward || len(service.forward) == 0 {
			continue
		}
		cell, _ := report.Cell(TrafficInternet, service.zoneID)
		var blocked []string
		for _, port := range service.forward {
			if !cellCovers(cell, port.Proto, port.From) {
				blocked = append(blocked, port.String())
			}
		}
		if len(blocked) > 0 {
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "port_forward_blocked", Level: "error", From: TrafficInternet, To: service.zoneID, NodeID: service.hostID,
				Message: fmt.Sprintf("%s is forwarded from the Internet, but the traffic rules block %s to %s.", service.guest.Name, strings.Join(blocked, ", "), zoneName(service.zoneID)),
			})
		}
	}

	for _, cell := range report.Cells {
		if cell.From == TrafficInternet && cell.Allowed == CellAll {
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "internet_open", Level: "warning", From: cell.From, To: cell.To,
				Message: fmt.Sprintf("Everything on the Internet may reach %s.", zoneName(cell.To)),
			})
		}
	}
	if _, ipv6On := ReadIPv6Settings(build.Settings).prefix(); ipv6On {
		for _, cell := range report.Cells {
			if cell.From != TrafficInternet || cell.To == TrafficInternet || cell.Allowed == CellNone {
				continue
			}
			ports := "every port"
			if cell.Allowed == CellPorts {
				ports = strings.Join(cell.Ports, ", ")
			}
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "ipv6_inbound_direct", Level: "info", From: cell.From, To: cell.To,
				Message: fmt.Sprintf("With IPv6, the rule from the Internet reaches every device in %s on %s, not only one forwarded host.", zoneName(cell.To), ports),
			})
		}
	}
	for _, cell := range report.Cells {
		if cell.To == TrafficInternet || cell.From == TrafficInternet || cell.Allowed != CellAll {
			continue
		}
		if report.Zones[zoneIndex[cell.From]].Role == "dmz" && report.Zones[zoneIndex[cell.To]].Role == "lan" {
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "dmz_to_lan", Level: "warning", From: cell.From, To: cell.To,
				Message: fmt.Sprintf("%s may reach %s on every port; a DMZ should reach only what it needs.", zoneName(cell.From), zoneName(cell.To)),
			})
		}
	}

	// Every network needs its DNS server.
	for _, service := range services {
		listensDNS := false
		for _, port := range service.ports {
			if port.Covers("udp", 53) {
				listensDNS = true
				break
			}
		}
		if !listensDNS {
			continue
		}
		for _, zone := range report.Zones[1:] {
			if zone.ID == service.zoneID || zone.Members == 0 {
				continue
			}
			cell, _ := report.Cell(zone.ID, service.zoneID)
			if !cellCovers(cell, "udp", 53) {
				report.Issues = append(report.Issues, TrafficIssue{
					Code: "dns_unreachable", Level: "warning", From: zone.ID, To: service.zoneID, NodeID: service.hostID,
					Message: fmt.Sprintf("Devices in %s cannot reach the DNS server %s in %s.", zone.Name, service.guest.Name, zoneName(service.zoneID)),
				})
			}
		}
	}

	// An opening nothing listens behind.
	for _, rule := range report.Rules {
		if rule.Action != TrafficAllow {
			continue
		}
		if _, ok := ruleByPair[rule.From+"\x00"+rule.To]; !ok {
			continue
		}
		var tokens []PortToken
		for _, token := range parsePortTokens(rule.Ports) {
			if token.Proto == "tcp" || token.Proto == "udp" {
				tokens = append(tokens, token)
			}
		}
		if len(tokens) == 0 {
			continue
		}
		heard := false
		for _, service := range services {
			if service.zoneID != rule.To {
				continue
			}
			for _, port := range service.ports {
				for _, token := range tokens {
					if token.Covers(port.Proto, port.From) {
						heard = true
					}
				}
			}
		}
		if !heard {
			listed := make([]string, len(tokens))
			for i, token := range tokens {
				listed[i] = token.String()
			}
			report.Issues = append(report.Issues, TrafficIssue{
				Code: "no_listener", Level: "info", From: rule.From, To: rule.To,
				Message: fmt.Sprintf("Nothing planned in %s listens on %s.", zoneName(rule.To), strings.Join(listed, ", ")),
			})
		}
	}
	return report
}

// TrafficReport reads the stored build and its address plan and computes its
// traffic matrix. Nothing is written.
func (s *IPService) TrafficReport(buildID uuid.UUID) (*TrafficReport, error) {
	build, err := NewBuildService(s.db).GetByID(buildID)
	if err != nil {
		return nil, err
	}
	decodeDetails(build.Nodes)
	plan, err := s.AddressPlan(buildID)
	if err != nil {
		return nil, err
	}
	return TrafficReportFor(build, plan), nil
}

// vpnSubnetOverlaps warns when a VPN joins two sites that use the same subnet:
// traffic between them cannot be routed.
func vpnSubnetOverlaps(edges []models.Edge, networks []AddressNetwork, siteByNode map[string]*Site) []TrafficIssue {
	issues := []TrafficIssue{}
	seen := map[string]bool{}
	for _, edge := range edges {
		if edge.Type != "vpn" {
			continue
		}
		a, b := siteByNode[edge.SourceNodeID.String()], siteByNode[edge.TargetNodeID.String()]
		if a == nil || b == nil || a.ID == b.ID {
			continue
		}
		for _, left := range networks {
			if siteByNode[left.NodeID] != a {
				continue
			}
			leftPrefix, err := netip.ParsePrefix(left.Subnet)
			if err != nil {
				continue
			}
			for _, right := range networks {
				if siteByNode[right.NodeID] != b {
					continue
				}
				rightPrefix, err := netip.ParsePrefix(right.Subnet)
				if err != nil || !leftPrefix.Masked().Overlaps(rightPrefix.Masked()) {
					continue
				}
				l, r := leftPrefix.Masked().String(), rightPrefix.Masked().String()
				key := min(a.ID+"\x00"+l, b.ID+"\x00"+r) + "\x00" + max(a.ID+"\x00"+l, b.ID+"\x00"+r)
				if seen[key] {
					continue
				}
				seen[key] = true
				message := fmt.Sprintf("%s and %s both use %s; traffic over the VPN between them cannot be routed.", a.Name, b.Name, l)
				if l != r {
					message = fmt.Sprintf("%s uses %s and %s uses %s, which overlap; traffic over the VPN between them cannot be routed.", a.Name, l, b.Name, r)
				}
				issues = append(issues, TrafficIssue{Code: "vpn_subnet_overlap", Level: "warning", Message: message})
			}
		}
	}
	return issues
}
