package services

import (
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
)

func TestMetaFor_SharedBuildHasItsPreview(t *testing.T) {
	svc, user := newKindTestUser(t)
	build, err := svc.Create(user.ID, SyncGraphInput{Name: "<b>Lab</b>", Nodes: []NodeDTO{
		{ID: uuid.NewString(), Type: "router", Name: "Router"},
	}})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	shared, err := svc.ShareBuild(build.ID, user.ID)
	if err != nil {
		t.Fatalf("share: %v", err)
	}
	token := *shared.ShareToken
	previews := NewSharePreviewService(svc.db, svc, "")

	meta := previews.MetaFor("/shared/"+token+"?x=1", "https://hlb.example")
	if !strings.Contains(meta, `<meta property="og:image" content="https://hlb.example/api/shared/`+token+`/preview.png" />`) {
		t.Fatalf("og:image of the shared build missing:\n%s", meta)
	}
	if strings.Contains(meta, "<b>") || !strings.Contains(meta, "&lt;b&gt;Lab&lt;/b&gt; · HLBuilder") {
		t.Fatalf("the build name must be escaped:\n%s", meta)
	}
	if !strings.Contains(meta, "1 devices · 0 connections · 0 services Planned with HLBuilder.") ||
		!strings.Contains(meta, `content="noindex, nofollow"`) {
		t.Fatalf("description or robots wrong:\n%s", meta)
	}

	if _, err := svc.UnshareBuild(build.ID, user.ID); err != nil {
		t.Fatalf("unshare: %v", err)
	}
	meta = previews.MetaFor("/shared/"+token, "https://hlb.example")
	if !strings.Contains(meta, "<title>"+siteTitle+"</title>") ||
		!strings.Contains(meta, `content="https://hlb.example/og-image.png"`) {
		t.Fatalf("an unshared token must give the site defaults:\n%s", meta)
	}
}

func TestSharedPNGUsesRevisionETag(t *testing.T) {
	svc, user := newKindTestUser(t)
	build, err := svc.Create(user.ID, SyncGraphInput{Name: "Lab"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	shared, _ := svc.ShareBuild(build.ID, user.ID)
	previews := NewSharePreviewService(svc.db, svc, "")
	png, etag, err := previews.SharedPNG(*shared.ShareToken)
	if err != nil || len(png) == 0 {
		t.Fatalf("png: %v", err)
	}
	if !strings.HasPrefix(etag, `"shared-`+build.ID.String()+"-") {
		t.Fatalf("etag %s", etag)
	}
	if _, _, err := previews.SharedPNG(uuid.NewString()); err == nil {
		t.Fatal("an unknown token must not render")
	}
}

// A rack is drawn as its elevations, behind what it holds even when it comes
// last; a mounted device is a panel at its units, an accessory a neutral box
// and a vertical PDU a strip in its channel.
func TestPictureOf_Racks(t *testing.T) {
	rackID := uuid.NewString()
	p := pictureOf("Lab", SyncGraphInput{Nodes: []NodeDTO{
		{ID: uuid.NewString(), Type: "server", X: 999, Y: 999, ParentID: &rackID, Details: map[string]any{"rack_position": 2.0, "rack_face": "rear"}},
		{ID: uuid.NewString(), Type: "pdu", ParentID: &rackID, Details: map[string]any{"rack_position": 0.0, "rack_mount": "side", "rack_side": "left", "rack_units": 12.0}},
		{ID: uuid.NewString(), Type: "switch", ParentID: &rackID, Details: map[string]any{}},
		{ID: rackID, Type: "rack", X: 100, Y: 200, Details: map[string]any{"rack_size": 12.0,
			"rack_items": []any{map[string]any{"id": "pp", "kind": "patch_panel", "position": 0.0}}}},
		{ID: uuid.NewString(), Type: "router", X: 900, Y: 200},
	}})
	// rack, front face, rear face, patch panel, server, pdu, router; the unplaced switch has no box.
	if len(p.Boxes) != 7 {
		t.Fatalf("boxes: %+v", p.Boxes)
	}
	spec := rack.SpecOf(map[string]any{"rack_size": 12.0})
	faces := []string{rack.Front, rack.Rear}
	w, h := rack.Box(spec, faces)
	if b := p.Boxes[0]; b.X != 100 || b.Y != 200 || b.W != w || b.H != h || b.Color != previewColor("rack") {
		t.Fatalf("a 12U rack with a rear face is %v×%v at its place, got %+v", w, h, b)
	}
	item := rack.UnitsRect(spec, faces, 0, 1, rack.Front, "")
	if b := p.Boxes[3]; b.X != 100+item.X || b.W != item.Width || b.Color != hexColor(previewRackItemColor) {
		t.Fatalf("patch panel: %+v", b)
	}
	panel := rack.UnitsRect(spec, faces, 2, 2, rack.Rear, "")
	if b := p.Boxes[4]; b.X != 100+panel.X || b.Y != 200+panel.Y || b.W != panel.Width || b.H != panel.Height || b.Color != previewColor("server") {
		t.Fatalf("server panel: %+v, want %+v", b, panel)
	}
	strip := rack.StripRect(spec, faces, 0, 12, rack.Front, rack.Left)
	if b := p.Boxes[5]; b.X != 100+strip.X || b.W != rack.StripWidth || b.H != strip.Height {
		t.Fatalf("pdu strip: %+v", b)
	}
	if b := p.Boxes[6]; b.X != 900 || b.W != 200 || b.H != 80 {
		t.Fatalf("a free device keeps its card: %+v", b)
	}
}
