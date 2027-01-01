package services

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/rack"
)

// Mounting, moving and taking devices out of racks in the change-set engine.
// Positions follow package rack, so a device lands where the canvas draws it.

// otherRackContents is what a rack holds besides the device with id skip.
func otherRackContents(nodes []NodeDTO, rackID, skip string, spec rack.Spec) rack.Contents {
	devices := []rack.Device{}
	for _, d := range rackDevices(nodes, rackID) {
		if d.ID != skip {
			devices = append(devices, d)
		}
	}
	return rack.ContentsOf(spec, devices)
}

// mountClash names what already takes the space m would take at slot; "" when it is free.
func mountClash(spec rack.Spec, contents rack.Contents, m rack.Mount, slot int) string {
	if m.Side != "" {
		for _, s := range contents.Strips {
			if got, ok := rack.NearestFreeStripSlot(spec, []rack.Strip{s}, m.Units, m.Face, m.Side, slot, ""); !ok || got != slot {
				return s.Name
			}
		}
		return ""
	}
	for _, b := range contents.Blocks {
		if !rack.FitsAt(spec, []rack.Block{b}, rack.WantOf(m), slot, "") {
			return b.Name
		}
	}
	return ""
}

func placeDescription(spec rack.Spec, m rack.Mount, slot int) string {
	if m.Side != "" {
		return fmt.Sprintf("the %s channel at the %s", m.Side, m.Face)
	}
	return fmt.Sprintf("%s at the %s", rack.UnitLabel(spec, slot, m.Units), m.Face)
}

// rackNode mounts a node in a rack (or moves it inside one) and returns the rack's id.
func (ed *topologyEditor) rackNode(nodeIdx int, parentToken string, op TopologyOp) (string, error) {
	rackID, err := ed.resolveNode(parentToken, "parent")
	if err != nil {
		return "", err
	}
	rackNode := ed.graph.Nodes[ed.nodeIndex(rackID)]
	node := &ed.graph.Nodes[nodeIdx]
	if rackNode.Type != "rack" {
		return "", fmt.Errorf("parent %q is a %s, not a rack", rackNode.Name, rackNode.Type)
	}
	if node.Type == "rack" {
		return "", errors.New("racks cannot be placed inside other racks")
	}
	if node.Details == nil {
		node.Details = map[string]any{}
	}
	spec := rack.SpecOf(rackNode.Details)
	if spec.Style == rack.StyleClassic {
		if !rack.IsClassicMountable(node.Type) {
			return "", fmt.Errorf("%q is a %s and cannot be mounted in a rack", node.Name, node.Type)
		}
		if op.RackFace != nil || op.RackHalf != nil {
			return "", fmt.Errorf("%s is a classic rack; the owner can redraw it to scale on the canvas", rackNode.Name)
		}
		// A classic rack has one face and full-width rows only.
		for _, key := range elevationMountKeys {
			delete(node.Details, key)
		}
	} else if !rack.IsRackable(node.Type) {
		return "", fmt.Errorf("%q is a %s and cannot be mounted in a rack", node.Name, node.Type)
	} else if spec.Width == 10 && rack.DeviceWidthOf(node.Details) == 19 {
		return "", errors.New(rackWidthMessage(node.Name, rackNode.Name))
	}
	if op.RackFace != nil {
		switch *op.RackFace {
		case rack.Front:
			delete(node.Details, "rack_face")
		case rack.Rear:
			node.Details["rack_face"] = rack.Rear
		default:
			return "", errors.New("rack_face must be front or rear")
		}
	}
	if op.RackHalf != nil {
		switch *op.RackHalf {
		case rack.Left, rack.Right:
			node.Details["rack_half"] = *op.RackHalf
		case "", "full":
			delete(node.Details, "rack_half")
		default:
			return "", errors.New("rack_half must be left, right or full")
		}
	}
	defaultStripLength(node, spec)
	m := rack.MountOf(node.Type, node.Details, spec.Style)
	if m.Side != "" && node.Details["rack_half"] != nil {
		return "", fmt.Errorf("%q stands in a side channel and cannot take half the width", node.Name)
	}
	if m.Units > spec.Size {
		return "", fmt.Errorf("%q needs %dU but rack %q only has %dU", node.Name, m.Units, rackNode.Name, spec.Size)
	}
	contents := otherRackContents(ed.graph.Nodes, rackID, node.ID, spec)
	sameRack := node.ParentID != nil && *node.ParentID == rackID
	if sameRack && m.Slot == nil && spec.Style == rack.StyleClassic {
		// A card in a classic rack may have only its y.
		row := rack.ClassicSlotOf(node.Details, node.Y)
		m.Slot = &row
	}

	var slot int
	switch {
	case op.RackU != nil:
		u := *op.RackU
		if u != math.Trunc(u) || u < 1 || u > float64(spec.Size) {
			return "", fmt.Errorf("rack_u must be a whole unit number from 1 to %d on rack %q", spec.Size, rackNode.Name)
		}
		slot = rack.SlotForLowestUnit(spec, int(u), m.Units)
		if slot < 0 || slot+m.Units > spec.Size {
			return "", fmt.Errorf("%q is %dU and does not fit with its lowest unit at U%d of rack %q", node.Name, m.Units, int(u), rackNode.Name)
		}
		if other := mountClash(spec, contents, m, slot); other != "" {
			return "", fmt.Errorf("%s of rack %q is taken by %q", placeDescription(spec, m, slot), rackNode.Name, other)
		}
	case sameRack && m.Slot != nil:
		slot = *m.Slot
		if slot+m.Units > spec.Size {
			return "", fmt.Errorf("%q is %dU and no longer fits in rack %q", node.Name, m.Units, rackNode.Name)
		}
		if other := mountClash(spec, contents, m, slot); other != "" {
			return "", fmt.Errorf("%s of rack %q is taken by %q", placeDescription(spec, m, slot), rackNode.Name, other)
		}
	default:
		var ok bool
		if m.Side != "" {
			slot, ok = rack.NearestFreeStripSlot(spec, contents.Strips, m.Units, m.Face, m.Side, 0, "")
		} else {
			fromBottom := rack.FillsFromBottom(node.Type) && spec.Style != rack.StyleClassic
			slot, ok = rack.FirstFreeSlot(spec, contents.Blocks, rack.WantOf(m), fromBottom, "")
		}
		if !ok {
			return "", fmt.Errorf("rack %q has no free room for %q (%dU) at the %s", rackNode.Name, node.Name, m.Units, m.Face)
		}
	}

	oldRack := ""
	if node.ParentID != nil && !sameRack {
		oldRack = *node.ParentID
	}
	node.ParentID = &rackID
	node.Details["rack_position"] = slot
	relayoutRack(ed.graph.Nodes, rackID)
	if oldRack != "" {
		relayoutRack(ed.graph.Nodes, oldRack)
	}
	ed.dropPending(node.ID)
	return rackID, nil
}

// unmount takes a device out of its rack. It is placed again like a new
// node, clear of everything on the canvas, unless the operation gives x/y.
func (ed *topologyEditor) unmount(nodeIdx int) {
	node := &ed.graph.Nodes[nodeIdx]
	rackID := *node.ParentID
	node.ParentID = nil
	for _, key := range []string{"rack_position", "rack_face", "rack_half"} {
		delete(node.Details, key)
	}
	ed.pending = append(ed.pending, node.ID)
	relayoutRack(ed.graph.Nodes, rackID)
}

// defaultStripLength makes a vertical strip without its own length as long as the rack.
func defaultStripLength(node *NodeDTO, spec rack.Spec) {
	if rack.CanMountAtSide(node.Type) && node.Details["rack_mount"] == "side" && node.Details["rack_units"] == nil {
		node.Details["rack_units"] = spec.Size
	}
}

// checkRackDetails keeps the mount keys consistent after a details change.
func checkRackDetails(node *NodeDTO) error {
	if node.Details["rack_side"] != nil && node.Details["rack_mount"] != "side" {
		return errors.New(`details.rack_side needs details.rack_mount "side"`)
	}
	if node.Details["rack_mount"] == "side" {
		delete(node.Details, "rack_half")
	}
	return nil
}

// checkMountFits checks that a mounted device still fits where it sits.
func (ed *topologyEditor) checkMountFits(nodeIdx int) error {
	node := &ed.graph.Nodes[nodeIdx]
	if err := checkRackDetails(node); err != nil {
		return err
	}
	rackIdx := ed.nodeIndex(*node.ParentID)
	if rackIdx < 0 {
		return nil
	}
	rackNode := ed.graph.Nodes[rackIdx]
	spec := rack.SpecOf(rackNode.Details)
	defaultStripLength(node, spec)
	m := rack.MountOf(node.Type, node.Details, spec.Style)
	if m.Slot == nil {
		return nil
	}
	if *m.Slot+m.Units > spec.Size {
		return fmt.Errorf("%q is %dU and no longer fits in rack %q at its place", node.Name, m.Units, rackNode.Name)
	}
	contents := otherRackContents(ed.graph.Nodes, rackNode.ID, node.ID, spec)
	if other := mountClash(spec, contents, m, *m.Slot); other != "" {
		// An overlap the build already held may stay; a new one may not.
		for key := range rackClashKeys(ed.graph.Nodes) {
			if !ed.allowedClashes[key] && strings.Contains(key, node.ID) {
				return fmt.Errorf("%s of rack %q is taken by %q", placeDescription(spec, m, *m.Slot), rackNode.Name, other)
			}
		}
	}
	return nil
}

// reshapeRack follows a change of a rack's settings: a new size moves every
// device and accessory so each keeps its unit number, or is refused.
func (ed *topologyEditor) reshapeRack(rackIdx int, before map[string]any) error {
	rackNode := &ed.graph.Nodes[rackIdx]
	old := rack.SpecOf(before)
	if spec := rack.SpecOf(rackNode.Details); spec.Width == 10 && old.Width != 10 {
		for _, d := range rackDevices(ed.graph.Nodes, rackNode.ID) {
			if rack.DeviceWidthOf(d.Details) == 19 {
				return errors.New(rackWidthMessage(d.Name, rackNode.Name))
			}
		}
	}
	size := rack.SizeOf(rackNode.Details)
	if size != old.Size {
		contents := rack.ContentsOf(old, rackDevices(ed.graph.Nodes, rackNode.ID))
		things := make([]rack.Thing, 0, len(contents.Blocks)+len(contents.Strips))
		for _, b := range contents.Blocks {
			things = append(things, rack.Thing{ID: b.ID, Name: b.Name, Slot: b.Slot, Units: b.Units})
		}
		// A strip as long as the rack follows its size, as on the canvas.
		fullLength := map[string]bool{}
		for _, s := range contents.Strips {
			if s.Slot == 0 && s.Units == old.Size {
				fullLength[s.ID] = true
				continue
			}
			things = append(things, rack.Thing{ID: s.ID, Name: s.Name, Slot: s.Slot, Units: s.Units})
		}
		slots, err := rack.SlotsAfterResize(old, size, things)
		if err != nil {
			return fmt.Errorf("rack %q cannot become %dU: %v", rackNode.Name, size, err)
		}
		for i := range ed.graph.Nodes {
			child := &ed.graph.Nodes[i]
			if child.ParentID == nil || *child.ParentID != rackNode.ID {
				continue
			}
			if fullLength[child.ID] {
				child.Details["rack_position"] = 0
				child.Details["rack_units"] = size
			} else if slot, ok := slots[child.ID]; ok {
				child.Details["rack_position"] = slot
			}
		}
		if list, ok := rackNode.Details["rack_items"].([]any); ok {
			moved := make([]any, len(list))
			for i, entry := range list {
				raw, isMap := entry.(map[string]any)
				id, _ := raw["id"].(string)
				if slot, found := slots[id]; isMap && found {
					clone := make(map[string]any, len(raw))
					for k, v := range raw {
						clone[k] = v
					}
					clone["position"] = slot
					entry = clone
				}
				moved[i] = entry
			}
			rackNode.Details["rack_items"] = moved
		}
	}
	relayoutRack(ed.graph.Nodes, rackNode.ID)
	return nil
}
