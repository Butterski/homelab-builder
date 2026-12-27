package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

const pasteScan = `<?xml version="1.0"?>
<nmaprun>
<host><status state="up"/><address addr="192.168.1.21" addrtype="ipv4"/><address addr="00:11:32:AA:BB:CC" addrtype="mac" vendor="Synology Incorporated"/><hostnames><hostname name="nas.lan"/></hostnames></host>
<host><status state="up"/><address addr="192.168.1.1" addrtype="ipv4"/></host>
<host><status state="up"/><address addr="192.168.1.20" addrtype="ipv4"/><address addr="B8:27:EB:12:34:56" addrtype="mac" vendor="Raspberry Pi Trading"/></host>
</nmaprun>`

func pastedOps(t *testing.T, proposal *models.BuildProposal) []TopologyOp {
	t.Helper()
	var ops []TopologyOp
	if err := json.Unmarshal(proposal.Operations, &ops); err != nil {
		t.Fatalf("operations: %v", err)
	}
	return ops
}

func TestPasteImportNmap(t *testing.T) {
	f := newProposalFixture(t)
	imports := NewPasteImportService(f.tx, f.builds, f.proposals)
	result, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "nmap", Text: pasteScan})
	if err != nil {
		t.Fatalf("import: %v", err)
	}
	if result.Outcome != "proposal" || result.Summary != "Import from an nmap scan: 2 devices" {
		t.Fatalf("result = %+v", result)
	}
	if len(result.Notes) != 1 || !strings.Contains(result.Notes[0], "already in the plan as Router") {
		t.Fatalf("notes = %v", result.Notes)
	}
	var proposal models.BuildProposal
	if err := f.tx.First(&proposal, "id = ?", result.ProposalID).Error; err != nil {
		t.Fatal(err)
	}
	if proposal.Source != ProposalSourceImport || proposal.SourceLabel != "nmap scan" {
		t.Fatalf("proposal source = %s, %s", proposal.Source, proposal.SourceLabel)
	}
	ops := pastedOps(t, &proposal)
	if len(ops) != 2 || ops[0].Op != "add_node" || *ops[0].IP != "192.168.1.20" || ops[0].Type != "sbc" || ops[0].MacAddress == nil ||
		*ops[1].IP != "192.168.1.21" || *ops[1].Name != "nas" || ops[1].Type != "nas" {
		t.Fatalf("ops = %+v", ops)
	}

	again, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "nmap", Text: "not xml"})
	if !errors.Is(err, ErrPasteInput) || again != nil {
		t.Fatalf("random text: %v", err)
	}
	if _, err := imports.Import(newTestUser(t, f.tx).ID, f.build.ID, PasteImportRequest{Format: "nmap", Text: pasteScan}); !errors.Is(err, ErrBuildNotFound) {
		t.Fatalf("another user's build: %v", err)
	}
}

func TestPasteImportCompose(t *testing.T) {
	f := newProposalFixture(t)
	var count int64
	f.tx.Model(&models.Service{}).Where("LOWER(name) = 'jellyfin' AND is_active AND user_id IS NULL").Count(&count)
	if count == 0 {
		if err := f.tx.Create(&models.Service{Name: "Jellyfin", Category: "media", IsActive: true, Visibility: "public"}).Error; err != nil {
			t.Fatal(err)
		}
	}
	server := uuid.NewString()
	build := f.reload(t)
	input, _ := BuildToSyncInput(build)
	input.Nodes = append(input.Nodes, NodeDTO{ID: server, Type: "server", Name: "Docker host", X: 300, Y: 600, Details: map[string]any{}})
	if _, err := f.builds.UpdateAndCalculate(build.ID, f.userID, input, f.ip); err != nil {
		t.Fatalf("add server: %v", err)
	}
	imports := NewPasteImportService(f.tx, f.builds, f.proposals)
	text := "services:\n  media:\n    image: jellyfin/jellyfin:10.8\n  media2:\n    image: jellyfin/jellyfin:10.8\n  custom:\n    image: example/app:1.0\n"

	if _, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "compose", Text: text, HostID: f.router}); !errors.Is(err, ErrPasteInput) {
		t.Fatalf("router as host: %v", err)
	}
	result, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "compose", Text: text, HostID: server})
	if err != nil {
		t.Fatalf("import: %v", err)
	}
	if result.Summary != "Import from Docker Compose: 3 containers on Docker host" {
		t.Fatalf("summary = %q", result.Summary)
	}
	var proposal models.BuildProposal
	if err := f.tx.First(&proposal, "id = ?", result.ProposalID).Error; err != nil {
		t.Fatal(err)
	}
	ops := pastedOps(t, &proposal)
	var jellyfin, second *TopologyOp
	for i := range ops {
		switch *ops[i].Name {
		case "Jellyfin":
			jellyfin = &ops[i]
		case "media2":
			second = &ops[i]
		}
	}
	if second == nil || second.CatalogServiceID == "" {
		t.Fatalf("the second Jellyfin service was not imported: %+v", ops)
	}
	if jellyfin == nil || jellyfin.Op != "add_vm" || jellyfin.Type != "container" || jellyfin.CatalogServiceID == "" {
		t.Fatalf("ops = %+v", ops)
	}
	var service models.Service
	if err := f.tx.First(&service, "id = ?", jellyfin.CatalogServiceID).Error; err != nil || !strings.EqualFold(service.Name, "Jellyfin") {
		t.Fatalf("catalog service: %+v, %v", service, err)
	}
	if len(result.Notes) != 1 || !strings.Contains(result.Notes[0], "example/app:1.0 is not in the service library") {
		t.Fatalf("notes = %v", result.Notes)
	}
}

func TestPortConfigOnlyInOwnerProposals(t *testing.T) {
	f := newProposalFixture(t)
	ops := []TopologyOp{{
		Op: "add_node", Ref: "fw", Type: "firewall", Name: strPtr("Edge"), Details: map[string]any{"ports": 2},
		PortConfig: map[string]map[string]any{"eth0": {"role": "lan", "address": "10.0.20.1/24", "dhcp": true}},
	}}
	if _, err := f.proposals.Propose(ProposeInput{BuildID: f.build.ID, UserID: f.userID, Source: ProposalSourceChat, Ops: ops}); err == nil || !strings.Contains(err.Error(), "port_config can only be set by the owner") {
		t.Fatalf("chat proposal: %v", err)
	}
	proposal, err := f.proposals.Propose(ProposeInput{BuildID: f.build.ID, UserID: f.userID, Source: ProposalSourceImport, SourceLabel: "OPNsense", Ops: ops})
	if err != nil {
		t.Fatalf("import proposal: %v", err)
	}
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{}); err != nil {
		t.Fatalf("apply: %v", err)
	}
	for _, node := range f.reload(t).Nodes {
		if node.Name == "Edge" {
			var details map[string]any
			_ = json.Unmarshal(node.Details, &details)
			port, _ := details["port_config"].(map[string]any)["eth0"].(map[string]any)
			if port["address"] != "10.0.20.1/24" {
				t.Fatalf("details = %v", details)
			}
			return
		}
	}
	t.Fatal("the firewall was not added")
}

func TestPasteImportFirewall(t *testing.T) {
	f := newProposalFixture(t)
	imports := NewPasteImportService(f.tx, f.builds, f.proposals)
	text := `<opnsense><system><hostname>edge</hostname></system><interfaces>
<wan><enable>1</enable><ipaddr>dhcp</ipaddr></wan>
<opt1><enable>1</enable><descr>DMZ</descr><ipaddr>10.0.30.1</ipaddr><subnet>24</subnet></opt1>
<lan><enable>1</enable><ipaddr>10.0.10.1</ipaddr><subnet>24</subnet></lan></interfaces>
<dhcpd><lan><enable/><staticmap><mac>aa:bb:cc:00:00:09</mac><ipaddr>10.0.10.9</ipaddr><hostname>printer</hostname></staticmap></lan></dhcpd></opnsense>`
	result, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "opnsense", Text: text})
	if err != nil {
		t.Fatalf("import: %v", err)
	}
	if result.Summary != "Import from OPNsense: the firewall and 1 devices" {
		t.Fatalf("summary = %q", result.Summary)
	}
	var proposal models.BuildProposal
	if err := f.tx.First(&proposal, "id = ?", result.ProposalID).Error; err != nil {
		t.Fatal(err)
	}
	ops := pastedOps(t, &proposal)
	fw := ops[0]
	if fw.Type != "firewall" || *fw.Name != "edge" || fw.PortConfig["target-0"]["role"] != "wan" ||
		fw.PortConfig["eth0"]["address"] != "10.0.10.1/24" || fw.PortConfig["eth1"]["role"] != "dmz" {
		t.Fatalf("firewall op = %+v", fw)
	}
}

func TestPasteImportFirewallAlreadyPlanned(t *testing.T) {
	f := newProposalFixture(t)
	imports := NewPasteImportService(f.tx, f.builds, f.proposals)
	text := `<pfsense><system><hostname>gw</hostname></system><interfaces>
<wan><enable/><ipaddr>dhcp</ipaddr></wan>
<lan><enable/><ipaddr>192.168.1.1</ipaddr><subnet>24</subnet></lan></interfaces></pfsense>`
	result, err := imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "pfsense", Text: text})
	if err != nil {
		t.Fatalf("import: %v", err)
	}
	if result.Outcome != "nothing" || len(result.Notes) != 1 || result.Notes[0] != "gw: already in the plan as Router" {
		t.Fatalf("result = %+v", result)
	}

	// A port address of a firewall in the plan matches too; new reservations still import.
	build := f.reload(t)
	input, _ := BuildToSyncInput(build)
	input.Nodes = append(input.Nodes, NodeDTO{ID: uuid.NewString(), Type: "firewall", Name: "Edge", X: 400, Y: 80,
		Details: map[string]any{"ports": 2, "port_config": map[string]any{"eth0": map[string]any{"role": "lan", "address": "10.0.50.1/24"}}}})
	if _, err := f.builds.UpdateAndCalculate(build.ID, f.userID, input, f.ip); err != nil {
		t.Fatalf("add firewall: %v", err)
	}
	text = `<opnsense><interfaces><lan><enable>1</enable><ipaddr>10.0.50.1</ipaddr><subnet>24</subnet></lan></interfaces>
<dhcpd><lan><staticmap><mac>aa:bb:cc:00:00:07</mac><ipaddr>10.0.50.7</ipaddr><hostname>cam</hostname></staticmap></lan></dhcpd></opnsense>`
	result, err = imports.Import(f.userID, f.build.ID, PasteImportRequest{Format: "opnsense", Text: text})
	if err != nil {
		t.Fatalf("import: %v", err)
	}
	if result.Summary != "Import from OPNsense: 1 devices" || result.Notes[0] != "OPNsense: already in the plan as Edge" {
		t.Fatalf("result = %+v", result)
	}
}
