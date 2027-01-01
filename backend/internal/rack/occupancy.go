package rack

import "fmt"

// Block is something that takes units: a device panel or an accessory.
type Block struct {
	ID, Kind, Name string // Kind: "device" | "item"
	Slot, Units    int
	Face, Half     string
	Depth          string
	Surface        bool // a shelf: devices stand in its units
}

// Strip is a vertical strip in a side channel.
type Strip struct {
	ID, Name    string
	Slot, Units int
	Face, Side  string
}

// Want is what a device needs to fit somewhere.
type Want struct {
	Kind       string // "device" | "item"
	Units      int
	Face, Half string
	Depth      string
	Surface    bool // a shelf
}

// Contents are the accessories and mounted devices of a rack.
type Contents struct {
	Blocks   []Block
	Strips   []Strip
	Unplaced []Device // devices without a unit, in the order given
	Mounts   map[string]Mount
}

// ContentsOf reads a rack's contents from its accessories and devices.
func ContentsOf(spec Spec, devices []Device) Contents {
	c := Contents{Mounts: make(map[string]Mount, len(devices))}
	for _, item := range spec.Items {
		c.Blocks = append(c.Blocks, Block{ID: item.ID, Kind: "item", Name: item.Label, Slot: item.Slot, Units: item.Units, Face: item.Face, Half: item.Half, Depth: Half, Surface: item.Kind == "shelf"})
	}
	for _, d := range devices {
		m := MountOf(d.Type, d.Details, spec.Style)
		c.Mounts[d.ID] = m
		switch {
		case m.Slot == nil:
			c.Unplaced = append(c.Unplaced, d)
		case m.Side != "":
			c.Strips = append(c.Strips, Strip{ID: d.ID, Name: d.Name, Slot: *m.Slot, Units: m.Units, Face: m.Face, Side: m.Side})
		default:
			c.Blocks = append(c.Blocks, Block{ID: d.ID, Kind: "device", Name: d.Name, Slot: *m.Slot, Units: m.Units, Face: m.Face, Half: m.Half, Depth: m.Depth})
		}
	}
	return c
}

// WantOf is what a device's mount needs to fit.
func WantOf(m Mount) Want {
	return Want{Kind: "device", Units: m.Units, Face: m.Face, Half: m.Half, Depth: m.Depth}
}

// ItemWant is what an accessory of a kind needs to fit.
func ItemWant(kind string, units int, face, half string) Want {
	return Want{Kind: "item", Units: units, Face: face, Half: half, Depth: Half, Surface: kind == "shelf"}
}

func (b Block) want() Want {
	return Want{Kind: b.Kind, Units: b.Units, Face: b.Face, Half: b.Half, Depth: b.Depth, Surface: b.Surface}
}

func rowsOverlap(aSlot, aUnits, bSlot, bUnits int) bool {
	return aSlot < bSlot+bUnits && bSlot < aSlot+aUnits
}

func halvesOverlap(a, b string) bool { return a == "" || b == "" || a == b }

// mirror is the same half seen from the other face: the front's left is the rear's right.
func mirror(half string) string {
	switch half {
	case Left:
		return Right
	case Right:
		return Left
	}
	return half
}

// blockClashes reports whether want at slot takes space b takes. On the same
// face halves must overlap; across faces only a full-depth device reaches
// the other face, where its half is mirrored.
// standsOn reports whether a device stands on a shelf: on the same face,
// within the shelf's width, with its bottom at or above the shelf's ledge
// (it may reach above the shelf).
func standsOn(slot int, thing Want, shelfSlot int, shelf Want) bool {
	return thing.Kind == "device" && shelf.Surface && thing.Face == shelf.Face &&
		(shelf.Half == "" || thing.Half == shelf.Half) &&
		slot+thing.Units <= shelfSlot+shelf.Units
}

func blockClashes(slot int, w Want, b Block) bool {
	if !rowsOverlap(slot, w.Units, b.Slot, b.Units) {
		return false
	}
	if standsOn(slot, w, b.Slot, b.want()) || standsOn(b.Slot, b.want(), slot, w) {
		return false
	}
	if w.Face == b.Face {
		return halvesOverlap(w.Half, b.Half)
	}
	return (w.Depth == Full || b.Depth == Full) && halvesOverlap(w.Half, mirror(b.Half))
}

func stripClashes(slot, units int, face, side string, s Strip) bool {
	return face == s.Face && side == s.Side && rowsOverlap(slot, units, s.Slot, s.Units)
}

// Pair names two things that take the same space.
type Pair struct{ AID, AName, BID, BName string }

// Clashes lists every pair that takes the same space, each pair once, in order.
func Clashes(c Contents) []Pair {
	var pairs []Pair
	for i, a := range c.Blocks {
		for _, b := range c.Blocks[i+1:] {
			if blockClashes(a.Slot, a.want(), b) {
				pairs = append(pairs, Pair{a.ID, a.Name, b.ID, b.Name})
			}
		}
	}
	for i, a := range c.Strips {
		for _, b := range c.Strips[i+1:] {
			if stripClashes(a.Slot, a.Units, a.Face, a.Side, b) {
				pairs = append(pairs, Pair{a.ID, a.Name, b.ID, b.Name})
			}
		}
	}
	return pairs
}

// FitsAt reports whether want fits with its top in slot, ignoring ignoreID.
func FitsAt(spec Spec, blocks []Block, want Want, slot int, ignoreID string) bool {
	if slot < 0 || slot+want.Units > spec.Size {
		return false
	}
	for _, b := range blocks {
		if (ignoreID == "" || b.ID != ignoreID) && blockClashes(slot, want, b) {
			return false
		}
	}
	return true
}

// NearestFreeSlot is the slot nearest to preferred where want fits (upwards
// first on a tie). A device goes on a shelf only when it is put there
// (preferred lies within the shelf's units, on its face and within its
// width) or no empty units are left.
func NearestFreeSlot(spec Spec, blocks []Block, want Want, preferred int, ignoreID string) (int, bool) {
	search := func(among []Block) (int, bool) {
		for d := range spec.Size {
			if FitsAt(spec, among, want, preferred-d, ignoreID) {
				return preferred - d, true
			}
			if FitsAt(spec, among, want, preferred+d, ignoreID) {
				return preferred + d, true
			}
		}
		return 0, false
	}
	shelves, putOnShelf := false, false
	for _, b := range blocks {
		if !b.Surface || (ignoreID != "" && b.ID == ignoreID) {
			continue
		}
		shelves = true
		if b.Face == want.Face && (b.Half == "" || b.Half == want.Half) && preferred >= b.Slot && preferred+want.Units <= b.Slot+b.Units {
			putOnShelf = true
		}
	}
	if want.Kind != "device" || !shelves || putOnShelf {
		return search(blocks)
	}
	if slot, ok := search(solidShelves(blocks)); ok {
		return slot, true
	}
	return search(blocks)
}

// solidShelves is blocks with every shelf counted as solid.
func solidShelves(blocks []Block) []Block {
	solid := make([]Block, len(blocks))
	for i, b := range blocks {
		b.Surface = false
		solid[i] = b
	}
	return solid
}

// FirstFreeSlot is the first slot from the top (or from the bottom) where want
// fits, in empty units first and only then standing on a shelf.
func FirstFreeSlot(spec Spec, blocks []Block, want Want, fromBottom bool, ignoreID string) (int, bool) {
	last := spec.Size - want.Units
	scan := func(among []Block) (int, bool) {
		for step := range last + 1 {
			slot := step
			if fromBottom {
				slot = last - step
			}
			if FitsAt(spec, among, want, slot, ignoreID) {
				return slot, true
			}
		}
		return 0, false
	}
	// Empty units first: every shelf counts as solid, then devices may stand on shelves.
	shelves := false
	for _, b := range blocks {
		shelves = shelves || b.Surface
	}
	if !shelves {
		return scan(blocks)
	}
	if slot, ok := scan(solidShelves(blocks)); ok {
		return slot, true
	}
	return scan(blocks)
}

// NearestFreeStripSlot is the slot nearest to preferred where a strip fits in its channel.
func NearestFreeStripSlot(spec Spec, strips []Strip, units int, face, side string, preferred int, ignoreID string) (int, bool) {
	fits := func(slot int) bool {
		if slot < 0 || slot+units > spec.Size {
			return false
		}
		for _, s := range strips {
			if (ignoreID == "" || s.ID != ignoreID) && stripClashes(slot, units, face, side, s) {
				return false
			}
		}
		return true
	}
	for d := range spec.Size {
		if fits(preferred - d) {
			return preferred - d, true
		}
		if fits(preferred + d) {
			return preferred + d, true
		}
	}
	return 0, false
}

// PlaceUnplaced gives units to the devices without one: in order, each takes the
// first gap that fits, from the top, or from the bottom for a UPS or a PDU.
// A device that fits nowhere is left out.
func PlaceUnplaced(spec Spec, c Contents) map[string]int {
	blocks := append([]Block(nil), c.Blocks...)
	strips := append([]Strip(nil), c.Strips...)
	placed := map[string]int{}
	for _, d := range c.Unplaced {
		m := c.Mounts[d.ID]
		if m.Side != "" {
			slot, ok := NearestFreeStripSlot(spec, strips, m.Units, m.Face, m.Side, 0, "")
			if !ok {
				continue
			}
			strips = append(strips, Strip{ID: d.ID, Name: d.Name, Slot: slot, Units: m.Units, Face: m.Face, Side: m.Side})
			placed[d.ID] = slot
			continue
		}
		slot, ok := FirstFreeSlot(spec, blocks, WantOf(m), FillsFromBottom(d.Type), "")
		if !ok {
			continue
		}
		blocks = append(blocks, Block{ID: d.ID, Kind: "device", Name: d.Name, Slot: slot, Units: m.Units, Face: m.Face, Half: m.Half, Depth: m.Depth})
		placed[d.ID] = slot
	}
	return placed
}

// Thing is anything with a slot that moves when a rack is resized.
type Thing struct {
	ID, Name    string
	Slot, Units int
}

// SlotsAfterResize gives the slots everything takes when the rack becomes size
// units tall, so every unit number is kept. The error names the first thing
// that would no longer fit.
func SlotsAfterResize(spec Spec, size int, things []Thing) (map[string]int, error) {
	shift := size - spec.Size
	if spec.Numbering == "top" {
		shift = 0
	}
	slots := make(map[string]int, len(things))
	for _, t := range things {
		slot := t.Slot + shift
		if slot < 0 || slot+t.Units > size {
			return nil, fmt.Errorf("%s would no longer fit in %d units", t.Name, size)
		}
		slots[t.ID] = slot
	}
	return slots, nil
}

// UsedUnits counts the units taken on a face, including full-depth devices on the other face.
func UsedUnits(spec Spec, blocks []Block, face string) int {
	taken := make([]bool, spec.Size)
	for _, b := range blocks {
		if b.Face != face && b.Depth != Full {
			continue
		}
		for row := max(0, b.Slot); row < b.Slot+b.Units && row < spec.Size; row++ {
			taken[row] = true
		}
	}
	n := 0
	for _, t := range taken {
		if t {
			n++
		}
	}
	return n
}
