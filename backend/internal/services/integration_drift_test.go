package services

import (
	"errors"
	"testing"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/proxmox"
	"github.com/google/uuid"
)

func driftCluster() proxmox.Snapshot {
	snapshot := importCluster()
	snapshot.Guests = []proxmox.Guest{
		{VMID: 110, Name: "web", Kind: proxmox.GuestLXC, Node: "pve01", Status: proxmox.StatusRunning, CPUs: 4, MemoryMB: 2048},
		{VMID: 111, Name: "old", Kind: proxmox.GuestVM, Node: "pve01", Status: proxmox.StatusStopped, CPUs: 2, MemoryMB: 2048},
	}
	return snapshot
}

func TestDrift_CountsWhatDiffersAndNotStoppedStrangers(t *testing.T) {
	f := newImportFixture(t, driftCluster())
	f.addHost(t, "PVE-01", map[string]any{"cpu": 12, "ram": 32, "storage": 240, DetailProxmoxNode: "pve01"},
		VMDTO{Name: "web", Type: "lxc", Status: "running", CPUCores: 2, RAMMB: 2048})

	if err := f.imports.RecordDrift(f.userID, f.integrationID); err != nil {
		t.Fatalf("record drift: %v", err)
	}
	view, err := f.integrations.Get(f.userID, f.integrationID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	// The guest with other CPUs counts; the stopped guest the plan lacks does not.
	if view.Drift == nil || len(view.Drift.Builds) != 1 || view.Drift.Builds[0].BuildID != f.build.ID || view.Drift.Builds[0].Differences != 1 {
		t.Fatalf("drift: %+v", view.Drift)
	}
}

func TestDrift_AutoSyncIsForConnectionsOnly(t *testing.T) {
	f := newImportFixture(t, driftCluster())
	pasted := models.Integration{ID: uuid.New(), UserID: f.userID, Kind: IntegrationKindProxmox, Name: "Pasted", Source: proxmox.SourcePaste}
	if err := f.tx.Create(&pasted).Error; err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := f.integrations.SetAutoSync(f.userID, pasted.ID, true); !errors.Is(err, ErrIntegrationInput) {
		t.Fatalf("a pasted export cannot be re-read: %v", err)
	}
	if err := f.integrations.SetAutoSync(f.userID, f.integrationID, true); err != nil {
		t.Fatalf("set auto sync: %v", err)
	}
	if view, _ := f.integrations.Get(f.userID, f.integrationID); view == nil || !view.AutoSync {
		t.Fatalf("auto sync not stored: %+v", view)
	}
}

func TestDrift_DueForAutoSync(t *testing.T) {
	f := newImportFixture(t, driftCluster())
	now := time.Now()
	old, recent := now.Add(-7*time.Hour), now.Add(-time.Hour*2)
	attempted := now.Add(-30 * time.Minute)
	make := func(name, source string, auto bool, synced, attempt *time.Time) uuid.UUID {
		row := models.Integration{ID: uuid.New(), UserID: f.userID, Kind: IntegrationKindProxmox, Name: name,
			Source: source, AutoSync: auto, SyncedAt: synced, AutoSyncAttemptAt: attempt}
		if err := f.tx.Create(&row).Error; err != nil {
			t.Fatalf("create: %v", err)
		}
		return row.ID
	}
	due := make("due", proxmox.SourceAPI, true, &old, nil)
	never := make("never", proxmox.SourceAPI, true, nil, nil)
	make("fresh", proxmox.SourceAPI, true, &recent, nil)
	make("off", proxmox.SourceAPI, false, &old, nil)
	make("tried", proxmox.SourceAPI, true, &old, &attempted)
	make("pasted", proxmox.SourcePaste, true, &old, nil)

	rows, err := dueForAutoSync(f.tx, now)
	if err != nil {
		t.Fatalf("due: %v", err)
	}
	got := map[uuid.UUID]bool{}
	for _, row := range rows {
		got[row.ID] = true
	}
	if len(rows) != 2 || !got[due] || !got[never] {
		t.Fatalf("due integrations: %+v", rows)
	}
}
