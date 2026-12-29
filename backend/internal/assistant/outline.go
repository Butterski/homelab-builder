package assistant

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/Butterski/homelab-builder/backend/internal/services"
)

const (
	// maxOutlineChars bounds the outline sent with a message; a larger build
	// is read with get_build instead.
	maxOutlineChars = 8000
	// maxOutlineGuests bounds the guest names listed per node.
	maxOutlineGuests = 10
)

// buildOutline renders a build in a few lines: one per device with its id,
// type, name, address, rack and guests, then one per cable. It reports false
// when the build is too large for an outline.
func buildOutline(build *models.Build) (string, bool) {
	input, err := services.BuildToSyncInput(build)
	if err != nil {
		return "", false
	}
	names := make(map[string]string, len(input.Nodes))
	byID := make(map[string]services.NodeDTO, len(input.Nodes))
	for _, node := range input.Nodes {
		names[node.ID] = node.Name
		byID[node.ID] = node
	}
	var outline strings.Builder
	fmt.Fprintf(&outline, "<build_outline revision=\"%d\">\n", build.Revision)
	for _, node := range input.Nodes {
		ip := node.IP
		if ip == "" {
			ip = "-"
		}
		fmt.Fprintf(&outline, "%s %s %q ip %s", node.ID, node.Type, node.Name, ip)
		if parent, ok := byID[derefString(node.ParentID)]; ok && parent.Type == "rack" {
			spec := rack.SpecOf(parent.Details)
			fmt.Fprintf(&outline, " in rack %q", parent.Name)
			if spec.Style == rack.StyleClassic {
				outline.WriteString(" (classic)")
			}
			if m := rack.MountOf(node.Type, node.Details, spec.Style); m.Side != "" {
				fmt.Fprintf(&outline, " %s channel", m.Side)
			} else if m.Slot != nil {
				fmt.Fprintf(&outline, " %s", rack.UnitLabel(spec, *m.Slot, m.Units))
			}
		}
		if len(node.VMs) > 0 {
			guests := make([]string, 0, maxOutlineGuests)
			for i, vm := range node.VMs {
				if i == maxOutlineGuests {
					break
				}
				guests = append(guests, fmt.Sprintf("%q", vm.Name))
			}
			fmt.Fprintf(&outline, " guests: %s", strings.Join(guests, ", "))
			if extra := len(node.VMs) - maxOutlineGuests; extra > 0 {
				fmt.Fprintf(&outline, " +%d more", extra)
			}
		}
		outline.WriteString("\n")
	}
	for _, edge := range input.Edges {
		fmt.Fprintf(&outline, "%q -> %q %s\n", names[edge.Source], names[edge.Target], edge.Type)
	}
	outline.WriteString("</build_outline>")
	text := outline.String()
	if utf8.RuneCountInString(text) > maxOutlineChars {
		return "", false
	}
	return text, true
}
