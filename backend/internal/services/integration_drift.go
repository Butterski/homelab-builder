package services

import (
	"encoding/json"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/proxmox"
	"github.com/google/uuid"
)

// DriftBuild is one build on the hosts of an integration and how many
// differences it has with what was last read.
type DriftBuild struct {
	BuildID     uuid.UUID `json:"build_id"`
	Name        string    `json:"name"`
	Differences int       `json:"differences"`
}

// IntegrationDrift is the last comparison of an integration with the builds on its hosts.
type IntegrationDrift struct {
	CheckedAt time.Time    `json:"checked_at"`
	Builds    []DriftBuild `json:"builds"`
}

func readDrift(raw json.RawMessage) *IntegrationDrift {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var drift IntegrationDrift
	if json.Unmarshal(raw, &drift) != nil {
		return nil
	}
	if drift.Builds == nil {
		drift.Builds = []DriftBuild{}
	}
	return &drift
}

// driftDifferences counts what differs in a comparison: guests that differ,
// planned vm and lxc guests the cluster lacks, guests the plan lacks that run, and paired
// hosts whose size differs.
func driftDifferences(hosts []ImportHost) int {
	count := 0
	for _, host := range hosts {
		for _, guest := range host.Guests {
			switch guest.State {
			case proxmox.GuestMatched:
				if guest.Differs {
					count++
				}
			case proxmox.GuestMissing:
				// Docker containers and other guests are never on the cluster's guest list.
				if guest.Kind == proxmox.GuestVM || guest.Kind == proxmox.GuestLXC {
					count++
				}
			case proxmox.GuestDiscovered:
				if guest.Status != proxmox.StatusStopped {
					count++
				}
			}
		}
		if host.PlannedID != "" && !host.Skipped &&
			(host.CPUs.State == proxmox.FigureDiffers || host.RAMGB.State == proxmox.FigureDiffers || host.StorageGB.State == proxmox.FigureDiffers) {
			count++
		}
	}
	return count
}

// RecordDrift compares every build of the user that has a device on one of the
// integration's hosts with what was last read, and stores the counts.
func (s *ProxmoxImportService) RecordDrift(userID, integrationID uuid.UUID) error {
	_, snapshot, err := s.integrations.Snapshot(userID, integrationID)
	if err != nil {
		if err == ErrIntegrationNoSnapshot {
			return nil
		}
		return err
	}
	drift := IntegrationDrift{CheckedAt: time.Now().UTC(), Builds: []DriftBuild{}}
	names := make([]string, 0, len(snapshot.Nodes))
	for _, node := range snapshot.Nodes {
		names = append(names, node.Name)
	}
	if len(names) > 0 {
		var builds []struct {
			ID   uuid.UUID
			Name string
		}
		if err := s.db.Table("builds").Select("DISTINCT builds.id, builds.name").
			Joins("JOIN nodes ON nodes.build_id = builds.id").
			Where("builds.user_id = ? AND nodes.details->>'proxmox_node' IN ?", userID, names).
			Order("builds.name, builds.id").Scan(&builds).Error; err != nil {
			return err
		}
		for _, build := range builds {
			id := build.ID
			plan, err := s.Plan(userID, integrationID, ImportPlanRequest{BuildID: &id})
			if err != nil {
				return err
			}
			drift.Builds = append(drift.Builds, DriftBuild{BuildID: id, Name: build.Name, Differences: driftDifferences(plan.Hosts)})
		}
	}
	raw, err := json.Marshal(drift)
	if err != nil {
		return err
	}
	return s.db.Model(&models.Integration{}).Where("id = ? AND user_id = ?", integrationID, userID).Update("drift", raw).Error
}
