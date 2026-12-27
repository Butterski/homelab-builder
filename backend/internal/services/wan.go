package services

import (
	"encoding/json"
	"sort"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

// WANLine is the internet line of a device that connects to the provider.
// Zero speeds mean "not filled in".
type WANLine struct {
	NodeID, Name, Kind string
	DownMbps, UpMbps   float64
}

// wanLines lists the devices that connect to the provider: with an Internet
// node, every node cabled to it; without one, every modem; without a modem
// either, every router. Sorted by name, then id.
func wanLines(nodes []models.Node, edges []models.Edge) []WANLine {
	byID := make(map[uuid.UUID]models.Node, len(nodes))
	var internetID *models.Node
	for i := range nodes {
		byID[nodes[i].ID] = nodes[i]
		if nodes[i].Type == nodeTypeInternet && internetID == nil {
			internetID = &nodes[i]
		}
	}
	var picked []models.Node
	if internetID != nil {
		seen := map[uuid.UUID]bool{}
		for _, edge := range edges {
			if edge.Type == "power" {
				continue
			}
			other := edge.SourceNodeID
			switch internetID.ID {
			case edge.SourceNodeID:
				other = edge.TargetNodeID
			case edge.TargetNodeID:
			default:
				continue
			}
			if node, ok := byID[other]; ok && !seen[other] {
				seen[other] = true
				picked = append(picked, node)
			}
		}
	} else {
		for _, wanted := range []string{"modem", "router"} {
			for _, node := range nodes {
				if node.Type == wanted {
					picked = append(picked, node)
				}
			}
			if len(picked) > 0 {
				break
			}
		}
	}
	sort.SliceStable(picked, func(i, j int) bool {
		if picked[i].Name != picked[j].Name {
			return picked[i].Name < picked[j].Name
		}
		return picked[i].ID.String() < picked[j].ID.String()
	})
	lines := make([]WANLine, 0, len(picked))
	for _, node := range picked {
		var details struct {
			Down float64 `json:"uplink_down_mbps"`
			Up   float64 `json:"uplink_up_mbps"`
			Kind string  `json:"uplink_kind"`
		}
		// A malformed value reads as "not filled in".
		_ = json.Unmarshal(node.Details, &details)
		lines = append(lines, WANLine{NodeID: node.ID.String(), Name: node.Name, Kind: details.Kind, DownMbps: details.Down, UpMbps: details.Up})
	}
	return lines
}

// primaryLine is the line with the highest upload (then by name); the zero
// value when there is none.
func primaryLine(lines []WANLine) WANLine {
	var best WANLine
	for i, line := range lines {
		if i == 0 || line.UpMbps > best.UpMbps {
			best = line
		}
	}
	return best
}
