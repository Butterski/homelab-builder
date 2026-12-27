package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type galleryFixture struct {
	db      *gorm.DB
	builds  *BuildService
	gallery *GalleryService
	owner   models.User
	build   *models.Build
	server  string
	guest   string
	disk    string
}

func newGalleryFixture(t *testing.T) galleryFixture {
	t.Helper()
	builds, owner := newKindTestUser(t)
	db := builds.db
	router, server, guest, disk := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	build, err := builds.Create(owner.ID, SyncGraphInput{
		Name:     "My lab",
		Settings: map[string]any{"local_domain": "home.arpa", "setupDone": true, "boughtItems": []any{"x"}},
		Nodes: []NodeDTO{
			{ID: router, Type: "router", Name: "Router", IP: "192.168.1.1", MacAddress: "aa:bb:cc:dd:ee:01", Details: map[string]any{
				"public_ip": "203.0.113.77", "subnet_mask": "255.255.255.0",
				"port_config": map[string]any{"eth0": map[string]any{"comment": "to the attic"}},
				"address_plan": map[string]any{"lan": map[string]any{
					"reservations": []any{map[string]any{"ip": "192.168.1.240", "label": "Grandma's printer"}},
				}},
			}},
			{ID: server, Type: "server", Name: "Server", X: 300, MacAddress: "aa:bb:cc:dd:ee:02",
				Details: map[string]any{
					"inventory_item_id": uuid.NewString(), "inventory_label": "My R730", "inventory_quantity": 1,
					"proxmox_node": "pve", "notes": "under the stairs", "bmc": true,
					"host_ifaces": map[string]any{"bmc": map[string]any{"mac": "aa:bb:cc:dd:ee:03", "mode": "dhcp", "comment": "behind the boiler"}},
					"virtual_network": map[string]any{
						"switches":  []any{map[string]any{"id": "bridge-0", "name": "vmbr0", "x": 1.0, "y": 1.0}},
						"positions": map[string]any{guest: map[string]any{"x": 10.0, "y": 20.0}},
						"edges": []any{
							map[string]any{"id": "uplink-bridge", "source": "uplink", "target": "bridge-0"},
							map[string]any{"id": "bridge-guest", "source": "bridge-0", "target": guest},
						},
					},
					"storage_pools": []any{map[string]any{"id": uuid.NewString(), "name": "tank", "layout": "single", "disks": []any{disk}}},
				},
				InternalComponents: []ComponentDTO{{ID: disk, Type: "disk", Name: "4 TB disk",
					Details: map[string]any{"storage": 4000, "inventory_item_id": uuid.NewString()}}},
				VMs: []VMDTO{{ID: guest, Name: "DNS", Type: "lxc", Status: "running", MacAddress: "aa:bb:cc:dd:ee:04",
					Details: map[string]any{"proxmox_vmid": 105, "notes": "secret"}}},
			},
		},
		Edges: []EdgeDTO{{Source: router, SourceHandle: "eth0", Target: server, TargetHandle: "target-0", Type: "ethernet"}},
	})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	return galleryFixture{db: db, builds: builds, gallery: NewGalleryService(db, builds, NewIPService(db)),
		owner: owner, build: build, server: server, guest: guest, disk: disk}
}

func (f galleryFixture) admin(t *testing.T) models.User {
	t.Helper()
	admin := models.User{Email: uuid.NewString() + "@admin.test", GoogleID: uuid.NewString(), IsAdmin: true}
	if err := f.db.Create(&admin).Error; err != nil {
		t.Fatalf("admin: %v", err)
	}
	return admin
}

func TestGallerySubmit_SnapshotIsSanitised(t *testing.T) {
	f := newGalleryFixture(t)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab", Description: "Two boxes"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	raw := string(entry.Snapshot)
	for _, leak := range []string{"inventory_", "aa:bb:cc", "setupDone", "boughtItems", "proxmox_node", "proxmox_vmid", "under the stairs", "secret", "My lab",
		"203.0.113.77", "public_ip", "to the attic", "behind the boiler", "Grandma"} {
		if strings.Contains(raw, leak) {
			t.Fatalf("snapshot leaks %q: %s", leak, raw)
		}
	}
	if !strings.Contains(raw, "home.arpa") || !strings.Contains(raw, `"ip":"192.168.1.240"`) || entry.Status != GalleryStatusPending ||
		entry.Devices != 2 || entry.Connections != 1 || entry.Guests != 1 {
		t.Fatalf("snapshot or counts wrong: %+v %s", entry, raw)
	}
	for _, in := range []GallerySubmitInput{
		{Title: "ab"},
		{Title: "Lab\n  backdoor:"},
		{Title: "Lab\u2028two"},
		{Title: "Lab\x1b[31m"},
		{Title: "Lab", Description: "one\x00two"},
		{Title: "Lab", Description: "bell\a"},
	} {
		if _, err := f.gallery.Submit(f.build.ID, f.owner.ID, in); !errors.Is(err, ErrGalleryInput) {
			t.Fatalf("%q must be refused, got %v", in, err)
		}
	}
	multiline, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab", Description: "Two boxes\r\nand a switch"})
	if err != nil || multiline.Description != "Two boxes\nand a switch" {
		t.Fatalf("a description may hold newlines: %+v %v", multiline, err)
	}
	stranger := models.User{Email: uuid.NewString() + "@x.test", GoogleID: uuid.NewString()}
	f.db.Create(&stranger)
	if _, err := f.gallery.Submit(f.build.ID, stranger.ID, GallerySubmitInput{Title: "Stolen"}); !errors.Is(err, ErrBuildNotFound) {
		t.Fatalf("another user's build must be 404, got %v", err)
	}
}

func TestGallery_ModerationAndListing(t *testing.T) {
	f := newGalleryFixture(t)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	admin := f.admin(t)

	cards, total, err := f.gallery.ListApproved("", 0, 0)
	if err != nil || total != 0 || len(cards) != 0 {
		t.Fatalf("a pending entry must not be listed: %d %v", total, err)
	}
	if _, err := f.gallery.Get(entry.ID); !errors.Is(err, ErrGalleryNotFound) {
		t.Fatalf("a pending entry must not be readable, got %v", err)
	}
	queue, err := f.gallery.ModerationQueue("")
	if err != nil || len(queue) != 1 || len(queue[0].Nodes) != 2 {
		t.Fatalf("queue: %+v %v", queue, err)
	}

	rejected, err := f.gallery.Moderate(entry.ID, admin.ID, "reject", "Too small")
	if err != nil || rejected.Status != GalleryStatusRejected || rejected.ModerationNote != "Too small" {
		t.Fatalf("reject: %+v %v", rejected, err)
	}
	if _, err := f.gallery.Moderate(entry.ID, admin.ID, "publish", ""); !errors.Is(err, ErrGalleryInput) {
		t.Fatalf("unknown action: %v", err)
	}
	approved, err := f.gallery.Moderate(entry.ID, admin.ID, "approve", "")
	if err != nil || approved.Status != GalleryStatusApproved || approved.ReviewedAt == nil {
		t.Fatalf("approve: %+v %v", approved, err)
	}
	cards, total, err = f.gallery.ListApproved("homelab", 0, 0)
	if err != nil || total != 1 || len(cards) != 1 || len(cards[0].Edges) != 1 {
		t.Fatalf("approved entry must be listed: %+v %v", cards, err)
	}
	if _, total, _ := f.gallery.ListApproved("lan_party", 0, 0); total != 0 {
		t.Fatalf("kind filter ignored")
	}
	view, err := f.gallery.Get(entry.ID)
	if err != nil || len(view.Build.Nodes) != 2 || view.Build.UserID != uuid.Nil {
		t.Fatalf("view: %v", err)
	}

	// The public answers name neither the build nor the moderator's note; the
	// owner's and the admin's do.
	if _, err := f.gallery.Moderate(entry.ID, admin.ID, "approve", "Nice rack"); err != nil {
		t.Fatalf("approve with a note: %v", err)
	}
	cards, _, _ = f.gallery.ListApproved("", 0, 0)
	view, _ = f.gallery.Get(entry.ID)
	// The read-only build's nodes carry the entry's own id as build_id.
	for name, public := range map[string]any{"list": cards, "entry": view.Entry} {
		raw, _ := json.Marshal(public)
		if strings.Contains(string(raw), "build_id") || strings.Contains(string(raw), "moderation_note") ||
			strings.Contains(string(raw), "Nice rack") || strings.Contains(string(raw), f.build.ID.String()) {
			t.Fatalf("public %s leaks the build or the note: %s", name, raw)
		}
		if !strings.Contains(string(raw), `"title":"Shared lab"`) {
			t.Fatalf("public %s lost the entry: %s", name, raw)
		}
	}
	if raw, _ := json.Marshal(view); strings.Contains(string(raw), f.build.ID.String()) || strings.Contains(string(raw), "Nice rack") {
		t.Fatalf("public entry view leaks the build or the note: %s", raw)
	}
	owned, _ := f.gallery.ForBuild(f.build.ID, f.owner.ID)
	queue, _ = f.gallery.ModerationQueue("all")
	for name, private := range map[string]any{"owner": owned, "queue": queue} {
		raw, _ := json.Marshal(private)
		if !strings.Contains(string(raw), `"moderation_note":"Nice rack"`) || !strings.Contains(string(raw), f.build.ID.String()) {
			t.Fatalf("%s answer must keep the build and the note: %s", name, raw)
		}
	}
}

// An admin reads an entry in any status, with its build.
func TestGalleryAdminGet_AnyStatus(t *testing.T) {
	f := newGalleryFixture(t)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	view, err := f.gallery.AdminGet(entry.ID)
	if err != nil || view.Entry.Status != GalleryStatusPending || view.Entry.BuildID == nil || len(view.Build.Nodes) != 2 {
		t.Fatalf("a pending entry must be readable by an admin: %+v %v", view, err)
	}
	if _, err := f.gallery.AdminGet(uuid.New()); !errors.Is(err, ErrGalleryNotFound) {
		t.Fatalf("unknown entry: %v", err)
	}
}

// Deleting a build takes its gallery entry with it.
func TestGallery_DeletedWithItsBuild(t *testing.T) {
	f := newGalleryFixture(t)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	if _, err := f.gallery.Moderate(entry.ID, f.admin(t).ID, "approve", ""); err != nil {
		t.Fatalf("approve: %v", err)
	}
	if err := f.builds.Delete(f.build.ID, f.owner.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	var left int64
	f.db.Model(&models.GalleryEntry{}).Where("id = ?", entry.ID).Count(&left)
	if left != 0 {
		t.Fatal("the gallery entry outlived its build")
	}
	if _, err := f.gallery.Get(entry.ID); !errors.Is(err, ErrGalleryNotFound) {
		t.Fatalf("a deleted build's entry must be gone, got %v", err)
	}
}

func TestGalleryFork_FreshIdsAndRemappedLinks(t *testing.T) {
	f := newGalleryFixture(t)
	entry, err := f.gallery.Submit(f.build.ID, f.owner.ID, GallerySubmitInput{Title: "Shared lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	if _, err := f.gallery.Fork(entry.ID, f.owner.ID); !errors.Is(err, ErrGalleryNotFound) {
		t.Fatalf("a pending entry must not be forked, got %v", err)
	}
	admin := f.admin(t)
	if _, err := f.gallery.Moderate(entry.ID, admin.ID, "approve", ""); err != nil {
		t.Fatalf("approve: %v", err)
	}

	fork, err := f.gallery.Fork(entry.ID, admin.ID)
	if err != nil {
		t.Fatalf("fork: %v", err)
	}
	if fork.UserID != admin.ID || fork.Name != "Shared lab" || len(fork.Nodes) != 2 || len(fork.Edges) != 1 {
		t.Fatalf("fork: %+v", fork)
	}
	old := map[string]bool{f.build.ID.String(): true, f.server: true, f.guest: true, f.disk: true}
	for _, n := range f.build.Nodes {
		old[n.ID.String()] = true
	}
	var server, router models.Node
	for _, n := range fork.Nodes {
		if old[n.ID.String()] {
			t.Fatalf("fork reuses node id %s", n.ID)
		}
		switch n.Type {
		case "server":
			server = n
		case "router":
			router = n
		}
	}
	if raw := string(router.Details); !strings.Contains(raw, `"ip": "192.168.1.240"`) && !strings.Contains(raw, `"ip":"192.168.1.240"`) {
		t.Fatalf("the fork lost the reservation's address: %s", raw)
	}
	if len(server.VirtualMachines) != 1 || len(server.InternalComponents) != 1 {
		t.Fatalf("server lost guests or disks: %+v", server)
	}
	guest, disk := server.VirtualMachines[0].ID.String(), server.InternalComponents[0].ID.String()
	if old[guest] || old[disk] || old[fork.ID.String()] {
		t.Fatal("fork reuses a guest, disk or build id")
	}
	var details map[string]any
	if err := json.Unmarshal(server.Details, &details); err != nil {
		t.Fatalf("details: %v", err)
	}
	network := details["virtual_network"].(map[string]any)
	edges := network["edges"].([]any)
	if target := edges[1].(map[string]any)["target"]; target != guest {
		t.Fatalf("virtual network points at %v, want the forked guest %s", target, guest)
	}
	if _, ok := network["positions"].(map[string]any)[guest]; !ok {
		t.Fatalf("virtual network position not remapped: %v", network["positions"])
	}
	disks := details["storage_pools"].([]any)[0].(map[string]any)["disks"].([]any)
	if disks[0] != disk {
		t.Fatalf("pool disk %v, want %s", disks[0], disk)
	}

	var reread models.GalleryEntry
	f.db.First(&reread, "id = ?", entry.ID)
	if reread.Forks != 1 {
		t.Fatalf("forks = %d, want 1", reread.Forks)
	}
}
