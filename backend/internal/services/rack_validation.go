package services

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// clashKey names a clash pair in a rack, whatever the order of the pair.
func clashKey(rackID string, pair rack.Pair) string {
	a, b := pair.AID, pair.BID
	if b < a {
		a, b = b, a
	}
	return rackID + "\x00" + a + "\x00" + b
}

// rackClashKeys lists the clash pairs a graph already holds. Builds saved by
// the old canvas may hold overlaps; a save may keep them but not add any.
func rackClashKeys(nodes []NodeDTO) map[string]bool {
	keys := map[string]bool{}
	children := map[string][]rack.Device{}
	for _, node := range nodes {
		if node.ParentID != nil {
			children[*node.ParentID] = append(children[*node.ParentID], rack.Device{ID: node.ID, Name: node.Name, Type: node.Type, Details: node.Details})
		}
	}
	for _, node := range nodes {
		if node.Type != "rack" || rack.IsClassic(node.Details) {
			continue
		}
		spec := rack.SpecOf(node.Details)
		for _, pair := range rack.Clashes(rack.ContentsOf(spec, children[node.ID])) {
			keys[clashKey(node.ID, pair)] = true
		}
	}
	return keys
}

// storedRackClashKeys is rackClashKeys of a build as it is stored.
func storedRackClashKeys(tx *gorm.DB, buildID uuid.UUID) (map[string]bool, error) {
	var stored []models.Node
	if err := tx.Select("id", "type", "name", "parent_id", "details").
		Where("build_id = ? AND (type = ? OR parent_id IS NOT NULL)", buildID, "rack").Find(&stored).Error; err != nil {
		return nil, err
	}
	nodes := make([]NodeDTO, 0, len(stored))
	for _, n := range stored {
		details, _ := detailsMap(n.Details)
		dto := NodeDTO{ID: n.ID.String(), Type: n.Type, Name: n.Name, Details: details}
		if n.ParentID != nil {
			parent := n.ParentID.String()
			dto.ParentID = &parent
		}
		nodes = append(nodes, dto)
	}
	return rackClashKeys(nodes), nil
}

// validateRacks checks the stored rack keys of a graph: the settings and
// accessories of every rack, where each device is mounted, and that nothing
// in a rack takes the same space as something else, unless the pair is in
// allowed (clashes the build already held).
func validateRacks(nodes []NodeDTO, allowed map[string]bool) error {
	issues := []string{}
	byID := make(map[string]NodeDTO, len(nodes))
	for _, node := range nodes {
		byID[node.ID] = node
	}
	children := map[string][]rack.Device{}
	for _, node := range nodes {
		if node.Type == "rack" {
			issues = append(issues, rackSettingIssues(node)...)
			continue
		}
		if _, styled := node.Details["rack_style"]; styled {
			issues = append(issues, fmt.Sprintf("%s: rack_style only applies to racks", rackName(node)))
		}
		parent, mounted := NodeDTO{}, false
		if node.ParentID != nil {
			parent, mounted = byID[*node.ParentID]
			mounted = mounted && parent.Type == "rack"
		}
		if !mounted {
			continue
		}
		if rack.IsClassic(parent.Details) {
			// A classic rack is checked the old way: no clash check, parts and a VPS allowed.
			issues = append(issues, classicMountIssues(node, parent)...)
			continue
		}
		if node.Type == "vps" {
			issues = append(issues, fmt.Sprintf("%s: a VPS cannot be mounted in a rack", rackName(node)))
			continue
		}
		if !rack.IsRackable(node.Type) {
			// Floor types are reported by validateEdgeEndpoints.
			if !floorNodeTypes[node.Type] {
				issues = append(issues, fmt.Sprintf("%s: a %s is a part of a machine and cannot be mounted in a rack", rackName(node), node.Type))
			}
			continue
		}
		size := rack.SizeOf(parent.Details)
		before := len(issues)
		issues = append(issues, mountIssues(node, parent, size)...)
		if len(issues) == before {
			children[parent.ID] = append(children[parent.ID], rack.Device{ID: node.ID, Name: rackName(node), Type: node.Type, Details: node.Details})
		}
	}
	for _, node := range nodes {
		if node.Type != "rack" {
			continue
		}
		spec := rack.SpecOf(node.Details)
		contents := rack.ContentsOf(spec, children[node.ID])
		for _, pair := range rack.Clashes(contents) {
			if allowed[clashKey(node.ID, pair)] {
				continue
			}
			issues = append(issues, clashMessage(spec, contents, node, pair))
		}
	}
	if len(issues) > 0 {
		return fmt.Errorf("%w: %s", ErrInvalidTopology, summarizeTopologyIssues(issues))
	}
	return nil
}

func rackName(node NodeDTO) string {
	if name := strings.TrimSpace(node.Name); name != "" {
		return name
	}
	return node.ID
}

// clashMessage says where two things in a rack overlap, e.g.
// "U12–U13 at the front of Main rack hold both Proxmox 1 and NAS".
func clashMessage(spec rack.Spec, contents rack.Contents, rackNode NodeDTO, pair rack.Pair) string {
	for _, a := range contents.Blocks {
		if a.ID != pair.AID {
			continue
		}
		for _, b := range contents.Blocks {
			if b.ID != pair.BID {
				continue
			}
			top := max(a.Slot, b.Slot)
			bottom := min(a.Slot+a.Units, b.Slot+b.Units)
			face := a.Face
			if a.Depth == rack.Full && b.Depth != rack.Full {
				face = b.Face
			}
			return fmt.Sprintf("%s at the %s of %s hold both %s and %s", rack.UnitLabel(spec, top, bottom-top), face, rackName(rackNode), pair.AName, pair.BName)
		}
	}
	for _, a := range contents.Strips {
		if a.ID == pair.AID {
			return fmt.Sprintf("the %s channel at the %s of %s holds both %s and %s", a.Side, a.Face, rackName(rackNode), pair.AName, pair.BName)
		}
	}
	return fmt.Sprintf("%s and %s take the same space in %s", pair.AName, pair.BName, rackName(rackNode))
}

func wholeIn(value any, low, high int) bool {
	n, ok := rack.WholeNumber(value)
	return ok && n >= low && n <= high
}

// elevationRackKeys and elevationMountKeys exist only in the elevation; a
// classic rack and its devices refuse them until the rack is switched.
var (
	elevationRackKeys  = []string{"rack_width", "rack_numbering", "rack_show_rear", "rack_items"}
	elevationMountKeys = []string{"rack_face", "rack_half", "rack_depth", "rack_mount", "rack_side"}
)

// classicRackIssues checks a classic rack the old way: a whole size and no
// elevation key.
func classicRackIssues(node NodeDTO) []string {
	name := rackName(node)
	issues := []string{}
	if v, ok := node.Details["rack_size"]; ok && !wholeIn(v, 1, rack.MaxSize) {
		issues = append(issues, fmt.Sprintf("%s: rack_size must be a whole number from 1 to %d", name, rack.MaxSize))
	}
	for _, key := range elevationRackKeys {
		if _, ok := node.Details[key]; ok {
			issues = append(issues, fmt.Sprintf("%s: %s needs the rack redrawn to scale", name, key))
		}
	}
	return issues
}

// classicMountIssues checks a device in a classic rack the old way: whole
// numbers for its row and height, and no elevation key.
func classicMountIssues(node, parent NodeDTO) []string {
	name, rackLabel := rackName(node), rackName(parent)
	issues := []string{}
	if v, ok := node.Details["rack_position"]; ok && v != nil && !wholeIn(v, 0, rack.MaxSize-1) {
		issues = append(issues, fmt.Sprintf("%s in %s: rack_position must be a whole number from 0 to %d", name, rackLabel, rack.MaxSize-1))
	}
	if v, ok := node.Details["rack_units"]; ok && !wholeIn(v, 1, rack.MaxSize) {
		issues = append(issues, fmt.Sprintf("%s in %s: rack_units must be a whole number from 1 to %d", name, rackLabel, rack.MaxSize))
	}
	for _, key := range elevationMountKeys {
		if _, ok := node.Details[key]; ok {
			issues = append(issues, fmt.Sprintf("%s: %s of %s needs the rack redrawn to scale", rackLabel, key, name))
		}
	}
	return issues
}

func rackSettingIssues(node NodeDTO) []string {
	name := rackName(node)
	d := node.Details
	if style, ok := d["rack_style"]; ok {
		if style != rack.StyleClassic {
			return []string{fmt.Sprintf(`%s: rack_style can only be "classic"`, name)}
		}
		return classicRackIssues(node)
	}
	issues := []string{}
	size := rack.DefaultSize
	if v, ok := d["rack_size"]; ok {
		if !wholeIn(v, 1, rack.MaxSize) {
			issues = append(issues, fmt.Sprintf("%s: rack_size must be a whole number from 1 to %d", name, rack.MaxSize))
		} else {
			size, _ = rack.WholeNumber(v)
		}
	}
	if v, ok := d["rack_width"]; ok {
		if w, isWhole := rack.WholeNumber(v); !isWhole || (w != 10 && w != 19) {
			issues = append(issues, fmt.Sprintf("%s: rack_width must be 19 or 10", name))
		}
	}
	if v, ok := d["rack_numbering"]; ok && v != "top" && v != "bottom" {
		issues = append(issues, fmt.Sprintf("%s: rack_numbering must be top or bottom", name))
	}
	if v, ok := d["rack_show_rear"]; ok {
		if _, isBool := v.(bool); !isBool {
			issues = append(issues, fmt.Sprintf("%s: rack_show_rear must be true or false", name))
		}
	}
	raw, present := d["rack_items"]
	if !present || raw == nil {
		return issues
	}
	list, ok := raw.([]any)
	if !ok {
		return append(issues, fmt.Sprintf("%s: rack_items must be a list", name))
	}
	if len(list) > rack.MaxItems {
		return append(issues, fmt.Sprintf("%s: at most %d accessories", name, rack.MaxItems))
	}
	seen := map[string]bool{}
	for i, entry := range list {
		item, isMap := entry.(map[string]any)
		if !isMap {
			issues = append(issues, fmt.Sprintf("%s: accessory %d is not an object", name, i+1))
			continue
		}
		id, _ := item["id"].(string)
		if id == "" || len(id) > rack.MaxItemID {
			issues = append(issues, fmt.Sprintf("%s: accessory %d needs an id of 1 to %d characters", name, i+1, rack.MaxItemID))
			continue
		}
		if seen[id] {
			issues = append(issues, fmt.Sprintf("%s: accessory id %q is used twice", name, id))
			continue
		}
		seen[id] = true
		kindName, _ := item["kind"].(string)
		kind, known := rack.ItemKinds[kindName]
		if !known {
			issues = append(issues, fmt.Sprintf("%s: accessory %q has an unknown kind", name, id))
			continue
		}
		label := kind.Label
		if v, has := item["label"]; has && v != nil {
			text, isText := v.(string)
			if !isText || utf8.RuneCountInString(text) > rack.MaxItemLabel || strings.ContainsRune(text, 0) {
				issues = append(issues, fmt.Sprintf("%s: the label of accessory %q must be text of at most %d characters", name, id, rack.MaxItemLabel))
			} else if strings.TrimSpace(text) != "" {
				label = strings.TrimSpace(text)
			}
		}
		units := kind.Units
		if v, has := item["units"]; has {
			if !wholeIn(v, 1, size) {
				issues = append(issues, fmt.Sprintf("%s: %s must take a whole number of units from 1 to %d", name, label, size))
				continue
			}
			units, _ = rack.WholeNumber(v)
		}
		if !wholeIn(item["position"], 0, size-units) {
			issues = append(issues, fmt.Sprintf("%s: %s must sit inside the rack (position from 0 to %d)", name, label, size-units))
		}
		if v, has := item["face"]; has && v != rack.Front && v != rack.Rear {
			issues = append(issues, fmt.Sprintf("%s: the face of %s must be front or rear", name, label))
		}
		if v, has := item["half"]; has && v != nil && v != rack.Left && v != rack.Right {
			issues = append(issues, fmt.Sprintf("%s: the half of %s must be left or right", name, label))
		}
		if v, has := item["ports"]; has {
			if kindName != "patch_panel" {
				issues = append(issues, fmt.Sprintf("%s: only a patch panel has ports, not %s", name, label))
			} else if !wholeIn(v, 1, rack.MaxPatchPorts) {
				issues = append(issues, fmt.Sprintf("%s: %s must have 1 to %d ports", name, label, rack.MaxPatchPorts))
			}
		}
	}
	return issues
}

func mountIssues(node, parent NodeDTO, size int) []string {
	name, rackLabel := rackName(node), rackName(parent)
	d := node.Details
	issues := []string{}
	units := rack.DeviceUnits(node.Type, d, rack.StyleElevation)
	if v, ok := d["rack_units"]; ok {
		if !wholeIn(v, 1, size) {
			issues = append(issues, fmt.Sprintf("%s in %s: rack_units must be a whole number from 1 to %d", name, rackLabel, size))
		}
	} else if units > size {
		issues = append(issues, fmt.Sprintf("%s needs %dU but %s only has %dU", name, units, rackLabel, size))
	}
	if v, ok := d["rack_position"]; ok && v != nil && !wholeIn(v, 0, size-units) {
		issues = append(issues, fmt.Sprintf("%s does not fit inside %s at its position", name, rackLabel))
	}
	if v, ok := d["rack_face"]; ok && v != rack.Front && v != rack.Rear {
		issues = append(issues, fmt.Sprintf("%s in %s: rack_face must be front or rear", name, rackLabel))
	}
	if v, ok := d["rack_depth"]; ok && v != rack.Full && v != rack.Half {
		issues = append(issues, fmt.Sprintf("%s in %s: rack_depth must be full or half", name, rackLabel))
	}
	half, hasHalf := d["rack_half"]
	if hasHalf && half != rack.Left && half != rack.Right {
		issues = append(issues, fmt.Sprintf("%s in %s: rack_half must be left or right", name, rackLabel))
	}
	mount, hasMount := d["rack_mount"]
	if hasMount {
		switch {
		case mount != "side":
			issues = append(issues, fmt.Sprintf(`%s in %s: rack_mount must be "side"`, name, rackLabel))
		case !rack.CanMountAtSide(node.Type):
			issues = append(issues, fmt.Sprintf("%s in %s: only a PDU stands in a side channel", name, rackLabel))
		case hasHalf:
			issues = append(issues, fmt.Sprintf("%s in %s: a strip in a side channel cannot take half the width", name, rackLabel))
		}
	}
	if side, ok := d["rack_side"]; ok {
		if !hasMount {
			issues = append(issues, fmt.Sprintf(`%s in %s: rack_side needs rack_mount "side"`, name, rackLabel))
		} else if side != rack.Left && side != rack.Right {
			issues = append(issues, fmt.Sprintf("%s in %s: rack_side must be left or right", name, rackLabel))
		}
	}
	return issues
}

// rackWidthMessage says a device made for a 19-inch rack sits in a 10-inch one.
func rackWidthMessage(device, rackName string) string {
	return fmt.Sprintf("%s is 19-inch; %s is 10-inch", device, rackName)
}

// rackWidthWarnings lists the 19-inch devices mounted in 10-inch racks.
func rackWidthWarnings(nodes []models.Node) []validationIssue {
	narrow := map[uuid.UUID]string{}
	for _, node := range nodes {
		if node.Type != "rack" {
			continue
		}
		details, _ := detailsMap(node.Details)
		if spec := rack.SpecOf(details); spec.Width == 10 {
			narrow[node.ID] = node.Name
		}
	}
	var issues []validationIssue
	if len(narrow) == 0 {
		return issues
	}
	for _, node := range nodes {
		if node.ParentID == nil {
			continue
		}
		rackName, inNarrow := narrow[*node.ParentID]
		if !inNarrow {
			continue
		}
		details, _ := detailsMap(node.Details)
		if rack.DeviceWidthOf(details) == 19 {
			issues = append(issues, validationIssue{NodeID: node.ID.String(), Message: rackWidthMessage(node.Name, rackName), Code: "rack_width_mismatch"})
		}
	}
	return issues
}
