package services

import (
	"encoding/json"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func wanNode(nodeType, name string, details map[string]any) models.Node {
	raw, _ := json.Marshal(details)
	return models.Node{ID: uuid.New(), Type: nodeType, Name: name, Details: raw}
}

func wanEdge(a, b models.Node, edgeType string) models.Edge {
	return models.Edge{ID: uuid.New(), SourceNodeID: a.ID, TargetNodeID: b.ID, Type: edgeType}
}

func lineNames(lines []WANLine) []string {
	names := make([]string, len(lines))
	for i, line := range lines {
		names[i] = line.Name
	}
	return names
}

func TestWANLines(t *testing.T) {
	internet := wanNode("internet", "Internet", nil)
	fiber := wanNode("modem", "Fiber", map[string]any{"uplink_down_mbps": 300.0, "uplink_up_mbps": 50.0, "uplink_kind": "fiber"})
	lte := wanNode("router", "LTE", map[string]any{"uplink_down_mbps": 100.0, "uplink_up_mbps": 20.0})
	spare := wanNode("modem", "Spare modem", nil)
	inner := wanNode("router", "Inner router", nil)

	// With an Internet node, the devices cabled to it.
	nodes := []models.Node{internet, fiber, lte, spare, inner}
	edges := []models.Edge{wanEdge(internet, fiber, "ethernet"), wanEdge(internet, lte, "ethernet"), wanEdge(fiber, inner, "ethernet")}
	lines := wanLines(nodes, edges)
	if got := lineNames(lines); len(got) != 2 || got[0] != "Fiber" || got[1] != "LTE" {
		t.Fatalf("lines = %v", got)
	}
	if lines[0].Kind != "fiber" || lines[0].DownMbps != 300 || lines[0].UpMbps != 50 {
		t.Fatalf("line = %+v", lines[0])
	}
	if primary := primaryLine(lines); primary.Name != "Fiber" {
		t.Fatalf("the primary line has the highest upload, got %+v", primary)
	}

	// Without one, every modem.
	if got := lineNames(wanLines([]models.Node{fiber, lte, spare}, nil)); len(got) != 2 || got[0] != "Fiber" || got[1] != "Spare modem" {
		t.Fatalf("modem lines = %v", got)
	}
	// Without a modem either, every router.
	if got := lineNames(wanLines([]models.Node{lte, inner}, nil)); len(got) != 2 || got[0] != "Inner router" || got[1] != "LTE" {
		t.Fatalf("router lines = %v", got)
	}
	if primary := primaryLine(nil); primary != (WANLine{}) {
		t.Fatalf("no line gives the zero value, got %+v", primary)
	}
}

func TestGamingReport_UsesTheWANLine(t *testing.T) {
	modem := wanNode("modem", "Modem", map[string]any{"uplink_down_mbps": 300.0, "uplink_up_mbps": 1.0})
	router := wanNode("router", "Router", map[string]any{"ports": 4.0})
	router.IP = "192.168.1.1"
	host := wanNode("server_v2", "Game host", map[string]any{"cpu": 8.0, "ram": 32.0})
	host.IP = "192.168.1.150"
	game := gaming.Instance{Profile: "valheim", Players: 10, Exposure: gaming.ExposurePortForward}.Details()
	vmDetails, _ := json.Marshal(map[string]any{"game": game})
	host.VirtualMachines = []models.VirtualMachine{{ID: uuid.New(), NodeID: host.ID, Name: "Valheim", Type: "container", Status: "running", Details: vmDetails}}
	plan, _ := json.Marshal(gaming.Plan{Uplink: gaming.Uplink{CGNAT: "no"}})
	build := &models.Build{Kind: "game_server", GamingPlan: plan, Nodes: []models.Node{modem, router, host},
		Edges: []models.Edge{wanEdge(modem, router, "ethernet"), wanEdge(router, host, "ethernet")}}

	input, err := gamingReportInput(build)
	if err != nil {
		t.Fatalf("report input: %v", err)
	}
	if input.Line.DownMbps != 300 || input.Line.UpMbps != 1 {
		t.Fatalf("line = %+v", input.Line)
	}
	report := gaming.ComputeReport(input)
	found := false
	for _, issue := range report.Issues {
		found = found || (issue.Code == "upload_short" && issue.Message == "Remote players need about 1.5 Mbps of upload; your line has 1 Mbps.")
	}
	if !found {
		t.Fatalf("the modem's upload should be checked: %+v", report.Issues)
	}
}
