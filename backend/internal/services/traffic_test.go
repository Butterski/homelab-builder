package services

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

// trafficFixture is two networks: Home with a PC, and Lab with a server that
// runs Pi-hole and a Minecraft server forwarded from the Internet.
type trafficFixture struct {
	build        *models.Build
	plan         *AddressPlan
	zoneA, zoneB string
	server       string
}

func rawDetails(value any) json.RawMessage {
	raw, _ := json.Marshal(value)
	return raw
}

func newTrafficFixture() *trafficFixture {
	routerA, routerB, pc, server := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	pihole, minecraft := uuid.New(), uuid.New()
	empty := rawDetails(map[string]any{})
	build := &models.Build{
		ID: uuid.New(), Revision: 7, Settings: json.RawMessage(`{}`),
		Nodes: []models.Node{
			{ID: routerA, Type: "router", Name: "Home", Details: empty},
			{ID: routerB, Type: "router", Name: "Lab", Details: empty},
			{ID: pc, Type: "pc", Name: "Desk", Details: empty},
			{ID: server, Type: "server", Name: "PVE", Details: empty, VirtualMachines: []models.VirtualMachine{
				{ID: pihole, Name: "Pi-hole", Type: "lxc", Details: empty},
				{ID: minecraft, Name: "Survival", Type: "container", Details: rawDetails(map[string]any{
					"game": map[string]any{"profile": "minecraft_java", "players": 8, "exposure": "port_forward"},
				})},
			}},
		},
		// One site: the lab router sits behind the home router.
		Edges: []models.Edge{
			{SourceNodeID: routerA, TargetNodeID: routerB, Type: "ethernet"},
			{SourceNodeID: routerA, TargetNodeID: pc, Type: "ethernet"},
			{SourceNodeID: routerB, TargetNodeID: server, Type: "ethernet"},
		},
	}
	a, b := routerA.String(), routerB.String()
	plan := &AddressPlan{
		Networks: []AddressNetwork{
			{ID: a, NodeID: a, Key: "lan", Kind: "router", Name: "Home · LAN", Subnet: "192.168.1.0/24", Gateway: "192.168.1.1", DHCPEnabled: true},
			{ID: b, NodeID: b, Key: "lan", Kind: "router", Name: "Lab · LAN", Subnet: "192.168.2.0/24", Gateway: "192.168.2.1", DHCPEnabled: true},
		},
		Entries: []AddressEntry{
			{ID: a, Kind: "node", Name: "Home", Type: "router", NetworkID: &a, IP: "192.168.1.1"},
			{ID: b, Kind: "node", Name: "Lab", Type: "router", NetworkID: &b, IP: "192.168.2.1"},
			{ID: pc.String(), Kind: "node", Name: "Desk", Type: "pc", NetworkID: &a, IP: "192.168.1.160"},
			{ID: server.String(), Kind: "node", Name: "PVE", Type: "server", NetworkID: &b, IP: "192.168.2.150"},
			{ID: pihole.String(), Kind: "guest", HostID: server.String(), Name: "Pi-hole", Type: "lxc", NetworkID: &b, IP: "192.168.2.151"},
			{ID: minecraft.String(), Kind: "guest", HostID: server.String(), Name: "Survival", Type: "container", NetworkID: &b, IP: "192.168.2.152"},
		},
	}
	return &trafficFixture{build: build, plan: plan, zoneA: a, zoneB: b, server: server.String()}
}

func (f *trafficFixture) report(rules ...TrafficRule) *TrafficReport {
	if rules != nil {
		f.build.Settings = rawDetails(map[string]any{"traffic": TrafficSettings{Rules: rules}})
	}
	return TrafficReportFor(f.build, f.plan)
}

func issueCodes(report *TrafficReport) []string {
	codes := make([]string, len(report.Issues))
	for i, issue := range report.Issues {
		codes[i] = issue.Code
	}
	return codes
}

func findIssue(report *TrafficReport, code string) *TrafficIssue {
	for i := range report.Issues {
		if report.Issues[i].Code == code {
			return &report.Issues[i]
		}
	}
	return nil
}

func TestTrafficReport_Defaults(t *testing.T) {
	f := newTrafficFixture()
	report := f.report()
	if report.Enabled || len(report.Zones) != 3 || report.Zones[0].ID != TrafficInternet || len(report.Cells) != 6 {
		t.Fatalf("zones %+v, %d cells", report.Zones, len(report.Cells))
	}
	for _, want := range []struct{ from, to, allowed string }{
		{f.zoneA, f.zoneB, CellNone},
		{f.zoneB, f.zoneA, CellNone},
		{f.zoneA, TrafficInternet, CellAll},
		{TrafficInternet, f.zoneB, CellNone},
	} {
		cell, ok := report.Cell(want.from, want.to)
		if !ok || cell.Allowed != want.allowed || cell.Source != "default" {
			t.Errorf("cell %s→%s = %+v, want %s", want.from, want.to, cell, want.allowed)
		}
	}
	lab := report.Zones[2]
	if lab.Members != 4 || len(lab.Services) != 2 || strings.Join(lab.Services[0].Ports, ",") != "tcp/53,udp/53,tcp/80" {
		t.Fatalf("the lab zone: %+v", lab)
	}
}

func TestTrafficReport_AllowRuleGivesPorts(t *testing.T) {
	f := newTrafficFixture()
	report := f.report(TrafficRule{From: f.zoneA, To: f.zoneB, Action: TrafficAllow, Ports: []string{"tcp/443"}})
	if !report.Enabled {
		t.Fatal("rules make the report enabled")
	}
	cell, _ := report.Cell(f.zoneA, f.zoneB)
	if cell.Allowed != CellPorts || strings.Join(cell.Ports, ",") != "tcp/443" || cell.Source != "rule" {
		t.Fatalf("an allow rule gives a ports cell, got %+v", cell)
	}
	block := f.report(TrafficRule{From: f.zoneA, To: TrafficInternet, Action: TrafficBlock, Ports: []string{"any"}})
	if cell, _ := block.Cell(f.zoneA, TrafficInternet); cell.Allowed != CellNone || cell.Source != "rule" {
		t.Fatalf("a block rule closes the cell, got %+v", cell)
	}
}

func TestTrafficReport_DefaultIssues(t *testing.T) {
	f := newTrafficFixture()
	report := f.report()
	forwarded := findIssue(report, "port_forward_blocked")
	if forwarded == nil || forwarded.Level != "error" || forwarded.NodeID != f.server || !strings.Contains(forwarded.Message, "tcp/25565") {
		t.Fatalf("a forwarded game with the Internet blocked: %+v (%v)", forwarded, issueCodes(report))
	}
	dns := findIssue(report, "dns_unreachable")
	if dns == nil || dns.From != f.zoneA || dns.To != f.zoneB || !strings.Contains(dns.Message, "Devices in Home · LAN cannot reach the DNS server Pi-hole in Lab · LAN") {
		t.Fatalf("Home cannot reach Pi-hole: %+v (%v)", dns, issueCodes(report))
	}
}

func TestTrafficReport_RulesClearIssues(t *testing.T) {
	f := newTrafficFixture()
	report := f.report(
		TrafficRule{From: f.zoneA, To: f.zoneB, Action: TrafficAllow, Ports: []string{"udp/53"}},
		TrafficRule{From: TrafficInternet, To: f.zoneB, Action: TrafficAllow, Ports: []string{"tcp/25565"}},
		TrafficRule{From: uuid.NewString(), To: f.zoneB, Action: TrafficAllow, Ports: []string{"any"}},
	)
	if codes := strings.Join(issueCodes(report), ","); codes != "rule_unknown_zone" {
		t.Fatalf("want only the rule for a deleted network, got %s", codes)
	}
}

func TestTrafficReport_OpeningsWithoutUse(t *testing.T) {
	f := newTrafficFixture()
	report := f.report(
		TrafficRule{From: f.zoneA, To: f.zoneB, Action: TrafficAllow, Ports: []string{"tcp/9999"}},
		TrafficRule{From: TrafficInternet, To: f.zoneA, Action: TrafficAllow, Ports: []string{"any"}},
	)
	for _, code := range []string{"port_forward_blocked", "internet_open", "dns_unreachable", "no_listener"} {
		if findIssue(report, code) == nil {
			t.Errorf("want %s, got %v", code, issueCodes(report))
		}
	}
	if listener := findIssue(report, "no_listener"); listener == nil || listener.Level != "info" || !strings.Contains(listener.Message, "tcp/9999") {
		t.Errorf("no_listener: %+v", listener)
	}
}

// TestValidateNetwork_TrafficIssuesOnlyWithRules runs against the real
// address manager, which places a device behind a router port in that
// port's network.
func TestValidateNetwork_TrafficIssuesOnlyWithRules(t *testing.T) {
	tx := testTx(t)
	builds, ip := NewBuildService(tx), NewIPService(tx)
	user := newTestUser(t, tx)
	created, err := builds.Create(user.ID, SyncGraphInput{Name: "Traffic"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	router, sw, pc, server := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	input := SyncGraphInput{
		Name: "Traffic", Revision: created.Revision,
		Nodes: []NodeDTO{
			{ID: router, Type: "router", Name: "Router", IP: "192.168.1.1", Details: map[string]any{
				"ports": 4, "dhcp_enabled": true,
				"port_config": map[string]any{"eth1": map[string]any{"role": "lan", "address": "192.168.20.1/24"}},
			}},
			{ID: sw, Type: "switch", Name: "Switch", Details: map[string]any{"ports": 8}},
			{ID: pc, Type: "pc", Name: "Desk", Details: map[string]any{}},
			{ID: server, Type: "server", Name: "PVE", Details: map[string]any{},
				VMs: []VMDTO{{ID: uuid.NewString(), Name: "Pi-hole", Type: "lxc", Details: map[string]any{}}}},
		},
		Edges: []EdgeDTO{
			{Source: router, SourceHandle: "eth0", Target: sw, TargetHandle: TargetHandle, Type: "ethernet"},
			{Source: sw, SourceHandle: "eth0", Target: pc, TargetHandle: TargetHandle, Type: "ethernet"},
			{Source: router, SourceHandle: "eth1", Target: server, TargetHandle: TargetHandle, Type: "ethernet"},
		},
	}
	saved, err := builds.UpdateAndCalculate(created.ID, user.ID, input, ip)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	validate := func() string {
		raw, err := ip.ValidateNetwork(created.ID)
		if err != nil {
			t.Fatalf("validate: %v", err)
		}
		return string(raw)
	}
	if strings.Contains(validate(), "cannot reach the DNS server") {
		t.Fatal("without traffic rules there are no traffic warnings")
	}

	input.Revision = saved.Revision
	input.Settings = map[string]any{"traffic": map[string]any{"rules": []any{}}}
	if _, err := builds.UpdateAndCalculate(created.ID, user.ID, input, ip); err != nil {
		t.Fatalf("save with traffic: %v", err)
	}
	if body := validate(); !strings.Contains(body, "cannot reach the DNS server Pi-hole") {
		t.Fatalf("validation lacks the DNS warning: %s", body)
	}
}

func TestTrafficReport_IPv6InboundDirect(t *testing.T) {
	f := newTrafficFixture()
	rule := TrafficRule{From: TrafficInternet, To: f.zoneB, Action: TrafficAllow, Ports: []string{"tcp/25565"}}
	if issue := findIssue(f.report(rule), "ipv6_inbound_direct"); issue != nil {
		t.Fatalf("without IPv6: %+v", issue)
	}
	f.build.Settings = rawDetails(map[string]any{
		"traffic": TrafficSettings{Rules: []TrafficRule{rule}},
		"ipv6":    map[string]any{"enabled": true, "prefix": "fd00:1::/48"},
	})
	issue := findIssue(TrafficReportFor(f.build, f.plan), "ipv6_inbound_direct")
	if issue == nil || issue.Level != "info" || issue.To != f.zoneB ||
		issue.Message != "With IPv6, the rule from the Internet reaches every device in Lab · LAN on tcp/25565, not only one forwarded host." {
		t.Fatalf("with IPv6: %+v", issue)
	}
}
