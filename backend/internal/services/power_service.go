package services

import (
	"encoding/json"
	"maps"
	"reflect"
	"strings"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// wiringInput turns a loaded topology into the input of the wiring checks.
// Each node's draw includes componentDraw, the draw of its internal components.
func wiringInput(nodes []models.Node, edges []models.Edge, componentDraw map[uuid.UUID]float64) ([]wiring.Node, []wiring.Edge) {
	out := make([]wiring.Node, len(nodes))
	for i, node := range nodes {
		out[i] = wiring.Node{
			ID: node.ID.String(), Name: node.Name, Type: node.Type, Details: readNodeDetails(node),
			DrawW: node.PowerDraw + componentDraw[node.ID],
		}
	}
	links := make([]wiring.Edge, len(edges))
	for i, edge := range edges {
		links[i] = wiring.Edge{
			Source: edge.SourceNodeID.String(), SourceHandle: edge.SourceHandle,
			Target: edge.TargetNodeID.String(), TargetHandle: edge.TargetHandle,
			Type: edge.Type,
		}
	}
	return out, links
}

// componentDraws sums the draw of the internal components each node carries.
func componentDraws(nodes []models.Node) map[uuid.UUID]float64 {
	draw := make(map[uuid.UUID]float64, len(nodes))
	for _, node := range nodes {
		for _, component := range node.InternalComponents {
			draw[node.ID] += component.PowerDraw
		}
	}
	return draw
}

// writePowerLoads stores details.power_load on every power source of a stored
// build and details.poe_load on every PoE switch, and removes stale ones.
func writePowerLoads(tx *gorm.DB, buildID uuid.UUID) error {
	nodes, edges, err := queryTopology(tx, buildID, true)
	if err != nil {
		return err
	}
	return writeLoads(tx, nodes, edges, componentDraws(nodes))
}

// writeLoads is writePowerLoads of a topology in memory, as it is stored. Only
// nodes whose loads changed are written, in one statement per batch.
func writeLoads(tx *gorm.DB, nodes []models.Node, edges []models.Edge, componentDraw map[uuid.UUID]float64) error {
	wiringNodes, wiringEdges := wiringInput(nodes, edges, componentDraw)
	loads := wiring.PowerLoads(wiringNodes, wiringEdges)
	poeLoads := wiring.PoELoads(wiringNodes, wiringEdges)
	var rows []nodeDetailsRow
	for i, node := range wiringNodes {
		load, isSource := loads[node.ID]
		poe, isPSE := poeLoads[node.ID]
		_, stale := node.Details["power_load"]
		_, stalePoE := node.Details["poe_load"]
		if !isSource && !stale && !isPSE && !stalePoE {
			continue
		}
		// The decoded details may be shared (readNodeDetails): change a copy.
		details := maps.Clone(node.Details)
		if details == nil {
			details = map[string]any{}
		}
		powerChanged, err := setDerived(details, "power_load", load, isSource)
		if err != nil {
			return err
		}
		poeChanged, err := setDerived(details, "poe_load", poe, isPSE)
		if err != nil {
			return err
		}
		if !powerChanged && !poeChanged {
			continue
		}
		raw, err := json.Marshal(details)
		if err != nil {
			return err
		}
		rows = append(rows, nodeDetailsRow{id: nodes[i].ID, details: raw})
	}
	return writeNodeDetails(tx, rows)
}

// setDerived sets details[key] to value (as its JSON form) when present, else
// removes it, and reports whether that changed what details hold.
func setDerived(details map[string]any, key string, value any, present bool) (bool, error) {
	old, had := details[key]
	if !present {
		delete(details, key)
		return had, nil
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return false, err
	}
	var decoded any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return false, err
	}
	details[key] = decoded
	return !had || !reflect.DeepEqual(old, decoded), nil
}

type nodeDetailsRow struct {
	id      uuid.UUID
	details json.RawMessage
}

// writeNodeDetails stores node details with one UPDATE per batch of rows.
func writeNodeDetails(tx *gorm.DB, rows []nodeDetailsRow) error {
	now := time.Now()
	for start := 0; start < len(rows); start += addressWriteBatch {
		batch := rows[start:min(start+addressWriteBatch, len(rows))]
		values := make([]string, len(batch))
		args := make([]any, 0, len(batch)*2+1)
		args = append(args, now)
		for i, row := range batch {
			values[i] = "(?::uuid, ?::jsonb)"
			args = append(args, row.id, string(row.details))
		}
		query := "UPDATE nodes AS n SET details = v.details, updated_at = ? FROM (VALUES " +
			strings.Join(values, ", ") + ") AS v(id, details) WHERE n.id = v.id"
		if err := tx.Exec(query, args...).Error; err != nil {
			return err
		}
	}
	return nil
}
