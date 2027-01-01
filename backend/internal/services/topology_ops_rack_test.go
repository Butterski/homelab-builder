package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

func slotOf(t *testing.T, node NodeDTO) int {
	t.Helper()
	slot, ok := rack.WholeNumber(node.Details["rack_position"])
	if !ok {
		t.Fatalf("%s has no rack_position: %+v", node.Name, node.Details)
	}
	return slot
}

func TestApplyOps_RackMounting(t *testing.T) {
	f := newOpsFixture()
	result := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "rack", Type: "rack", Name: strPtr("Lab Rack"), Details: map[string]any{"rack_size": float64(6)}},
		TopologyOp{Op: "update_node", Node: f.server, Parent: strPtr("rack")},                         // 2U from the top: U5–U6
		TopologyOp{Op: "add_node", Ref: "nas", Type: "nas", Parent: strPtr("rack")},                   // 2U: U3–U4
		TopologyOp{Op: "add_node", Ref: "ups", Type: "ups", Parent: strPtr("rack"), RackU: numPtr(1)}, // 2U: U1–U2
	)
	rackID := result.Refs["rack"]
	server := findNode(t, result.Input, f.server)
	if server.ParentID == nil || *server.ParentID != rackID || slotOf(t, server) != 0 {
		t.Fatalf("server not mounted at the top: %+v", server)
	}
	// The panel sits where package rack draws it.
	if server.X != rack.DuctPx+rack.RailPx+rack.PanelInset || server.Y != rack.BodyTop+rack.PanelInset {
		t.Fatalf("server panel at %v,%v", server.X, server.Y)
	}
	if nas := findNode(t, result.Input, result.Refs["nas"]); slotOf(t, nas) != 2 {
		t.Fatalf("NAS should take the next gap: %+v", nas.Details)
	}
	if ups := findNode(t, result.Input, result.Refs["ups"]); slotOf(t, ups) != 4 {
		t.Fatalf("rack_u 1 of a 2U UPS is slot 4: %+v", ups.Details)
	}

	// Full: a 1U switch finds no gap; U3 is the NAS.
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(rackID)}); !strings.Contains(opErr.Message, "no free room") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(rackID), RackU: numPtr(3)}); !strings.Contains(opErr.Message, `U3 at the front of rack "Lab Rack" is taken by "NAS"`) {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "vps", Parent: strPtr(rackID)}); !strings.Contains(opErr.Message, "cannot be mounted") {
		t.Fatalf("a VPS must not be mounted: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "rack", Parent: strPtr(rackID)}); !strings.Contains(opErr.Message, "inside other racks") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "nas", Parent: strPtr(f.sw)}); !strings.Contains(opErr.Message, "not a rack") {
		t.Fatalf("unexpected error: %+v", opErr)
	}

	// A smaller rack loses the top units, where the server is.
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_size": float64(4)}}); !strings.Contains(opErr.Message, "PVE would no longer fit in 4 units") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	// A taller one keeps every unit number: everything moves down.
	grown := mustApply(t, result.Input, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_size": float64(8)}})
	if got := findNode(t, grown.Input, f.server); slotOf(t, got) != 2 || got.Y != rack.UnitTop(2)+rack.PanelInset {
		t.Fatalf("server should move to slot 2: %+v", got)
	}

	// Taken out, devices are placed again like new ones, clear of everything.
	unracked := mustApply(t, result.Input,
		TopologyOp{Op: "update_node", Node: f.server, Parent: strPtr("")},
		TopologyOp{Op: "update_node", Node: result.Refs["nas"], Parent: strPtr("")},
	)
	server = findNode(t, unracked.Input, f.server)
	if server.ParentID != nil {
		t.Fatalf("server still mounted: %+v", server)
	}
	if _, exists := server.Details["rack_position"]; exists {
		t.Fatal("rack_position must be cleared when a device leaves its rack")
	}
	free := unracked.Input.Nodes
	for i := range free {
		for j := i + 1; j < len(free); j++ {
			if free[i].ParentID == nil && free[j].ParentID == nil && nodeBox(free[i], free).overlaps(nodeBox(free[j], free)) {
				t.Fatalf("%s and %s overlap after leaving the rack", free[i].Name, free[j].Name)
			}
		}
	}
	pinned := mustApply(t, result.Input, TopologyOp{Op: "update_node", Node: f.server, Parent: strPtr(""), X: numPtr(2000), Y: numPtr(2000)})
	if got := findNode(t, pinned.Input, f.server); got.X != 2000 || got.Y != 2000 {
		t.Fatalf("x/y given with the move are kept: %v,%v", got.X, got.Y)
	}

	// Removing a rack removes what is mounted in it, as on the canvas.
	removed := mustApply(t, result.Input, TopologyOp{Op: "remove_node", Node: rackID})
	if len(removed.Input.Nodes) != 2 {
		t.Fatalf("rack children should be removed, %d nodes left", len(removed.Input.Nodes))
	}
}

func TestApplyOps_RackFacesAndHalves(t *testing.T) {
	f := newOpsFixture()
	result := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "rack", Type: "rack", Name: strPtr("Rack"), Details: map[string]any{"rack_size": float64(4), "rack_numbering": "top"}},
		TopologyOp{Op: "add_node", Ref: "a", Type: "minipc", Parent: strPtr("rack"), RackU: numPtr(1), RackHalf: strPtr("left")},
		TopologyOp{Op: "add_node", Ref: "b", Type: "minipc", Parent: strPtr("rack"), RackU: numPtr(1), RackHalf: strPtr("right")},
		TopologyOp{Op: "add_node", Ref: "f", Type: "switch", Parent: strPtr("rack"), RackU: numPtr(2)},
		TopologyOp{Op: "add_node", Ref: "r", Type: "switch", Parent: strPtr("rack"), RackU: numPtr(2), RackFace: strPtr("rear")},
		TopologyOp{Op: "add_node", Ref: "p", Type: "pdu", Parent: strPtr("rack"), Details: map[string]any{"rack_mount": "side", "rack_side": "left", "rack_units": float64(4)}},
	)
	a, b := findNode(t, result.Input, result.Refs["a"]), findNode(t, result.Input, result.Refs["b"])
	if slotOf(t, a) != 0 || slotOf(t, b) != 0 || b.X <= a.X {
		t.Fatalf("two half-width devices share U1: %+v / %+v", a, b)
	}
	rackNode := findNode(t, result.Input, result.Refs["rack"])
	spec := rack.SpecOf(rackNode.Details)
	faces := []string{rack.Front, rack.Rear}
	if r := findNode(t, result.Input, result.Refs["r"]); r.X != rack.EquipmentLeft(spec, faces, rack.Rear)+rack.PanelInset {
		t.Fatalf("the rear switch is drawn on the rear face: %v", r.X)
	}
	// The front face stays at the left.
	if a.X != rack.EquipmentLeft(spec, faces, rack.Front)+rack.PanelInset {
		t.Fatalf("front panel at %v", a.X)
	}
	// A full-depth server takes both faces, so U2 is taken at the rear too.
	deep := mustApply(t, result.Input, TopologyOp{Op: "add_node", Ref: "s", Type: "server_v2", Name: strPtr("Deep"), Parent: strPtr(result.Refs["rack"]), RackU: numPtr(3), RackFace: strPtr("rear")})
	if opErr := applyError(t, deep.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(result.Refs["rack"]), RackU: numPtr(4)}); !strings.Contains(opErr.Message, `U4 at the front of rack "Rack" is taken by "Deep"`) {
		t.Fatalf("a full-depth device takes the front too: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "pdu", Parent: strPtr(result.Refs["rack"]), Details: map[string]any{"rack_mount": "side", "rack_side": "left", "rack_units": float64(2)}}); !strings.Contains(opErr.Message, "no free room") {
		t.Fatalf("the left channel is full: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Details: map[string]any{"rack_mount": "side"}}); !strings.Contains(opErr.Message, "only applies to a PDU") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "update_node", Node: f.router, Details: map[string]any{"rack_width": float64(10)}}); !strings.Contains(opErr.Message, "only applies to rack nodes") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	if opErr := applyError(t, result.Input, ApplyOptions{}, TopologyOp{Op: "update_node", Node: f.router, Details: map[string]any{"rack_position": float64(1)}}); !strings.Contains(opErr.Message, "managed by the builder") {
		t.Fatalf("unexpected error: %+v", opErr)
	}
	narrow := mustApply(t, result.Input, TopologyOp{Op: "update_node", Node: result.Refs["rack"], Details: map[string]any{"rack_width": float64(10)}})
	if got := findNode(t, narrow.Input, result.Refs["b"]); got.X != rack.EquipmentLeft(rack.Spec{Width: 10}, faces, rack.Front)+rack.EquipmentWidth(10)/2+rack.PanelInset {
		t.Fatalf("a 10-inch rack redraws its panels: %v", got.X)
	}
}

func TestValidateRacks(t *testing.T) {
	rackID, a, b := uuid.NewString(), uuid.NewString(), uuid.NewString()
	nodes := func(rackDetails, aDetails map[string]any, aType string) []NodeDTO {
		return []NodeDTO{
			{ID: rackID, Type: "rack", Name: "Main rack", Details: rackDetails},
			{ID: a, Type: aType, Name: "Proxmox 1", ParentID: &rackID, Details: aDetails},
			{ID: b, Type: "nas", Name: "NAS", ParentID: &rackID, Details: map[string]any{"rack_position": float64(11)}},
		}
	}
	ok := nodes(map[string]any{"rack_size": float64(24), "rack_width": float64(19), "rack_numbering": "bottom", "rack_show_rear": false,
		"rack_items": []any{map[string]any{"id": "pp", "kind": "patch_panel", "position": float64(0), "units": float64(1), "ports": float64(24)}}},
		map[string]any{"rack_position": float64(5), "rack_face": "front", "rack_depth": "full"}, "server")
	if err := validateRacks(ok, nil); err != nil {
		t.Fatalf("valid racks refused: %v", err)
	}
	cases := []struct {
		name    string
		rack, a map[string]any
		aType   string
		want    string
	}{
		{"clash", map[string]any{}, map[string]any{"rack_position": float64(11)}, "server", "U12–U13 at the front of Main rack hold both Proxmox 1 and NAS"},
		{"vps", map[string]any{}, map[string]any{}, "vps", "Proxmox 1: a VPS cannot be mounted in a rack"},
		{"part", map[string]any{}, map[string]any{}, "gpu", "Proxmox 1: a gpu is a part of a machine and cannot be mounted in a rack"},
		{"size", map[string]any{"rack_size": float64(61)}, map[string]any{}, "server", "Main rack: rack_size must be a whole number from 1 to 60"},
		{"width", map[string]any{"rack_width": float64(23)}, map[string]any{}, "server", "Main rack: rack_width must be 19 or 10"},
		{"numbering", map[string]any{"rack_numbering": "middle"}, map[string]any{}, "server", "rack_numbering must be top or bottom"},
		{"outside", map[string]any{}, map[string]any{"rack_position": float64(23)}, "server", "Proxmox 1 does not fit inside Main rack at its position"},
		{"face", map[string]any{}, map[string]any{"rack_face": "top"}, "server", "rack_face must be front or rear"},
		{"side on server", map[string]any{}, map[string]any{"rack_mount": "side"}, "server", "only a PDU stands in a side channel"},
		{"side with half", map[string]any{}, map[string]any{"rack_mount": "side", "rack_half": "left"}, "pdu", "cannot take half the width"},
		{"side without mount", map[string]any{}, map[string]any{"rack_side": "left"}, "pdu", `rack_side needs rack_mount "side"`},
		{"item kind", map[string]any{"rack_items": []any{map[string]any{"id": "x", "kind": "door", "position": float64(0)}}}, map[string]any{}, "server", `accessory "x" has an unknown kind`},
		{"item twice", map[string]any{"rack_items": []any{map[string]any{"id": "x", "kind": "blank", "position": float64(0)}, map[string]any{"id": "x", "kind": "blank", "position": float64(1)}}}, map[string]any{}, "server", `accessory id "x" is used twice`},
		{"item ports", map[string]any{"rack_items": []any{map[string]any{"id": "x", "kind": "shelf", "position": float64(0), "ports": float64(8)}}}, map[string]any{}, "server", "only a patch panel has ports"},
		{"item clash", map[string]any{"rack_items": []any{map[string]any{"id": "x", "kind": "blank", "position": float64(11), "label": "Vent"}}}, map[string]any{}, "server", "U13 at the front of Main rack hold both Vent and NAS"},
	}
	for _, tc := range cases {
		err := validateRacks(nodes(tc.rack, tc.a, tc.aType), nil)
		if err == nil || !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: got %v, want %q", tc.name, err, tc.want)
		}
	}
}

func TestCatalogRackDetails(t *testing.T) {
	details, _ := catalogHardwareDetails(&models.HardwareComponent{Category: "rack", Brand: "DeskPi", Model: "RackMate T1", Spec: []byte(`{"units":8,"width":"10\""}`)})
	if details["rack_size"] != 8 || details["rack_width"] != 10 || details["rack_units"] != nil || details["units"] != nil {
		t.Fatalf("unexpected rack details: %+v", details)
	}
	details, _ = catalogHardwareDetails(&models.HardwareComponent{Category: "rack", Spec: []byte(`{"units":42}`)})
	if details["rack_size"] != 42 || details["rack_width"] != nil {
		t.Fatalf("unexpected rack details: %+v", details)
	}
}

// Builds saved by the old canvas may already hold overlapping devices: a save
// or a proposal may keep those overlaps but not add one.
func overlappingRack() (SyncGraphInput, string, string) {
	rackID, a, b := uuid.NewString(), uuid.NewString(), uuid.NewString()
	return SyncGraphInput{Name: "Old", Settings: map[string]any{}, Nodes: []NodeDTO{
		{ID: rackID, Type: "rack", Name: "Old rack", Details: map[string]any{"rack_size": 6.0}},
		{ID: a, Type: "server", Name: "A", ParentID: &rackID, Details: map[string]any{"rack_position": 0.0}},
		{ID: b, Type: "server", Name: "B", ParentID: &rackID, Details: map[string]any{"rack_position": 1.0}},
	}}, rackID, a
}

func TestApplyOps_KeepsExistingRackClashes(t *testing.T) {
	base, rackID, a := overlappingRack()
	// Repeating the rack a device sits in is not a new mount.
	mustApply(t, base, TopologyOp{Op: "update_node", Node: a, Parent: strPtr(rackID), Name: strPtr("Renamed")})
	mustApply(t, base, TopologyOp{Op: "update_node", Node: a, Name: strPtr("A renamed"), Details: map[string]any{"rack_depth": "full"}})
	mustApply(t, base, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(rackID)})
	if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(rackID), RackU: numPtr(5)}); !strings.Contains(opErr.Message, "is taken by") {
		t.Fatalf("a new clash must be refused: %+v", opErr)
	}
	// Growing into the device it already overlaps adds no new pair.
	mustApply(t, base, TopologyOp{Op: "update_node", Node: a, Details: map[string]any{"rack_units": 4.0}})
	if opErr := applyError(t, base, ApplyOptions{}, TopologyOp{Op: "add_node", Ref: "s", Type: "switch", Parent: strPtr(rackID)}, TopologyOp{Op: "update_node", Node: "s", Details: map[string]any{"rack_units": 6.0}}); !strings.Contains(opErr.Message, "no longer fits") && !strings.Contains(opErr.Message, "is taken by") {
		t.Fatalf("growing into a new clash must be refused: %+v", opErr)
	}
}

func TestBuildService_SaveKeepsExistingRackClashes(t *testing.T) {
	tx := testTx(t)
	svc := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@t.com", Name: "RackClash", GoogleID: uuid.NewString()}
	tx.Create(&user)
	input, rackID, _ := overlappingRack()
	stored := input
	stored.Nodes = input.Nodes[:2]
	build, err := svc.Create(user.ID, stored)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	// The old canvas stored the overlapping device without a check.
	rackUUID, _ := uuid.Parse(rackID)
	overlap := models.Node{ID: uuid.MustParse(input.Nodes[2].ID), BuildID: build.ID, Type: "server", Name: "B", ParentID: &rackUUID, Details: []byte(`{"rack_position": 1}`)}
	if err := tx.Create(&overlap).Error; err != nil {
		t.Fatalf("insert overlap: %v", err)
	}
	save := func(change func(*SyncGraphInput)) error {
		loaded, err := svc.GetByID(build.ID)
		if err != nil {
			t.Fatal(err)
		}
		next, err := BuildToSyncInput(loaded)
		if err != nil {
			t.Fatal(err)
		}
		change(&next)
		return svc.SaveAndCalculateTx(tx, build.ID, user.ID, next, NewIPService(tx))
	}
	if err := save(func(in *SyncGraphInput) {}); err != nil {
		t.Fatalf("an unchanged build must save: %v", err)
	}
	if err := save(func(in *SyncGraphInput) { in.Name = "Renamed" }); err != nil {
		t.Fatalf("an unrelated edit must save: %v", err)
	}
	err = save(func(in *SyncGraphInput) {
		in.Nodes = append(in.Nodes, NodeDTO{ID: uuid.NewString(), Type: "server", Name: "C", ParentID: &rackID, Details: map[string]any{"rack_position": 0.0}})
	})
	if err == nil || !strings.Contains(err.Error(), "hold both A and C") {
		t.Fatalf("a third device on the overlap must be refused: %v", err)
	}
}

func TestApplyOps_VerticalStripsFollowTheRack(t *testing.T) {
	f := newOpsFixture()
	result := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "rack", Type: "rack", Name: strPtr("Rack")},
		TopologyOp{Op: "add_node", Ref: "pdu", Type: "pdu", Parent: strPtr("rack"), Details: map[string]any{"rack_mount": "side"}},
	)
	rackID, pduID := result.Refs["rack"], result.Refs["pdu"]
	if got := rack.MountOf("pdu", findNode(t, result.Input, pduID).Details, rack.StyleElevation); got.Units != rack.DefaultSize || got.Side != rack.Right {
		t.Fatalf("a new strip is as long as the rack: %+v", got)
	}
	shrunk := mustApply(t, result.Input, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_size": 12.0}})
	if got := rack.MountOf("pdu", findNode(t, shrunk.Input, pduID).Details, rack.StyleElevation); got.Units != 12 || *got.Slot != 0 {
		t.Fatalf("a full-length strip shrinks with its rack: %+v", got)
	}
	grown := mustApply(t, shrunk.Input, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_size": 42.0}})
	if got := rack.MountOf("pdu", findNode(t, grown.Input, pduID).Details, rack.StyleElevation); got.Units != 42 || *got.Slot != 0 {
		t.Fatalf("a full-length strip grows with its rack: %+v", got)
	}
	// A shorter strip keeps its length and its unit numbers.
	short := mustApply(t, grown.Input, TopologyOp{Op: "add_node", Ref: "p2", Type: "pdu", Parent: strPtr(rackID), Details: map[string]any{"rack_mount": "side", "rack_side": "left", "rack_units": 10.0}})
	if opErr := applyError(t, short.Input, ApplyOptions{}, TopologyOp{Op: "update_node", Node: rackID, Details: map[string]any{"rack_size": 8.0}}); !strings.Contains(opErr.Message, "would no longer fit in 8 units") {
		t.Fatalf("a short strip that no longer fits refuses the resize: %+v", opErr)
	}
}

// A version or a gallery entry stored with overlapping rack devices is still
// restored or forked, even when the build has been repaired since.
func insertOverlappingRack(t *testing.T, db *gorm.DB, buildID uuid.UUID) (rackID, a, b uuid.UUID) {
	t.Helper()
	rackID, a, b = uuid.New(), uuid.New(), uuid.New()
	for _, n := range []models.Node{
		{ID: rackID, BuildID: buildID, Type: "rack", Name: "Old rack", Details: []byte(`{"rack_size": 6}`)},
		{ID: a, BuildID: buildID, Type: "server", Name: "A", ParentID: &rackID, Details: []byte(`{"rack_position": 0}`)},
		{ID: b, BuildID: buildID, Type: "server", Name: "B", ParentID: &rackID, Details: []byte(`{"rack_position": 1}`)},
	} {
		if err := db.Create(&n).Error; err != nil {
			t.Fatalf("insert %s: %v", n.Name, err)
		}
	}
	return rackID, a, b
}

func TestVersions_RestoreKeepsTheSnapshotsRackClashes(t *testing.T) {
	f := newProposalFixture(t)
	_, _, b := insertOverlappingRack(t, f.tx, f.build.ID)
	versions := f.versions()
	named, err := versions.CreateNamed(f.build.ID, f.userID, "With overlap")
	if err != nil {
		t.Fatalf("named: %v", err)
	}
	// The canvas repairs the rack: B moves to a free unit.
	input, err := BuildToSyncInput(f.reload(t))
	if err != nil {
		t.Fatal(err)
	}
	for i := range input.Nodes {
		if input.Nodes[i].ID == b.String() {
			input.Nodes[i].Details["rack_position"] = 4.0
		}
	}
	repaired, err := f.builds.UpdateAndCalculate(f.build.ID, f.userID, input, f.ip)
	if err != nil {
		t.Fatalf("repair: %v", err)
	}
	if _, err := versions.Restore(f.build.ID, named.ID, f.userID, repaired.Revision); err != nil {
		t.Fatalf("a version with an old overlap must restore: %v", err)
	}
}

func TestGalleryFork_KeepsTheEntrysRackClashes(t *testing.T) {
	f := newGalleryFixture(t)
	insertOverlappingRack(t, f.db, f.build.ID)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Old rack lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	admin := f.admin(t)
	if _, err := f.gallery.Moderate(entry.ID, admin.ID, "approve", ""); err != nil {
		t.Fatalf("approve: %v", err)
	}
	fork, err := f.gallery.Fork(entry.ID, admin.ID)
	if err != nil {
		t.Fatalf("an entry with an old overlap must fork: %v", err)
	}
	if len(fork.Nodes) != 5 {
		t.Fatalf("fork has %d nodes", len(fork.Nodes))
	}
}

// The critic's case: a proposal puts a PDU at the rear of rack A, which then
// grows a rear face over rack B standing beside it. B moves clear; a card
// below A is untouched.
func TestApplyOps_GrownRackPushesItsNeighbours(t *testing.T) {
	rackA, rackB, card, pdu := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	spec := rack.SpecOf(map[string]any{})
	frontW, height := rack.Box(spec, []string{rack.Front})
	base := SyncGraphInput{Name: "Two racks", Settings: map[string]any{}, Nodes: []NodeDTO{
		{ID: rackA, Type: "rack", Name: "Rack A", X: 80, Y: 80, Details: map[string]any{}},
		{ID: rackB, Type: "rack", Name: "Rack B", X: 80 + frontW + 40, Y: 80, Details: map[string]any{}},
		{ID: card, Type: "nas", Name: "NAS", X: 80, Y: 80 + height + 100, Details: map[string]any{}},
		{ID: pdu, Type: "pdu", Name: "PDU A", X: 80, Y: 80 + height + 400, Details: map[string]any{}},
	}}
	result := mustApply(t, base, TopologyOp{Op: "update_node", Node: pdu, Parent: strPtr(rackA), RackFace: strPtr("rear")})
	nodes := result.Input.Nodes
	a, b := findNode(t, result.Input, rackA), findNode(t, result.Input, rackB)
	grown := nodeBox(a, nodes)
	if grown.w <= frontW {
		t.Fatalf("rack A should show its rear: %v", grown.w)
	}
	if b.X != grown.x+grown.w+rackPushGap || b.Y != 80 {
		t.Fatalf("rack B should move just clear of A: %v,%v (A ends at %v)", b.X, b.Y, grown.x+grown.w)
	}
	if got := findNode(t, result.Input, card); got.X != 80 || got.Y != 80+height+100 {
		t.Fatalf("the card below A must stay: %v,%v", got.X, got.Y)
	}
	for i := range nodes {
		for j := i + 1; j < len(nodes); j++ {
			if nodes[i].ParentID == nil && nodes[j].ParentID == nil && nodeBox(nodes[i], nodes).overlaps(nodeBox(nodes[j], nodes)) {
				t.Fatalf("%s overlaps %s", nodes[i].Name, nodes[j].Name)
			}
		}
	}
}

func TestRackWidthMismatch(t *testing.T) {
	f := newOpsFixture()
	result := mustApply(t, f.base, TopologyOp{Op: "add_node", Ref: "r", Type: "rack", Name: strPtr("Cabin rack"), Details: map[string]any{"rack_size": 9.0, "rack_width": 10.0}})
	big := TopologyOp{Op: "add_node", Type: "switch", Name: strPtr("Core switch"), Parent: strPtr(result.Refs["r"]), Details: map[string]any{"form_factor": "1U rack"}}
	if opErr := applyError(t, result.Input, ApplyOptions{}, big); !strings.Contains(opErr.Message, "Core switch is 19-inch; Cabin rack is 10-inch") {
		t.Fatalf("a 19-inch device must not go in a 10-inch rack: %+v", opErr)
	}
	mustApply(t, result.Input, TopologyOp{Op: "add_node", Type: "switch", Parent: strPtr(result.Refs["r"]), Details: map[string]any{"form_factor": "1U rack, 10-inch"}})

	wide := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "r", Type: "rack", Name: strPtr("Main rack")},
		TopologyOp{Op: "add_node", Type: "switch", Name: strPtr("Core switch"), Parent: strPtr("r"), Details: map[string]any{"form_factor": "1U rack"}},
	)
	if opErr := applyError(t, wide.Input, ApplyOptions{}, TopologyOp{Op: "update_node", Node: wide.Refs["r"], Details: map[string]any{"rack_width": 10.0}}); !strings.Contains(opErr.Message, "Core switch is 19-inch; Main rack is 10-inch") {
		t.Fatalf("a rack holding a 19-inch device must not become 10-inch: %+v", opErr)
	}

	rackID, sw := uuid.New(), uuid.New()
	warnings := rackWidthWarnings([]models.Node{
		{ID: rackID, Type: "rack", Name: "Cabin rack", Details: json.RawMessage(`{"rack_width": 10}`)},
		{ID: sw, Type: "switch", Name: "Core switch", ParentID: &rackID, Details: json.RawMessage(`{"form_factor": "1U rack"}`)},
	})
	if len(warnings) != 1 || warnings[0].Code != "rack_width_mismatch" || warnings[0].NodeID != sw.String() || warnings[0].Message != "Core switch is 19-inch; Cabin rack is 10-inch" {
		t.Fatalf("warnings: %+v", warnings)
	}
}
