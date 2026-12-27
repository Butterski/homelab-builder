package services

import (
	"strings"
	"testing"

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

// A rack is as large as its card on the canvas and is drawn behind the devices
// it holds, even when it comes last.
func TestPictureOf_RackSizeAndOrder(t *testing.T) {
	rack := uuid.NewString()
	p := pictureOf("Lab", SyncGraphInput{Nodes: []NodeDTO{
		{ID: uuid.NewString(), Type: "server", X: 28, Y: 40, ParentID: &rack},
		{ID: rack, Type: "rack", X: 100, Y: 200, Details: map[string]any{"rack_size": 12.0}},
		{ID: uuid.NewString(), Type: "rack", X: 600, Y: 200, Details: map[string]any{}},
	}})
	if len(p.Boxes) != 3 {
		t.Fatalf("boxes: %+v", p.Boxes)
	}
	first, second, server := p.Boxes[0], p.Boxes[1], p.Boxes[2]
	if first.W != 280 || first.H != 40+12*90+8 || first.X != 100 {
		t.Fatalf("a 12U rack is 280×1128 at its place, got %+v", first)
	}
	if second.H != 40+24*90+8 {
		t.Fatalf("a rack of unknown size has 24U, got %+v", second)
	}
	if server.X != 128 || server.Y != 240 || server.W != 200 {
		t.Fatalf("the server is drawn after the racks, got %+v", server)
	}
}
