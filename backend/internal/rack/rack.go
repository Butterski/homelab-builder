// Package rack holds the rules of a server rack: what its details say, where a
// mounted device is drawn, which units are taken and where something still
// fits. It mirrors frontend/src/features/builder/lib/rack (geometry.ts and
// occupancy.ts); both sides test against testdata/vectors.json.
//
// Stored keys
//
//	rack:    rack_size (1..60, default 24), rack_width (19 | 10, default 19),
//	         rack_numbering ('top' puts U1 at the top; default U1 at the bottom),
//	         rack_show_rear, rack_items (accessories).
//	device:  rack_position (top unit row, 0-based from the TOP), rack_units,
//	         rack_face (front | rear), rack_half (left | right), rack_depth
//	         (full | half), rack_mount ('side', PDUs only) with rack_side.
package rack

import (
	"fmt"
	"math"
	"regexp"
	"strings"
)

// Faces, halves, sides and depths as stored.
const (
	Front = "front"
	Rear  = "rear"
	Left  = "left"
	Right = "right"
	Full  = "full"
	Half  = "half"
)

// Limits and defaults.
const (
	DefaultSize   = 24
	MaxSize       = 60
	MaxItems      = 100
	MaxItemLabel  = 40
	MaxPatchPorts = 96
	MaxItemID     = 64
)

// Drawing, in canvas pixels.
const (
	UnitPx      = 36
	HeaderPx    = 58
	TrayPx      = 22
	FooterPx    = 22
	DuctPx      = 30
	RailPx      = 26
	FaceGapPx   = 40
	PanelInset  = 2
	PanelEarPx  = 12
	StripWidth  = 12
	BodyTop     = HeaderPx + TrayPx
	equipment19 = 360
	equipment10 = 190
)

// Styles of a rack: an elevation, or a classic rack (one made before the
// elevation, drawn as a column of cards; see classic.go).
const (
	StyleElevation = "elevation"
	StyleClassic   = "classic"
)

// DefaultDeviceU is the units a device of a type takes when it does not say.
var DefaultDeviceU = map[string]int{
	"server": 2, "server_v2": 2, "nas": 2, "pc": 4, "ups": 2,
	"router": 1, "firewall": 1, "switch": 1, "minipc": 1, "sbc": 1, "access_point": 1,
	"modem": 1, "pdu": 1,
}

var fullDepthTypes = map[string]bool{"server": true, "server_v2": true, "nas": true, "ups": true, "pc": true}

var bottomFirstTypes = map[string]bool{"ups": true, "pdu": true}

// floorTypes stand on the floor or the desk; they are never mounted.
var floorTypes = map[string]bool{"console": true, "lan_table": true, "power_outlet": true, "device": true, "internet": true}

// ItemKind is what an accessory is called and takes when nothing else is said.
type ItemKind struct {
	Label string
	Units int
	Ports int
}

// ItemKinds lists the accessories.
var ItemKinds = map[string]ItemKind{
	"patch_panel":   {"Patch panel", 1, 24},
	"blank":         {"Blanking panel", 1, 0},
	"shelf":         {"Shelf", 1, 0},
	"cable_manager": {"Cable manager", 1, 0},
	"brush":         {"Brush panel", 1, 0},
}

// partTypes go inside a machine; they are never mounted on their own.
var partTypes = map[string]bool{"cpu": true, "gpu": true, "disk": true, "hba": true, "pcie": true, "ram": true}

// IsRackable reports whether a device of this type can be mounted in a rack.
func IsRackable(nodeType string) bool {
	return nodeType != "rack" && nodeType != "vps" && !floorTypes[nodeType] && !partTypes[nodeType]
}

// CanMountAtSide reports whether a device of this type can be a vertical strip.
func CanMountAtSide(nodeType string) bool { return nodeType == "pdu" }

// FillsFromBottom reports whether a device without a unit goes in from the bottom.
func FillsFromBottom(nodeType string) bool { return bottomFirstTypes[nodeType] }

// Item is an accessory: it takes units but is not a network device.
type Item struct {
	ID, Kind, Label string
	Slot, Units     int
	Face            string
	Half            string // "" for the full width
	Ports           int
}

// Spec is a rack's own settings.
type Spec struct {
	Size      int
	Width     int // 19 | 10
	Numbering string
	ShowRear  bool
	Items     []Item
	Style     string // StyleElevation | StyleClassic
}

// Mount is where and how a device sits in its rack.
type Mount struct {
	Slot  *int // nil: no unit yet
	Units int
	Face  string
	Half  string // "" for the full width
	Depth string
	Side  string // "" unless a vertical strip
}

// Rect is a box relative to the rack card.
type Rect struct{ X, Y, Width, Height float64 }

// WholeNumber reads a whole number stored in details.
func WholeNumber(value any) (int, bool) {
	switch v := value.(type) {
	case float64:
		if v == math.Trunc(v) && !math.IsInf(v, 0) && math.Abs(v) < 1e9 {
			return int(v), true
		}
	case int:
		return v, true
	case int64:
		return int(v), true
	}
	return 0, false
}

// SizeOf is the rack's size, or the default when it is not valid.
func SizeOf(details map[string]any) int {
	if size, ok := WholeNumber(details["rack_size"]); ok && size >= 1 && size <= MaxSize {
		return size
	}
	return DefaultSize
}

// SpecOf reads a rack's settings from its details.
func SpecOf(details map[string]any) Spec {
	size := SizeOf(details)
	if IsClassic(details) {
		// What a classic rack drew: one 19-inch column, U1 at the top, nothing else.
		return Spec{Size: size, Width: 19, Numbering: "top", Items: []Item{}, Style: StyleClassic}
	}
	spec := Spec{Size: size, Width: 19, Numbering: "bottom", ShowRear: details["rack_show_rear"] == true, Style: StyleElevation}
	if w, ok := WholeNumber(details["rack_width"]); ok && w == 10 {
		spec.Width = 10
	}
	if details["rack_numbering"] == "top" {
		spec.Numbering = "top"
	}
	spec.Items = ItemsOf(details["rack_items"], size)
	return spec
}

func clamp(v, lo, hi int) int { return max(lo, min(hi, v)) }

// ItemsOf reads the accessories. An entry without an id and a known kind is
// left out; numbers outside the rack are clamped into it.
func ItemsOf(value any, size int) []Item {
	list, _ := value.([]any)
	items := make([]Item, 0, len(list))
	for _, entry := range list {
		raw, _ := entry.(map[string]any)
		id, _ := raw["id"].(string)
		kindName, _ := raw["kind"].(string)
		kind, known := ItemKinds[kindName]
		if id == "" || !known {
			continue
		}
		units := kind.Units
		if u, ok := WholeNumber(raw["units"]); ok {
			units = u
		}
		units = min(size, max(1, units))
		slot := 0
		if p, ok := WholeNumber(raw["position"]); ok {
			slot = p
		}
		slot = min(size-units, max(0, slot))
		label := kind.Label
		if l, ok := raw["label"].(string); ok && strings.TrimSpace(l) != "" {
			label = strings.TrimSpace(l)
		}
		ports := 0
		if kindName == "patch_panel" {
			ports = kind.Ports
			if p, ok := WholeNumber(raw["ports"]); ok {
				ports = p
			}
			ports = clamp(ports, 1, MaxPatchPorts)
		}
		face := Front
		if raw["face"] == Rear {
			face = Rear
		}
		half := ""
		if h, _ := raw["half"].(string); h == Left || h == Right {
			half = h
		}
		items = append(items, Item{ID: id, Kind: kindName, Label: label, Slot: slot, Units: units, Face: face, Half: half, Ports: ports})
	}
	return items
}

// DeviceUnits is the units a device takes: its own rack_units, else the
// default of its type in a rack of that style, else 1.
func DeviceUnits(nodeType string, details map[string]any, style string) int {
	if own, ok := WholeNumber(details["rack_units"]); ok && own >= 1 {
		return own
	}
	defaults := DefaultDeviceU
	if style == StyleClassic {
		defaults = ClassicDeviceU
	}
	if u, ok := defaults[nodeType]; ok {
		return u
	}
	return 1
}

var (
	tenInchForm  = regexp.MustCompile(`(?i)\b10\s*(?:"|''|-?\s*inch|in\b)`)
	rackUnitForm = regexp.MustCompile(`(?i)\d+\s*u\s*rack`)
)

// DeviceWidthOf is the rack width a device is made for, from its form factor:
// 19 for "1U rack" or "2U rack", 10 when it names 10 inches, 0 when nothing
// says. A 19-inch device does not go into a 10-inch rack.
func DeviceWidthOf(details map[string]any) int {
	form, _ := details["form_factor"].(string)
	switch {
	case form == "":
		return 0
	case tenInchForm.MatchString(form):
		return 10
	case rackUnitForm.MatchString(form):
		return 19
	}
	return 0
}

// MountOf reads where a device sits from its details; in a classic rack it is
// always at the front, full width.
func MountOf(nodeType string, details map[string]any, style string) Mount {
	if style == StyleClassic {
		m := Mount{Units: DeviceUnits(nodeType, details, StyleClassic), Face: Front, Depth: Half}
		if slot, ok := WholeNumber(details["rack_position"]); ok && slot >= 0 {
			m.Slot = &slot
		}
		return m
	}
	m := Mount{Units: DeviceUnits(nodeType, details, StyleElevation), Face: Front, Depth: Half}
	if CanMountAtSide(nodeType) && details["rack_mount"] == "side" {
		m.Side = Right
		if details["rack_side"] == Left {
			m.Side = Left
		}
	}
	if slot, ok := WholeNumber(details["rack_position"]); ok && slot >= 0 {
		m.Slot = &slot
	}
	if details["rack_face"] == Rear {
		m.Face = Rear
	}
	if h, _ := details["rack_half"].(string); m.Side == "" && (h == Left || h == Right) {
		m.Half = h
	}
	switch d, _ := details["rack_depth"].(string); {
	case d == Full || d == Half:
		m.Depth = d
	case fullDepthTypes[nodeType]:
		m.Depth = Full
	}
	return m
}

// UnitNumber is the number printed on the rail at a unit row (0-based from the top).
func UnitNumber(spec Spec, slot int) int {
	if spec.Numbering == "top" {
		return slot + 1
	}
	return spec.Size - slot
}

// UnitSpan is the lowest and highest unit numbers of `units` rows from `slot` down.
func UnitSpan(spec Spec, slot, units int) (low, high int) {
	a := UnitNumber(spec, slot)
	b := UnitNumber(spec, slot+max(1, units)-1)
	return min(a, b), max(a, b)
}

// UnitLabel is "U12", or "U12–U13" for more than one unit.
func UnitLabel(spec Spec, slot, units int) string {
	low, high := UnitSpan(spec, slot, units)
	if low == high {
		return fmt.Sprintf("U%d", low)
	}
	return fmt.Sprintf("U%d–U%d", low, high)
}

// SlotForLowestUnit is the top row of a device whose lowest unit number is low.
func SlotForLowestUnit(spec Spec, low, units int) int {
	if spec.Numbering == "top" {
		return low - 1
	}
	return spec.Size - low - max(1, units) + 1
}

// EquipmentWidth is the width between the rails.
func EquipmentWidth(width int) float64 {
	if width == 10 {
		return equipment10
	}
	return equipment19
}

// ElevationWidth is the width of one face: channel, rail, equipment, rail, channel.
func ElevationWidth(width int) float64 {
	return 2*DuctPx + 2*RailPx + EquipmentWidth(width)
}

// Faces are the faces drawn: the front, and the rear when asked for or in use.
func Faces(spec Spec, rearInUse bool) []string {
	if spec.ShowRear || rearInUse {
		return []string{Front, Rear}
	}
	for _, item := range spec.Items {
		if item.Face == Rear {
			return []string{Front, Rear}
		}
	}
	return []string{Front}
}

// Device is a node mounted in a rack.
type Device struct {
	ID, Name, Type string
	Details        map[string]any
}

// FacesOf are the faces a rack is drawn with, given its devices.
func FacesOf(spec Spec, devices []Device) []string {
	rear := false
	for _, d := range devices {
		if MountOf(d.Type, d.Details, spec.Style).Face == Rear {
			rear = true
			break
		}
	}
	return Faces(spec, rear)
}

func hasRear(faces []string) bool {
	for _, f := range faces {
		if f == Rear {
			return true
		}
	}
	return false
}

// FaceLeft is the left edge of a face's elevation inside the rack card.
func FaceLeft(spec Spec, faces []string, face string) float64 {
	if face == Rear && hasRear(faces) {
		return ElevationWidth(spec.Width) + FaceGapPx
	}
	return 0
}

// EquipmentLeft is the left edge of a face's equipment area.
func EquipmentLeft(spec Spec, faces []string, face string) float64 {
	return FaceLeft(spec, faces, face) + DuctPx + RailPx
}

// UnitTop is the top of a unit row.
func UnitTop(slot int) float64 { return float64(BodyTop + slot*UnitPx) }

// Box is the size of the rack card.
func Box(spec Spec, faces []string) (width, height float64) {
	if spec.Style == StyleClassic {
		return ClassicBox(spec.Size)
	}
	one := ElevationWidth(spec.Width)
	width = one
	if len(faces) > 1 {
		width = 2*one + FaceGapPx
	}
	return width, float64(BodyTop + spec.Size*UnitPx + FooterPx)
}

// UnitsRect is where a panel or accessory is drawn.
func UnitsRect(spec Spec, faces []string, slot, units int, face, half string) Rect {
	full := EquipmentWidth(spec.Width)
	width := full
	if half != "" {
		width = full / 2
	}
	x := EquipmentLeft(spec, faces, face)
	if half == Right {
		x += full / 2
	}
	return Rect{X: x + PanelInset, Y: UnitTop(slot) + PanelInset, Width: width - 2*PanelInset, Height: float64(units*UnitPx - 2*PanelInset)}
}

// StripRect is where a vertical strip stands.
func StripRect(spec Spec, faces []string, slot, units int, face, side string) Rect {
	left := FaceLeft(spec, faces, face)
	x := left + 1
	if side != Left {
		x = left + ElevationWidth(spec.Width) - 1 - StripWidth
	}
	return Rect{X: x, Y: UnitTop(slot) + PanelInset, Width: StripWidth, Height: float64(units*UnitPx - 2*PanelInset)}
}

// MountRect is where a mounted device is drawn; false while it has no unit.
func MountRect(spec Spec, faces []string, m Mount) (Rect, bool) {
	if m.Slot == nil {
		return Rect{}, false
	}
	if spec.Style == StyleClassic {
		return ClassicMountRect(*m.Slot, m.Units), true
	}
	if m.Side != "" {
		return StripRect(spec, faces, *m.Slot, m.Units, m.Face, m.Side), true
	}
	return UnitsRect(spec, faces, *m.Slot, m.Units, m.Face, m.Half), true
}
