package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
)

// classicGraph is a build made before the elevation: a classic rack holding
// two overlapping cards, a VPS and a GPU, as the old canvas allowed.
func classicGraph() (SyncGraphInput, string) {
	rackID := uuid.NewString()
	return SyncGraphInput{Name: "Old", Settings: map[string]any{}, Nodes: []NodeDTO{
		{ID: rackID, Type: "rack", Name: "Old rack", Details: map[string]any{"rack_style": "classic", "rack_size": 6.0}},
		{ID: uuid.NewString(), Type: "server", Name: "A", ParentID: &rackID, X: 28, Y: 40, Details: map[string]any{"rack_position": 0.0}},
		{ID: uuid.NewString(), Type: "server", Name: "B", ParentID: &rackID, X: 28, Y: 130, Details: map[string]any{"rack_position": 1.0}},
		{ID: uuid.NewString(), Type: "vps", Name: "VPS", ParentID: &rackID, X: 28, Y: 310, Details: map[string]any{}},
		{ID: uuid.NewString(), Type: "gpu", Name: "GPU", ParentID: &rackID, X: 28, Y: 400, Details: map[string]any{"rack_position": 4.0, "rack_units": 2.0}},
	}}, rackID
}

func TestValidateRacks_Classic(t *testing.T) {
	graph, rackID := classicGraph()
	if err := validateRacks(graph.Nodes, nil); err != nil {
		t.Fatalf("a classic rack is checked the old way (overlaps, a VPS and parts allowed): %v", err)
	}
	cases := []struct {
		name   string
		change func(nodes []NodeDTO)
		want   string
	}{
		{"rack key", func(n []NodeDTO) { n[0].Details["rack_width"] = 10.0 }, "Old rack: rack_width needs the rack redrawn to scale"},
		{"items", func(n []NodeDTO) { n[0].Details["rack_items"] = []any{} }, "Old rack: rack_items needs the rack redrawn to scale"},
		{"device key", func(n []NodeDTO) { n[1].Details["rack_face"] = "rear" }, "Old rack: rack_face of A needs the rack redrawn to scale"},
		{"position", func(n []NodeDTO) { n[1].Details["rack_position"] = 1.5 }, "A in Old rack: rack_position must be a whole number from 0 to 59"},
		{"units", func(n []NodeDTO) { n[2].Details["rack_units"] = 0.0 }, "B in Old rack: rack_units must be a whole number from 1 to 60"},
		{"size", func(n []NodeDTO) { n[0].Details["rack_size"] = 2.5 }, "Old rack: rack_size must be a whole number from 1 to 60"},
		{"style value", func(n []NodeDTO) { n[0].Details["rack_style"] = "elevation" }, `Old rack: rack_style can only be "classic"`},
		{"style on a device", func(n []NodeDTO) { n[1].Details["rack_style"] = "classic" }, "A: rack_style only applies to racks"},
	}
	for _, tc := range cases {
		graph, _ := classicGraph()
		tc.change(graph.Nodes)
		err := validateRacks(graph.Nodes, nil)
		if err == nil || !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: got %v, want %q", tc.name, err, tc.want)
		}
	}

	// The switch: rack_style goes and rack_numbering "top" comes in one
	// save, with the overlap repaired and what an elevation refuses set down.
	switched := []NodeDTO{
		{ID: rackID, Type: "rack", Name: "Old rack", Details: map[string]any{"rack_size": 6.0, "rack_numbering": "top"}},
		{ID: uuid.NewString(), Type: "server", Name: "A", ParentID: &rackID, Details: map[string]any{"rack_position": 0.0, "rack_units": 2.0}},
		{ID: uuid.NewString(), Type: "server", Name: "B", ParentID: &rackID, Details: map[string]any{"rack_position": 2.0, "rack_units": 2.0}},
	}
	if err := validateRacks(switched, nil); err != nil {
		t.Fatalf("the switch is an ordinary elevation save: %v", err)
	}
	switched[2].Details["rack_position"] = 1.0
	if err := validateRacks(switched, nil); err == nil || !strings.Contains(err.Error(), "hold both A and B") {
		t.Fatalf("after the switch the rack is checked as an elevation: %v", err)
	}
}

func TestApplyOps_ClassicRacks(t *testing.T) {
	base, rackID := classicGraph()
	// rack_style is the owner's: never written, never removed, kept on an edit.
	renamed := mustApply(t, base, TopologyOp{Op: "update_node", Node: rackID, Name: strPtr("Lab rack")})
	if findNode(t, renamed.Input, rackID).Details["rack_style"] != "classic" {
		t.Fatal("rack_style must survive update_node")
	}
	for _, value := range []any{nil, "classic"} {
		if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_style": value}}); !strings.Contains(opErr.Message, "managed by the builder") {
			t.Fatalf("rack_style %v: %+v", value, opErr)
		}
	}
	if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "rack", Details: map[string]any{"rack_style": "classic"}}); !strings.Contains(opErr.Message, "managed by the builder") {
		t.Fatalf("a new rack cannot be classic: %+v", opErr)
	}
	added := mustApply(t, base, TopologyOp{Op: "add_node", Ref: "r", Type: "rack"})
	if _, styled := findNode(t, added.Input, added.Refs["r"]).Details["rack_style"]; styled {
		t.Fatal("a new rack is an elevation")
	}

	// parent + rack_u count from the top; the card sits where the classic rack draws it.
	mounted := mustApply(t, base, TopologyOp{Op: "add_node", Ref: "sw", Type: "switch", Name: strPtr("Switch"), Parent: strPtr(rackID), RackU: numPtr(4)})
	sw := findNode(t, mounted.Input, mounted.Refs["sw"])
	want := rack.ClassicMountRect(3, 1)
	if slotOf(t, sw) != 3 || sw.X != want.X || sw.Y != want.Y {
		t.Fatalf("switch at U4 of a classic rack: %+v", sw)
	}
	if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(rackID), RackU: numPtr(2), RackFace: strPtr("rear")}); !strings.Contains(opErr.Message, "Old rack is a classic rack; the owner can redraw it to scale on the canvas") {
		t.Fatalf("rack_face on a classic rack: %+v", opErr)
	}
	if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "update_node", Node: base.Nodes[1].ID, RackHalf: strPtr("left")}); !strings.Contains(opErr.Message, "is a classic rack; the owner can redraw it to scale") {
		t.Fatalf("rack_half on a classic rack: %+v", opErr)
	}
	// A classic rack still takes a VPS.
	mustApply(t, base, TopologyOp{Op: "add_node", Type: "vps", Parent: strPtr(rackID)})
}

func TestClassicRackFiles(t *testing.T) {
	graph, rackID := classicGraph()
	graph.Nodes[0].X, graph.Nodes[0].Y = 100, 200
	p := pictureOf("Old", graph)
	w, h := rack.ClassicBox(6)
	if b := p.Boxes[0]; b.X != 100 || b.W != w || b.H != h {
		t.Fatalf("a classic rack is its old card: %+v", b)
	}
	// The VPS has no rack_position: its y (310) puts it in row 3.
	vps := rack.ClassicMountRect(3, 1)
	found := false
	for _, b := range p.Boxes {
		if b.X == 100+vps.X && b.Y == 200+vps.Y && b.H == vps.Height {
			found = true
		}
	}
	if !found {
		t.Fatalf("the VPS card is drawn at row 3: %+v", p.Boxes)
	}

	diagram := diagramOf(graph)
	raw, _ := json.Marshal(diagram.Nodes)
	if !strings.Contains(string(raw), `"rack":{"size":6,"width":19,"faces":["front"],"style":"classic"}`) {
		t.Fatalf("gallery diagram: %s", raw)
	}

	rid := uuid.MustParse(rackID)
	build := models.Build{Nodes: []models.Node{
		{ID: rid, Type: "rack", Name: "Old rack", Details: json.RawMessage(`{"rack_style": "classic", "rack_size": 6}`)},
		{ID: uuid.New(), ParentID: &rid, Type: "router", Name: "Router", Details: json.RawMessage(`{"rack_position": 0}`)},
		{ID: uuid.New(), ParentID: &rid, Type: "vps", Name: "VPS", Y: 310, Details: json.RawMessage(`{}`)},
	}}
	byID := map[uuid.UUID]models.Node{}
	for _, n := range build.Nodes {
		byID[n.ID] = n
	}
	got := strings.ReplaceAll(strings.TrimSpace(string(exportRackPlan(build, byID))), "\r\n", "\n")
	if got != "rack,face,position,half,device,type,units\nOld rack,front,U1–U2,,Router,router,2\nOld rack,front,U4,,VPS,vps,1" {
		t.Fatalf("classic rack plan:\n%s", got)
	}
}

func TestMarkClassicRacks(t *testing.T) {
	tx := testTx(t)
	svc := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@t.com", Name: "Classic", GoogleID: uuid.NewString()}
	tx.Create(&user)
	rackID := uuid.NewString()
	build, err := svc.Create(user.ID, SyncGraphInput{Name: "Old lab", Nodes: []NodeDTO{
		{ID: rackID, Type: "rack", Name: "Main rack", Details: map[string]any{"rack_size": 12.0}},
		{ID: uuid.NewString(), Type: "switch", Name: "Switch", ParentID: &rackID, Details: map[string]any{"rack_position": 0.0}},
	}})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	versions := NewBuildVersionService(tx, svc, NewIPService(tx))
	named, err := versions.CreateNamed(build.ID, user.ID, "Old")
	if err != nil {
		t.Fatalf("version: %v", err)
	}
	gallery := NewGalleryService(tx, svc, NewIPService(tx))
	entry, err := gallery.Submit(build.ID, user.ID, GallerySubmitInput{Title: "Old lab"})
	if err != nil {
		t.Fatalf("gallery: %v", err)
	}
	var before models.Build
	tx.First(&before, "id = ?", build.ID)

	report, err := MarkClassicRacks(tx)
	if err != nil {
		t.Fatalf("mark: %v", err)
	}
	if report != (ClassicRacksReport{Builds: 1, Racks: 1, Versions: 1, GalleryEntries: 1}) {
		t.Fatalf("report: %+v", report)
	}
	var after models.Build
	tx.Preload("Nodes").First(&after, "id = ?", build.ID)
	if after.Revision != before.Revision+1 || !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Fatalf("a new revision, updated_at kept: %d→%d, %v→%v", before.Revision, after.Revision, before.UpdatedAt, after.UpdatedAt)
	}
	for _, n := range after.Nodes {
		details, _ := detailsMap(n.Details)
		if (n.Type == "rack") != (details["rack_style"] == "classic") {
			t.Fatalf("%s: %v", n.Name, details)
		}
	}
	var version models.BuildVersion
	tx.First(&version, "id = ?", named.ID)
	var galleryRow models.GalleryEntry
	tx.First(&galleryRow, "id = ?", entry.ID)
	for name, raw := range map[string]json.RawMessage{"version": version.Snapshot, "gallery": galleryRow.Snapshot, "diagram": galleryRow.Diagram} {
		if !strings.Contains(string(raw), `"classic"`) {
			t.Fatalf("%s not marked: %s", name, raw)
		}
	}
	var notices []models.UserNotice
	tx.Where("user_id = ?", user.ID).Find(&notices)
	if len(notices) != 1 || notices[0].Kind != NoticeClassicRacks || notices[0].BuildID != build.ID || notices[0].BuildName != "Old lab" {
		t.Fatalf("notices: %+v", notices)
	}
	var notice ClassicRacksNotice
	if err := json.Unmarshal(notices[0].Details, &notice); err != nil || len(notice.Racks) != 1 || notice.Racks[0] != (NoticeRack{ID: rackID, Name: "Main rack"}) {
		t.Fatalf("notice details: %s", notices[0].Details)
	}

	// A rack made afterwards is an elevation, and a second start changes nothing.
	later := uuid.NewString()
	current, _ := svc.GetByID(build.ID)
	input, _ := BuildToSyncInput(current)
	input.Nodes = append(input.Nodes, NodeDTO{ID: later, Type: "rack", Name: "New rack", X: 900, Details: map[string]any{}})
	if _, err := svc.UpdateAndCalculate(build.ID, user.ID, input, NewIPService(tx)); err != nil {
		t.Fatalf("save: %v", err)
	}
	if again, err := MarkClassicRacks(tx); err != nil || again != (ClassicRacksReport{}) {
		t.Fatalf("second run: %+v, %v", again, err)
	}
	var newRack models.Node
	tx.First(&newRack, "id = ?", later)
	if strings.Contains(string(newRack.Details), "rack_style") {
		t.Fatalf("a rack made afterwards stays unmarked: %s", newRack.Details)
	}
	var count int64
	tx.Model(&models.UserNotice{}).Where("user_id = ?", user.ID).Count(&count)
	if count != 1 {
		t.Fatalf("one notice per build, got %d", count)
	}
}
