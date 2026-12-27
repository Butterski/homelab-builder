package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/proxmox"
	"github.com/google/uuid"
	"golang.org/x/time/rate"
	"gorm.io/gorm"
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

func TestDrift_MissingCountsOnlyMachines(t *testing.T) {
	hosts := []ImportHost{{HostReport: proxmox.HostReport{Guests: []proxmox.GuestRow{
		{State: proxmox.GuestMissing, Kind: "vm"},
		{State: proxmox.GuestMissing, Kind: "lxc"},
		{State: proxmox.GuestMissing, Kind: "container"},
		{State: proxmox.GuestMissing, Kind: "other"},
	}}}}
	if got := driftDifferences(hosts); got != 2 {
		t.Fatalf("differences = %d, want 2", got)
	}
}

func TestDrift_BusyLimiterRetriesNextRound(t *testing.T) {
	f := newImportFixture(t, driftCluster())
	old := time.Now().Add(-7 * time.Hour)
	row := models.Integration{ID: uuid.New(), UserID: f.userID, Kind: IntegrationKindProxmox, Name: "Auto",
		Source: proxmox.SourceAPI, BaseURL: "https://10.0.0.5:8006", TokenID: "root@pam!hlb", AutoSync: true, SyncedAt: &old}
	ciphertext, nonce, version, err := f.integrations.keyring.Seal([]byte("secret"), integrationSecretAAD(row.UserID, row.ID))
	if err != nil {
		t.Fatal(err)
	}
	row.SecretCiphertext, row.SecretNonce, row.SecretVersion = ciphertext, nonce, version
	if err := f.tx.Create(&row).Error; err != nil {
		t.Fatalf("create: %v", err)
	}
	f.integrations.limiters[f.userID] = rate.NewLimiter(0, 0)

	now := time.Now()
	autoSyncRoundOnce(context.Background(), f.tx, f.integrations, f.imports, now)
	rows, err := dueForAutoSync(f.tx, now.Add(autoSyncRound))
	if err != nil {
		t.Fatal(err)
	}
	for _, due := range rows {
		if due.ID == row.ID {
			return
		}
	}
	t.Fatalf("a busy limiter postponed the next try: %+v", rows)
}

func TestDrift_UpdateKeepsANewerDrift(t *testing.T) {
	f := newImportFixture(t, driftCluster())
	drift := `{"checked_at":"2026-12-27T10:00:00Z","builds":[]}`
	name := "query:write-drift"
	// Between Update's read and its write, the watcher records a drift.
	if err := f.tx.Callback().Query().After("gorm:query").Register(name, func(db *gorm.DB) {
		if db.Statement.Table == "integrations" {
			f.tx.Exec("UPDATE integrations SET drift = ?, auto_sync = true WHERE id = ?", drift, f.integrationID)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.tx.Callback().Query().Remove(name) })

	renamed := "Renamed"
	if _, err := f.integrations.Update(f.userID, f.integrationID, IntegrationInput{Name: &renamed}); err != nil {
		t.Fatalf("update: %v", err)
	}
	_ = f.tx.Callback().Query().Remove(name)
	var row models.Integration
	if err := f.tx.First(&row, "id = ?", f.integrationID).Error; err != nil {
		t.Fatal(err)
	}
	if row.Name != "Renamed" || len(row.Drift) == 0 || !row.AutoSync {
		t.Fatalf("row = name %q, drift %s, auto_sync %v", row.Name, row.Drift, row.AutoSync)
	}
}
