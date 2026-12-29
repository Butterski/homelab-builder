package services

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestExportRackPlan(t *testing.T) {
	rackA, rackB := uuid.New(), uuid.New()
	node := func(id uuid.UUID, parent *uuid.UUID, nodeType, name, details string) models.Node {
		return models.Node{ID: id, ParentID: parent, Type: nodeType, Name: name, Details: json.RawMessage(details)}
	}
	build := models.Build{Nodes: []models.Node{
		node(uuid.New(), &rackB, "switch", "Lower switch", `{"rack_position": 10}`),
		node(uuid.New(), &rackB, "server", "Proxmox", `{"rack_position": 2}`),
		node(uuid.New(), &rackB, "switch", "Rear switch", `{"rack_position": 0, "rack_face": "rear"}`),
		node(uuid.New(), &rackB, "pdu", "Strip", `{"rack_position": 0, "rack_mount": "side", "rack_side": "left", "rack_units": 12}`),
		node(rackB, nil, "rack", "B rack", `{"rack_size": 12, "rack_items": [{"id": "pp", "kind": "patch_panel", "position": 1, "label": "Patch A"}]}`),
		node(rackA, nil, "rack", "A rack", `{"rack_size": 6, "rack_numbering": "top"}`),
		node(uuid.New(), &rackA, "nas", "NAS", `{"rack_position": 4}`),
	}}
	byID := map[uuid.UUID]models.Node{}
	for _, n := range build.Nodes {
		byID[n.ID] = n
	}
	got := strings.TrimSpace(string(exportRackPlan(build, byID)))
	want := strings.Join([]string{
		"rack,face,position,device,type,units",
		"A rack,front,U5–U6,NAS,nas,2",
		"B rack,front,side left,Strip,pdu,12",
		"B rack,front,U11,Patch A,patch_panel,1",
		"B rack,front,U9–U10,Proxmox,server,2",
		"B rack,front,U2,Lower switch,switch,1",
		"B rack,rear,U12,Rear switch,switch,1",
	}, "\n")
	if strings.ReplaceAll(got, "\r\n", "\n") != want {
		t.Fatalf("rack plan:\n%s\nwant:\n%s", got, want)
	}
}

func TestDiagramOfRacks(t *testing.T) {
	rackID := uuid.NewString()
	diagram := diagramOf(SyncGraphInput{Nodes: []NodeDTO{
		{ID: rackID, Type: "rack", Details: map[string]any{"rack_size": 9.0, "rack_width": 10.0}},
		{ID: "a", Type: "minipc", ParentID: &rackID, Details: map[string]any{"rack_position": 3.0, "rack_half": "left", "rack_face": "rear"}},
		{ID: "b", Type: "switch", ParentID: &rackID, Details: map[string]any{}},
	}})
	raw, err := json.Marshal(diagram.Nodes)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`"rack":{"size":9,"width":10,"faces":["front","rear"],"style":"elevation"}`,
		`"mount":{"slot":3,"units":1,"face":"rear","half":"left","side":null}`,
		`"mount":{"slot":null,"units":1,"face":"front","half":null,"side":null}`,
	} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("diagram lacks %s: %s", want, raw)
		}
	}
}

func TestExportRackPlan_SameNamesDoNotInterleave(t *testing.T) {
	first, second := uuid.MustParse("00000000-0000-0000-0000-000000000001"), uuid.MustParse("00000000-0000-0000-0000-000000000002")
	build := models.Build{Nodes: []models.Node{
		{ID: uuid.New(), ParentID: &second, Type: "switch", Name: "S2 top", Details: json.RawMessage(`{"rack_position": 0}`)},
		{ID: uuid.New(), ParentID: &first, Type: "switch", Name: "S1 low", Details: json.RawMessage(`{"rack_position": 5}`)},
		{ID: second, Type: "rack", Name: "Rack", Details: json.RawMessage(`{"rack_size": 6}`)},
		{ID: first, Type: "rack", Name: "Rack", Details: json.RawMessage(`{"rack_size": 6}`)},
	}}
	byID := map[uuid.UUID]models.Node{}
	for _, n := range build.Nodes {
		byID[n.ID] = n
	}
	lines := strings.Split(strings.TrimSpace(strings.ReplaceAll(string(exportRackPlan(build, byID)), "\r\n", "\n")), "\n")
	if len(lines) != 3 || !strings.Contains(lines[1], "S1 low") || !strings.Contains(lines[2], "S2 top") {
		t.Fatalf("racks of one name are listed one after the other, by id: %q", lines)
	}
}
