package assistant

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func rackBuild() *models.Build {
	rackID := uuid.New()
	return &models.Build{ID: uuid.New(), Name: "Lab", Revision: 2, Nodes: []models.Node{
		{ID: rackID, Type: "rack", Name: "Main rack", Details: json.RawMessage(`{"rack_size": 12, "rack_width": 10,
			"rack_items": [{"id": "pp", "kind": "patch_panel", "position": 0}]}`)},
		{ID: uuid.New(), Type: "server", Name: "Proxmox", ParentID: &rackID, Details: json.RawMessage(`{"rack_position": 2, "rack_face": "rear"}`)},
		{ID: uuid.New(), Type: "pdu", Name: "Strip", ParentID: &rackID, Details: json.RawMessage(`{"rack_position": 0, "rack_mount": "side", "rack_side": "left", "rack_units": 12}`)},
	}}
}

func TestDescribeBuild_Racks(t *testing.T) {
	view, err := describeBuild(rackBuild())
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(view.Nodes)
	for _, want := range []string{
		`"rack_info":{"size":12,"width_inches":10,"numbering":"U1 at the bottom","free_units":{"front":9,"rear":10},"accessories":[{"id":"pp","kind":"patch_panel","label":"Patch panel","units":"U12","face":"front"}]}`,
		`"rack_u":9,"rack_units":2,"rack_face":"rear"`,
		`"rack_side":"left"`,
	} {
		if !strings.Contains(string(raw), want) {
			t.Errorf("get_build lacks %s:\n%s", want, raw)
		}
	}
	if strings.Contains(string(raw), "rack_position") || strings.Contains(string(raw), "rack_items") {
		t.Errorf("stored rack keys leak into get_build: %s", raw)
	}
}

func TestBuildOutline_Racks(t *testing.T) {
	outline, ok := buildOutline(rackBuild())
	if !ok {
		t.Fatal("no outline")
	}
	if !strings.Contains(outline, `"Proxmox" ip - in rack "Main rack" U9–U10`) || !strings.Contains(outline, `in rack "Main rack" left channel`) {
		t.Fatalf("outline: %s", outline)
	}
}
