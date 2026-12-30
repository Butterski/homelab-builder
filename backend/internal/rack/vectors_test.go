package rack

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The vectors are written by frontend/src/features/builder/lib/rack/vectors.test.ts.

type vectors struct {
	Racks []struct {
		Details        map[string]any `json:"details"`
		Spec           any            `json:"spec"`
		Faces          any            `json:"faces"`
		FacesRearInUse any            `json:"faces_rear_in_use"`
		Box            any            `json:"box"`
		BoxWithRear    any            `json:"box_with_rear"`
	} `json:"racks"`
	Mounts []struct {
		Type         string         `json:"type"`
		Details      map[string]any `json:"details"`
		Mount        any            `json:"mount"`
		Rect19Front  any            `json:"rect_19_front"`
		Rect19Both   any            `json:"rect_19_both"`
		Rect10Both   any            `json:"rect_10_both"`
		ClassicMount any            `json:"classic_mount"`
		ClassicRect  any            `json:"classic_rect"`
	} `json:"mounts"`
	Labels []struct {
		Size      int    `json:"size"`
		Numbering string `json:"numbering"`
		Slot      int    `json:"slot"`
		Units     int    `json:"units"`
		Label     string `json:"label"`
		Span      struct {
			Low  int `json:"low"`
			High int `json:"high"`
		} `json:"span"`
		SlotForLow int `json:"slot_for_low"`
	} `json:"labels"`
	Placements []struct {
		Name      string         `json:"name"`
		Rack      map[string]any `json:"rack"`
		Devices   []vectorDevice `json:"devices"`
		Clashes   [][2]string    `json:"clashes"`
		Placed    map[string]int `json:"placed"`
		UsedFront int            `json:"used_front"`
		UsedRear  int            `json:"used_rear"`
	} `json:"placements"`
	Free []struct {
		Rack string `json:"rack"`
		Want struct {
			Type    string         `json:"type"`
			Details map[string]any `json:"details"`
		} `json:"want"`
		Preferred   int    `json:"preferred"`
		Ignore      string `json:"ignore"`
		Nearest     *int   `json:"nearest"`
		FirstTop    *int   `json:"first_top"`
		FirstBottom *int   `json:"first_bottom"`
	} `json:"free"`
	Rackable []struct {
		Type     string `json:"type"`
		Rackable bool   `json:"rackable"`
		Classic  bool   `json:"classic"`
	} `json:"rackable"`
	Widths []struct {
		Details map[string]any `json:"details"`
		Width   *int           `json:"width"`
	} `json:"widths"`
	ItemFree []struct {
		Rack string `json:"rack"`
		Item struct {
			Kind  string `json:"kind"`
			Units int    `json:"units"`
			Face  string `json:"face"`
			Half  string `json:"half"`
		} `json:"item"`
		Preferred int    `json:"preferred"`
		Ignore    string `json:"ignore"`
		Nearest   *int   `json:"nearest"`
	} `json:"item_free"`
	ClassicSlots []struct {
		Details map[string]any `json:"details"`
		Y       float64        `json:"y"`
		Slot    int            `json:"slot"`
	} `json:"classic_slots"`
	Resizes []struct {
		Size      int     `json:"size"`
		Numbering string  `json:"numbering"`
		To        int     `json:"to"`
		Things    []Thing `json:"things"`
		Result    struct {
			Error string         `json:"error"`
			Slots map[string]int `json:"slots"`
		} `json:"result"`
	} `json:"resizes"`
}

type vectorDevice struct {
	ID      string         `json:"id"`
	Name    string         `json:"name"`
	Type    string         `json:"type"`
	Details map[string]any `json:"details"`
}

func (d vectorDevice) device() Device {
	return Device{ID: d.ID, Name: d.Name, Type: d.Type, Details: d.Details}
}

func orNull(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func specJSON(s Spec) any {
	items := []any{}
	for _, it := range s.Items {
		items = append(items, map[string]any{"id": it.ID, "kind": it.Kind, "label": it.Label, "slot": it.Slot, "units": it.Units, "face": it.Face, "half": orNull(it.Half), "ports": it.Ports})
	}
	return map[string]any{"size": s.Size, "width": s.Width, "numbering": s.Numbering, "showRear": s.ShowRear, "items": items, "style": s.Style}
}

func mountJSON(m Mount) any {
	var slot any
	if m.Slot != nil {
		slot = *m.Slot
	}
	return map[string]any{"slot": slot, "units": m.Units, "face": m.Face, "half": orNull(m.Half), "depth": m.Depth, "side": orNull(m.Side)}
}

func rectJSON(r Rect, ok bool) any {
	if !ok {
		return nil
	}
	return map[string]any{"x": r.X, "y": r.Y, "width": r.Width, "height": r.Height}
}

func boxJSON(w, h float64) any { return map[string]any{"width": w, "height": h} }

// norm round-trips a value through JSON so numbers compare as float64.
func norm(t *testing.T, v any) any {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func same(t *testing.T, what string, got, want any) {
	t.Helper()
	if g, w := norm(t, got), norm(t, want); !reflect.DeepEqual(g, w) {
		t.Errorf("%s: got %v, want %v", what, g, w)
	}
}

func TestVectors(t *testing.T) {
	raw, err := os.ReadFile("testdata/vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Racks) == 0 || len(v.Mounts) == 0 || len(v.Placements) == 0 || len(v.Free) == 0 || len(v.Resizes) == 0 {
		t.Fatal("the vectors file is missing a section")
	}

	for _, r := range v.Racks {
		spec := SpecOf(r.Details)
		same(t, "rack spec", specJSON(spec), r.Spec)
		same(t, "rack faces", Faces(spec, false), r.Faces)
		same(t, "rack faces with rear", Faces(spec, true), r.FacesRearInUse)
		same(t, "rack box", boxJSON(Box(spec, Faces(spec, false))), r.Box)
		same(t, "rack box with rear", boxJSON(Box(spec, []string{Front, Rear})), r.BoxWithRear)
	}

	rack19 := SpecOf(map[string]any{"rack_size": 24.0})
	rack10 := SpecOf(map[string]any{"rack_size": 24.0, "rack_width": 10.0})
	both := []string{Front, Rear}
	for _, m := range v.Mounts {
		mount := MountOf(m.Type, m.Details, StyleElevation)
		same(t, "mount "+m.Type, mountJSON(mount), m.Mount)
		classic := MountOf(m.Type, m.Details, StyleClassic)
		same(t, "classic mount "+m.Type, mountJSON(classic), m.ClassicMount)
		classicSpec := SpecOf(map[string]any{"rack_size": 24.0, "rack_style": "classic"})
		same(t, "classic rect "+m.Type, rectJSON(MountRect(classicSpec, []string{Front}, classic)), m.ClassicRect)
		same(t, "rect 19 front", rectJSON(MountRect(rack19, []string{Front}, mount)), m.Rect19Front)
		same(t, "rect 19 both", rectJSON(MountRect(rack19, both, mount)), m.Rect19Both)
		same(t, "rect 10 both", rectJSON(MountRect(rack10, both, mount)), m.Rect10Both)
	}

	for _, l := range v.Labels {
		spec := Spec{Size: l.Size, Numbering: l.Numbering}
		low, high := UnitSpan(spec, l.Slot, l.Units)
		if got := UnitLabel(spec, l.Slot, l.Units); got != l.Label || low != l.Span.Low || high != l.Span.High {
			t.Errorf("label %+v: got %s %d-%d", l, got, low, high)
		}
		if got := SlotForLowestUnit(spec, low, l.Units); got != l.SlotForLow {
			t.Errorf("slot for low %+v: got %d", l, got)
		}
	}

	contentsByName := map[string]struct {
		spec Spec
		c    Contents
	}{}
	for _, p := range v.Placements {
		spec := SpecOf(p.Rack)
		devices := make([]Device, len(p.Devices))
		for i, d := range p.Devices {
			devices[i] = d.device()
		}
		c := ContentsOf(spec, devices)
		contentsByName[p.Name] = struct {
			spec Spec
			c    Contents
		}{spec, c}
		clashes := [][2]string{}
		for _, pair := range Clashes(c) {
			clashes = append(clashes, [2]string{pair.AID, pair.BID})
		}
		same(t, p.Name+" clashes", clashes, p.Clashes)
		same(t, p.Name+" placed", PlaceUnplaced(spec, c), p.Placed)
		if f, r := UsedUnits(spec, c.Blocks, Front), UsedUnits(spec, c.Blocks, Rear); f != p.UsedFront || r != p.UsedRear {
			t.Errorf("%s used: got %d/%d", p.Name, f, r)
		}
	}

	slotOrNil := func(slot int, ok bool) any {
		if !ok {
			return nil
		}
		return slot
	}
	for _, f := range v.Free {
		rc := contentsByName[f.Rack]
		want := WantOf(MountOf(f.Want.Type, f.Want.Details, rc.spec.Style))
		same(t, "nearest", slotOrNil(NearestFreeSlot(rc.spec, rc.c.Blocks, want, f.Preferred, f.Ignore)), f.Nearest)
		same(t, "first top", slotOrNil(FirstFreeSlot(rc.spec, rc.c.Blocks, want, false, f.Ignore)), f.FirstTop)
		same(t, "first bottom", slotOrNil(FirstFreeSlot(rc.spec, rc.c.Blocks, want, true, f.Ignore)), f.FirstBottom)
	}

	if len(v.Rackable) == 0 {
		t.Fatal("the vectors file has no rackable section")
	}
	for _, r := range v.Rackable {
		if got := IsRackable(r.Type); got != r.Rackable {
			t.Errorf("IsRackable(%q) = %v, want %v", r.Type, got, r.Rackable)
		}
		if got := IsClassicMountable(r.Type); got != r.Classic {
			t.Errorf("IsClassicMountable(%q) = %v, want %v", r.Type, got, r.Classic)
		}
	}
	if len(v.Widths) == 0 {
		t.Fatal("the vectors file has no widths section")
	}
	for _, w := range v.Widths {
		want := 0
		if w.Width != nil {
			want = *w.Width
		}
		if got := DeviceWidthOf(w.Details); got != want {
			t.Errorf("DeviceWidthOf(%v) = %d, want %d", w.Details, got, want)
		}
	}
	if len(v.ItemFree) == 0 {
		t.Fatal("the vectors file has no item_free section")
	}
	for _, f := range v.ItemFree {
		rc := contentsByName[f.Rack]
		want := ItemWant(f.Item.Kind, f.Item.Units, f.Item.Face, f.Item.Half)
		same(t, "item free "+f.Item.Kind, slotOrNil(NearestFreeSlot(rc.spec, rc.c.Blocks, want, f.Preferred, f.Ignore)), f.Nearest)
	}
	if len(v.ClassicSlots) == 0 {
		t.Fatal("the vectors file has no classic_slots section")
	}
	for _, c := range v.ClassicSlots {
		if got := ClassicSlotOf(c.Details, c.Y); got != c.Slot {
			t.Errorf("ClassicSlotOf(%v, %v) = %d, want %d", c.Details, c.Y, got, c.Slot)
		}
	}

	for _, r := range v.Resizes {
		slots, err := SlotsAfterResize(Spec{Size: r.Size, Numbering: r.Numbering}, r.To, r.Things)
		if r.Result.Error != "" {
			if err == nil || err.Error() != r.Result.Error {
				t.Errorf("resize %d→%d: got %v, want %q", r.Size, r.To, err, r.Result.Error)
			}
			continue
		}
		if err != nil {
			t.Errorf("resize %d→%d: %v", r.Size, r.To, err)
			continue
		}
		same(t, "resize", slots, r.Result.Slots)
	}
}
