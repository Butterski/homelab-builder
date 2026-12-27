package services

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/proxmox"
	"gorm.io/gorm"
)

const (
	autoSyncEvery    = 6 * time.Hour
	autoSyncRetry    = time.Hour
	autoSyncRound    = 10 * time.Minute
	autoSyncFirstRun = time.Minute
)

// WatchIntegrations re-reads, every 10 minutes (first run after 1 minute), each integration with auto_sync on,
// source "api", synced_at older than 6 hours (or never) and no attempt in the last hour; it records the attempt,
// calls Sync (a busy rate limiter skips it until the next round), then RecordDrift.
func WatchIntegrations(ctx context.Context, db *gorm.DB, integrations *IntegrationService, imports *ProxmoxImportService) {
	timer := time.NewTimer(autoSyncFirstRun)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		autoSyncRoundOnce(ctx, db, integrations, imports, time.Now())
		timer.Reset(autoSyncRound)
	}
}

func autoSyncRoundOnce(ctx context.Context, db *gorm.DB, integrations *IntegrationService, imports *ProxmoxImportService, now time.Time) {
	due, err := dueForAutoSync(db, now)
	if err != nil {
		log.Printf("integration watch: %v", err)
		return
	}
	for _, row := range due {
		if ctx.Err() != nil {
			return
		}
		if err := db.Model(&models.Integration{}).Where("id = ?", row.ID).Update("auto_sync_attempt_at", now).Error; err != nil {
			log.Printf("integration watch: %v", err)
			continue
		}
		if _, err := integrations.Sync(ctx, row.UserID, row.ID); err != nil {
			if errors.Is(err, ErrIntegrationBusy) {
				// Nothing was read: restore the previous attempt so the next round tries again.
				if err := db.Model(&models.Integration{}).Where("id = ?", row.ID).Update("auto_sync_attempt_at", row.AutoSyncAttemptAt).Error; err != nil {
					log.Printf("integration watch: %v", err)
				}
			} else {
				log.Printf("integration watch: reading %s failed: %v", row.ID, err)
			}
			continue
		}
		if err := imports.RecordDrift(row.UserID, row.ID); err != nil {
			log.Printf("integration watch: drift of %s: %v", row.ID, err)
		}
	}
}

// dueForAutoSync lists the integrations the watcher reads in this round.
func dueForAutoSync(db *gorm.DB, now time.Time) ([]models.Integration, error) {
	var rows []models.Integration
	err := db.Select("id", "user_id", "auto_sync_attempt_at").
		Where("auto_sync = ? AND source = ?", true, proxmox.SourceAPI).
		Where("synced_at IS NULL OR synced_at < ?", now.Add(-autoSyncEvery)).
		Where("auto_sync_attempt_at IS NULL OR auto_sync_attempt_at < ?", now.Add(-autoSyncRetry)).
		Order("created_at, id").Find(&rows).Error
	return rows, err
}
