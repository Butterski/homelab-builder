package services

import (
	"math"
	"sort"

	"github.com/Butterski/homelab-builder/backend/internal/rack"
)

// Canvas geometry, mirrored from the builder (the rendered node cards; racks
// come from package rack) so server-placed nodes land where a person would drop them.
const (
	layoutGrid        = 20.0
	layoutStepX       = 280.0
	layoutStepY       = 260.0
	layoutNodeWidth   = 250.0
	layoutNodeHeight  = 210.0
	layoutOriginX     = 80.0
	layoutOriginY     = 80.0
	layoutSearchSteps = 12
)

type layoutBox struct{ x, y, w, h float64 }

func (b layoutBox) overlaps(other layoutBox) bool {
	return b.x < other.x+other.w && other.x < b.x+b.w && b.y < other.y+other.h && other.y < b.y+b.h
}

func snapToGrid(value float64) float64 {
	return math.Round(value/layoutGrid) * layoutGrid
}

// rackDevices lists the devices mounted in a rack, in graph order.
func rackDevices(nodes []NodeDTO, rackID string) []rack.Device {
	devices := []rack.Device{}
	for _, node := range nodes {
		if node.ParentID != nil && *node.ParentID == rackID {
			devices = append(devices, rack.Device{ID: node.ID, Name: node.Name, Type: node.Type, Details: node.Details})
		}
	}
	return devices
}

// rackLayout is a rack's settings and the faces it is drawn with.
func rackLayout(nodes []NodeDTO, r NodeDTO) (rack.Spec, []string) {
	spec := rack.SpecOf(r.Details)
	return spec, rack.FacesOf(spec, rackDevices(nodes, r.ID))
}

// relayoutRack puts every placed device of a rack at its panel, as the canvas
// draws it: the faces, and so the rear's x, follow what is mounted.
func relayoutRack(nodes []NodeDTO, rackID string) {
	idx := -1
	for i := range nodes {
		if nodes[i].ID == rackID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return
	}
	spec, faces := rackLayout(nodes, nodes[idx])
	for i := range nodes {
		node := &nodes[i]
		if node.ParentID == nil || *node.ParentID != rackID {
			continue
		}
		if rect, ok := rack.MountRect(spec, faces, rack.MountOf(node.Type, node.Details, spec.Style)); ok {
			node.X, node.Y = rect.X, rect.Y
		}
	}
}

// absolutePosition resolves a node's canvas position; racked nodes store
// coordinates relative to their rack.
func absolutePosition(node NodeDTO, byID map[string]NodeDTO) (float64, float64) {
	if node.ParentID != nil {
		if parent, ok := byID[*node.ParentID]; ok {
			return parent.X + node.X, parent.Y + node.Y
		}
	}
	return node.X, node.Y
}

func nodeBox(node NodeDTO, nodes []NodeDTO) layoutBox {
	if node.Type == "rack" {
		spec, faces := rackLayout(nodes, node)
		width, height := rack.Box(spec, faces)
		return layoutBox{node.X, node.Y, width, height}
	}
	return layoutBox{node.X, node.Y, layoutNodeWidth, layoutNodeHeight}
}

// placeNodes assigns canvas positions to the nodes in pending, in order. A node
// goes below a neighbour it is cabled to (upstream first); unconnected nodes
// start a row under everything else, and racks go to the right.
func placeNodes(nodes []NodeDTO, edges []EdgeDTO, pending []string) {
	if len(pending) == 0 {
		return
	}
	index := make(map[string]int, len(nodes))
	for i, node := range nodes {
		index[node.ID] = i
	}
	waiting := make(map[string]bool, len(pending))
	for _, id := range pending {
		waiting[id] = true
	}

	placedBoxes := func() []layoutBox {
		boxes := make([]layoutBox, 0, len(nodes))
		for _, node := range nodes {
			if waiting[node.ID] || node.ParentID != nil {
				continue
			}
			boxes = append(boxes, nodeBox(node, nodes))
		}
		return boxes
	}
	isFree := func(candidate layoutBox, boxes []layoutBox) bool {
		for _, box := range boxes {
			if candidate.overlaps(box) {
				return false
			}
		}
		return true
	}
	byID := func() map[string]NodeDTO {
		lookup := make(map[string]NodeDTO, len(nodes))
		for _, node := range nodes {
			lookup[node.ID] = node
		}
		return lookup
	}
	// anchorFor returns a placed neighbour, preferring the upstream (source) side.
	anchorFor := func(id string) (NodeDTO, bool) {
		var fallback *NodeDTO
		for _, edge := range edges {
			if edge.Target == id && !waiting[edge.Source] {
				if i, ok := index[edge.Source]; ok {
					return nodes[i], true
				}
			}
			if edge.Source == id && !waiting[edge.Target] && fallback == nil {
				if i, ok := index[edge.Target]; ok {
					neighbour := nodes[i]
					fallback = &neighbour
				}
			}
		}
		if fallback != nil {
			return *fallback, true
		}
		return NodeDTO{}, false
	}

	remaining := append([]string(nil), pending...)
	for len(remaining) > 0 {
		// Place nodes that already have a positioned neighbour first, so chains
		// unfold from the existing topology outwards.
		pick := 0
		for i, id := range remaining {
			if _, ok := anchorFor(id); ok {
				pick = i
				break
			}
		}
		id := remaining[pick]
		remaining = append(remaining[:pick], remaining[pick+1:]...)
		i, ok := index[id]
		if !ok {
			continue
		}

		boxes := placedBoxes()
		minX, minY, maxX, maxY := layoutOriginX, layoutOriginY, layoutOriginX, layoutOriginY
		for n, box := range boxes {
			if n == 0 {
				minX, minY, maxX, maxY = box.x, box.y, box.x+box.w, box.y+box.h
				continue
			}
			minX, minY = math.Min(minX, box.x), math.Min(minY, box.y)
			maxX, maxY = math.Max(maxX, box.x+box.w), math.Max(maxY, box.y+box.h)
		}

		node := &nodes[i]
		size := nodeBox(*node, nodes)
		place := func(x, y float64) bool {
			candidate := layoutBox{snapToGrid(x), snapToGrid(y), size.w, size.h}
			if !isFree(candidate, boxes) {
				return false
			}
			node.X, node.Y = candidate.x, candidate.y
			return true
		}

		placed := false
		switch {
		case node.Type == "rack":
			x := layoutOriginX
			if len(boxes) > 0 {
				x = maxX + 60
			}
			for step := 0; step < layoutSearchSteps*4 && !placed; step++ {
				placed = place(x+float64(step)*(size.w+40), minY)
			}
		case len(boxes) == 0:
			placed = place(layoutOriginX, layoutOriginY)
		default:
			if anchor, hasAnchor := anchorFor(id); hasAnchor {
				ax, ay := absolutePosition(anchor, byID())
				for row := 1; row <= 3 && !placed; row++ {
					y := ay + float64(row)*layoutStepY
					for step := 0; step <= layoutSearchSteps && !placed; step++ {
						placed = place(ax+float64(step)*layoutStepX, y)
						if !placed && step > 0 {
							placed = place(ax-float64(step)*layoutStepX, y)
						}
					}
				}
			}
			for step := 0; step < layoutSearchSteps*8 && !placed; step++ {
				placed = place(minX+float64(step)*layoutStepX, maxY+50)
			}
		}
		if !placed {
			node.X, node.Y = snapToGrid(maxX+60), snapToGrid(maxY+50)
		}
		delete(waiting, id)
	}
}

// rackPushGap is how far clear of a grown rack a pushed box lands, as on the canvas.
const rackPushGap = 24.0

// rackBoxes are the boxes of the racks on the canvas.
func rackBoxes(nodes []NodeDTO) map[string]layoutBox {
	boxes := map[string]layoutBox{}
	for _, node := range nodes {
		if node.Type == "rack" && node.ParentID == nil {
			boxes[node.ID] = nodeBox(node, nodes)
		}
	}
	return boxes
}

// pushFromGrownRacks moves what a rack's grown box now covers just clear of
// it: right when the rack grew wider, down when it grew taller (for a box
// below the old rack). From the left, each moved box pushes what it then
// covers in the same direction. Cards use the server's size estimate, racks
// their exact box. Nodes waiting for placement are left to placeNodes.
func pushFromGrownRacks(nodes []NodeDTO, before map[string]layoutBox, pending []string) {
	skip := make(map[string]bool, len(pending))
	for _, id := range pending {
		skip[id] = true
	}
	for i := range nodes {
		old, existed := before[nodes[i].ID]
		if !existed || nodes[i].ParentID != nil {
			continue
		}
		grown := nodeBox(nodes[i], nodes)
		if grown.w <= old.w && grown.h <= old.h {
			continue
		}
		pushers := []int{i}
		// Boxes only move right or down, so this ends; the cap is a guard.
		for steps := 0; len(pushers) > 0 && steps < len(nodes)*len(nodes); steps++ {
			pusher := pushers[0]
			pushers = pushers[1:]
			box := nodeBox(nodes[pusher], nodes)
			var hit []int
			for j := range nodes {
				if j == pusher || j == i || nodes[j].ParentID != nil || skip[nodes[j].ID] {
					continue
				}
				if box.overlaps(nodeBox(nodes[j], nodes)) {
					hit = append(hit, j)
				}
			}
			sort.SliceStable(hit, func(a, b int) bool { return nodes[hit[a]].X < nodes[hit[b]].X })
			for _, j := range hit {
				down := grown.h > old.h && (grown.w <= old.w || nodes[j].Y >= old.y+old.h)
				if down {
					nodes[j].Y = box.y + box.h + rackPushGap
				} else {
					nodes[j].X = box.x + box.w + rackPushGap
				}
				pushers = append(pushers, j)
			}
		}
	}
}
