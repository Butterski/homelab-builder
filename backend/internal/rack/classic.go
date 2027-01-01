package rack

import "math"

// Classic racks are racks made before the elevation: details.rack_style
// "classic", set once by the backend at startup. A classic rack keeps its old
// look: a 280 px card, 90 px per unit, numbered 1..N from the top, its
// devices as full cards in one column. Nothing makes a new classic rack.

// Classic drawing, in canvas pixels.
const (
	ClassicUnitPx    = 90
	ClassicWidthPx   = 280
	ClassicHeaderPx  = 40
	ClassicFooterPx  = 8
	ClassicRailPx    = 28
	ClassicDeviceGap = 6
)

// ClassicDeviceU is the units a device took in a classic rack when it did not say, parts included.
var ClassicDeviceU = map[string]int{
	"server": 2, "server_v2": 2, "firewall": 1, "vps": 1, "switch": 1, "router": 2,
	"nas": 2, "pc": 4, "minipc": 1, "sbc": 1, "access_point": 1, "ups": 4, "pdu": 1,
	"hba": 1, "gpu": 2, "cpu": 1, "disk": 1, "pcie": 1, "modem": 1,
}

// IsClassic reports whether a rack's details mark it as a classic rack.
func IsClassic(details map[string]any) bool { return details["rack_style"] == StyleClassic }

// IsClassicMountable reports what a classic rack took: anything but a rack and a floor type.
func IsClassicMountable(nodeType string) bool {
	return nodeType != "rack" && !floorTypes[nodeType]
}

// ClassicBox is the size of a classic rack card.
func ClassicBox(size int) (width, height float64) {
	return ClassicWidthPx, float64(ClassicHeaderPx + size*ClassicUnitPx + ClassicFooterPx)
}

// ClassicMountRect is where a card in a classic rack sits, relative to the rack.
func ClassicMountRect(slot, units int) Rect {
	return Rect{
		X:      ClassicRailPx,
		Y:      float64(ClassicHeaderPx + slot*ClassicUnitPx),
		Width:  ClassicWidthPx - ClassicRailPx,
		Height: float64(max(1, units)*ClassicUnitPx - ClassicDeviceGap),
	}
}

// ClassicSlotAt is the row under a point y px below the top of a classic rack card.
func ClassicSlotAt(y float64) int {
	return max(0, int(math.Floor((y-ClassicHeaderPx)/ClassicUnitPx+0.5))) // as Math.round
}

// ClassicSlotOf is the row a card in a classic rack takes: its rack_position,
// else where its stored y (relative to the rack) puts it.
func ClassicSlotOf(details map[string]any, y float64) int {
	if row, ok := WholeNumber(details["rack_position"]); ok && row >= 0 {
		return row
	}
	return ClassicSlotAt(y)
}
