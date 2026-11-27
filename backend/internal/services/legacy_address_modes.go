package services

import (
	"encoding/json"
	"errors"
	"fmt"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Before address modes, a device kept its address with details.dhcp_locked
// and a guest with a non-empty details.static_ip. Both are address_mode
// "static" now.

// AddressModeReport says what ConvertLegacyAddressModes changed.
type AddressModeReport struct {
	Builds int // builds that changed
	Nodes  int // devices whose dhcp_locked was converted or dropped
	Guests int // guests that became static
}

// ConvertLegacyAddressModes rewrites the stored address settings of every
// build in the form address modes use. A device with dhcp_locked and a valid
// address becomes static; dhcp_locked is removed from every device. A guest
// with a valid static_ip and no mode becomes static. Each build changes in a
// transaction of its own and gets a new revision, so an open canvas loads it
// again. It is safe to run on every startup: a converted build is not touched
// again.
func ConvertLegacyAddressModes(db *gorm.DB) (AddressModeReport, error) {
	var report AddressModeReport
	var buildIDs []uuid.UUID
	err := db.Raw(`SELECT DISTINCT n.build_id FROM nodes n
		LEFT JOIN virtual_machines v ON v.node_id = n.id
		WHERE n.details -> 'dhcp_locked' IS NOT NULL
		   OR (COALESCE(v.details ->> 'static_ip', '') <> '' AND v.details -> 'address_mode' IS NULL)`).
		Scan(&buildIDs).Error
	if err != nil {
		return report, err
	}
	var failures []error
	for _, buildID := range buildIDs {
		var changed legacyAddressModes
		err := db.Transaction(func(tx *gorm.DB) error {
			var err error
			changed, err = convertLegacyAddressModesTx(tx, buildID)
			return err
		})
		if err != nil {
			failures = append(failures, fmt.Errorf("build %s: %w", buildID, err))
			continue
		}
		if changed.empty() {
			continue
		}
		report.Builds++
		report.Nodes += len(changed.nodes)
		report.Guests += len(changed.guests)
	}
	return report, errors.Join(failures...)
}

// legacyAddressModes are the new details of the devices and guests of one
// build whose address settings change.
type legacyAddressModes struct {
	nodes  map[uuid.UUID]json.RawMessage
	guests map[uuid.UUID]json.RawMessage
}

func (c legacyAddressModes) empty() bool {
	return len(c.nodes) == 0 && len(c.guests) == 0
}

func convertLegacyAddressModesTx(tx *gorm.DB, buildID uuid.UUID) (legacyAddressModes, error) {
	// The same lock a save takes: the change is made from what is stored now.
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").First(&models.Build{}, "id = ?", buildID).Error; err != nil {
		return legacyAddressModes{}, err
	}
	nodes, _, err := loadTopology(tx, buildID)
	if err != nil {
		return legacyAddressModes{}, err
	}
	changed, err := planLegacyAddressModes(nodes)
	if err != nil || changed.empty() {
		return changed, err
	}
	// The columns are written directly: the owner did not edit the build, so
	// updated_at stays.
	for id, details := range changed.nodes {
		if err := tx.Model(&models.Node{}).Where("id = ?", id).UpdateColumn("details", details).Error; err != nil {
			return changed, err
		}
	}
	for id, details := range changed.guests {
		if err := tx.Model(&models.VirtualMachine{}).Where("id = ?", id).UpdateColumn("details", details).Error; err != nil {
			return changed, err
		}
	}
	return changed, tx.Model(&models.Build{}).Where("id = ?", buildID).
		UpdateColumn("revision", gorm.Expr("revision + 1")).Error
}

// planLegacyAddressModes works out the new details of a build's devices and
// guests. Details that are not an object are left alone.
func planLegacyAddressModes(nodes []models.Node) (legacyAddressModes, error) {
	changed := legacyAddressModes{nodes: map[uuid.UUID]json.RawMessage{}, guests: map[uuid.UUID]json.RawMessage{}}
	for _, node := range nodes {
		details, err := detailsMap(node.Details)
		if err == nil {
			if locked, had := details["dhcp_locked"]; had {
				delete(details, "dhcp_locked")
				// A lock on an empty or broken address kept nothing: the
				// device is auto, rather than static without an address.
				_, hasMode := details["address_mode"]
				if locked == true && !hasMode && node.Type != "router" && !nonNetworkTypes[node.Type] && isIPv4(node.IP) {
					details["address_mode"] = addressModeStatic
				}
				raw, err := json.Marshal(details)
				if err != nil {
					return changed, err
				}
				changed.nodes[node.ID] = raw
			}
		}
		for _, vm := range node.VirtualMachines {
			details, err := detailsMap(vm.Details)
			if err != nil {
				continue
			}
			if _, hasMode := details["address_mode"]; hasMode {
				continue
			}
			// A static_ip that is not an address never held one: the guest stays auto.
			if static, _ := details["static_ip"].(string); !isIPv4(static) {
				continue
			}
			details["address_mode"] = addressModeStatic
			raw, err := json.Marshal(details)
			if err != nil {
				return changed, err
			}
			changed.guests[vm.ID] = raw
		}
	}
	return changed, nil
}
