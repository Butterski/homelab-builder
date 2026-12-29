package services

import (
	"encoding/json"
	"fmt"
	"sort"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/Butterski/homelab-builder/backend/internal/version"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Racks made before the rack elevation keep their old look and behaviour as
// classic racks (details.rack_style "classic") until the owner switches them
// on the canvas. MarkClassicRacks marks them once; racks made afterwards are
// elevations and are never marked.

// classicRacksMarkedSetting is the system_settings key that records the run.
const classicRacksMarkedSetting = "classic_racks_marked"

// NoticeClassicRacks is the kind of the UserNotice that names a build's classic racks.
const NoticeClassicRacks = "classic_racks"

// ClassicRacksNotice is the Details of a "classic_racks" notice.
type ClassicRacksNotice struct {
	Racks []NoticeRack `json:"racks"`
}

// NoticeRack names a rack as it was named when it was marked.
type NoticeRack struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ClassicRacksReport says what MarkClassicRacks changed.
type ClassicRacksReport struct {
	Builds         int // builds with a rack marked
	Racks          int // racks marked in builds
	Versions       int // versions with a rack marked
	GalleryEntries int // gallery entries with a rack marked
}

// MarkClassicRacks gives every rack that exists now, in the builds, their
// versions and the gallery, rack_style "classic". It runs once per instance:
// the first run records itself in system_settings in the same transaction,
// and later runs change nothing. Each changed build gets a new revision (so an
// open canvas loads it again; updated_at stays, the owner did not edit it)
// and its owner a notice naming the racks.
func MarkClassicRacks(db *gorm.DB) (ClassicRacksReport, error) {
	var report ClassicRacksReport
	err := db.Transaction(func(tx *gorm.DB) error {
		claim := tx.Clauses(clause.OnConflict{DoNothing: true}).
			Create(&models.SystemSetting{Key: classicRacksMarkedSetting, Value: version.Version})
		if claim.Error != nil {
			return claim.Error
		}
		if claim.RowsAffected == 0 {
			return nil // marked before
		}
		var err error
		if report.Builds, report.Racks, err = markClassicNodes(tx); err != nil {
			return err
		}
		if report.Versions, err = markClassicSnapshots(tx, &models.BuildVersion{}, false); err != nil {
			return fmt.Errorf("versions: %w", err)
		}
		if report.GalleryEntries, err = markClassicSnapshots(tx, &models.GalleryEntry{}, true); err != nil {
			return fmt.Errorf("gallery: %w", err)
		}
		return nil
	})
	return report, err
}

func markClassicNodes(tx *gorm.DB) (builds, racks int, err error) {
	var marked []struct {
		ID      uuid.UUID
		BuildID uuid.UUID
		Name    string
	}
	err = tx.Raw(`UPDATE nodes SET details = COALESCE(details, '{}'::jsonb) || '{"rack_style":"classic"}'::jsonb
		WHERE type = 'rack' AND (details IS NULL OR details->>'rack_style' IS NULL)
		RETURNING id, build_id, name`).Scan(&marked).Error
	if err != nil {
		return 0, 0, err
	}
	byBuild := map[uuid.UUID][]NoticeRack{}
	for _, r := range marked {
		byBuild[r.BuildID] = append(byBuild[r.BuildID], NoticeRack{ID: r.ID.String(), Name: r.Name})
	}
	ids := make([]uuid.UUID, 0, len(byBuild))
	for id := range byBuild {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i].String() < ids[j].String() })
	for _, buildID := range ids {
		var build models.Build
		if err := tx.Select("id", "user_id", "name").First(&build, "id = ?", buildID).Error; err != nil {
			return 0, 0, err
		}
		list := byBuild[buildID]
		sort.Slice(list, func(i, j int) bool {
			if list[i].Name != list[j].Name {
				return list[i].Name < list[j].Name
			}
			return list[i].ID < list[j].ID
		})
		details, err := json.Marshal(ClassicRacksNotice{Racks: list})
		if err != nil {
			return 0, 0, err
		}
		notice := models.UserNotice{
			UserID: build.UserID, BuildID: build.ID, BuildName: build.Name,
			Kind: NoticeClassicRacks, Version: version.Version, Details: details,
		}
		if err := tx.Create(&notice).Error; err != nil {
			return 0, 0, err
		}
		// updated_at stays: the owner did not edit the build.
		if err := tx.Model(&models.Build{}).Where("id = ?", buildID).
			UpdateColumn("revision", gorm.Expr("revision + 1")).Error; err != nil {
			return 0, 0, err
		}
	}
	return len(ids), len(marked), nil
}

// markClassicSnapshots marks the racks of every stored snapshot of a table
// (build_versions or gallery_entries). A gallery entry's thumbnail diagram is
// made again from its marked snapshot.
func markClassicSnapshots(tx *gorm.DB, model any, withDiagram bool) (int, error) {
	var rows []struct {
		ID       uuid.UUID
		Snapshot json.RawMessage
	}
	if err := tx.Model(model).Select("id", "snapshot").
		Where(`snapshot @> '{"nodes":[{"type":"rack"}]}'::jsonb`).Scan(&rows).Error; err != nil {
		return 0, err
	}
	changed := 0
	for _, row := range rows {
		snapshot := map[string]any{}
		if err := json.Unmarshal(row.Snapshot, &snapshot); err != nil {
			return changed, fmt.Errorf("%s: %w", row.ID, err)
		}
		if !markSnapshotRacks(snapshot) {
			continue
		}
		raw, err := json.Marshal(snapshot)
		if err != nil {
			return changed, err
		}
		updates := map[string]any{"snapshot": json.RawMessage(raw)}
		if withDiagram {
			var input SyncGraphInput
			if err := json.Unmarshal(raw, &input); err != nil {
				return changed, fmt.Errorf("%s: %w", row.ID, err)
			}
			diagram, err := json.Marshal(diagramOf(input))
			if err != nil {
				return changed, err
			}
			updates["diagram"] = json.RawMessage(diagram)
		}
		if err := tx.Model(model).Where("id = ?", row.ID).UpdateColumns(updates).Error; err != nil {
			return changed, err
		}
		changed++
	}
	return changed, nil
}

// markSnapshotRacks sets rack_style on the racks of a decoded snapshot that
// have none; it reports whether one changed. Every other value is kept as it was.
func markSnapshotRacks(snapshot map[string]any) bool {
	nodes, _ := snapshot["nodes"].([]any)
	changed := false
	for _, entry := range nodes {
		node, _ := entry.(map[string]any)
		if node == nil || node["type"] != "rack" {
			continue
		}
		details, _ := node["details"].(map[string]any)
		if details == nil {
			details = map[string]any{}
			node["details"] = details
		}
		if _, styled := details["rack_style"]; styled {
			continue
		}
		details["rack_style"] = rack.StyleClassic
		changed = true
	}
	return changed
}
