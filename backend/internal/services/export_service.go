package services

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"log"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/inventory"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
)

type exportManifest struct {
	SchemaVersion int      `json:"schema_version"`
	BuildID       string   `json:"build_id"`
	BuildName     string   `json:"build_name"`
	Revision      uint64   `json:"revision"`
	GeneratedAt   string   `json:"generated_at"`
	DeviceCount   int      `json:"device_count"`
	EdgeCount     int      `json:"edge_count"`
	ServiceCount  int      `json:"service_count"`
	Warnings      []string `json:"warnings"`
}

func (s *ConfigService) GenerateCompleteExport(buildID, userID uuid.UUID) ([]byte, string, error) {
	var build models.Build
	if err := preloadGraph(s.db, false).First(&build, "id = ?", buildID).Error; err != nil {
		return nil, "", err
	}
	if build.UserID != userID {
		return nil, "", fmt.Errorf("unauthorized to export this build")
	}
	plan, planErr := NewIPService(s.db).AddressPlan(build.ID)
	if planErr != nil {
		log.Printf("address plan unavailable: %v", planErr)
		plan = nil
	}
	configs := configBundle(&build, plan)

	nodesByID := make(map[uuid.UUID]models.Node, len(build.Nodes))
	warnings := make([]string, 0)
	serviceCount := 0
	hasRouter := false
	for _, node := range build.Nodes {
		nodesByID[node.ID] = node
		hasRouter = hasRouter || node.Type == "router"
		if !nonNetworkTypes[node.Type] && node.Type != "router" && node.IP == "" && holdsAddress(storedAddressMode(node.Details)) {
			warnings = append(warnings, fmt.Sprintf("%s has no assigned IP", node.Name))
		}
		for _, vm := range node.VirtualMachines {
			serviceCount++
			if hostsPackages(node) {
				// A package on a router shares the router's address and is
				// not part of Docker Compose.
				continue
			}
			if vm.IP == "" && holdsAddress(storedAddressMode(vm.Details)) {
				warnings = append(warnings, fmt.Sprintf("%s on %s has no assigned IP", vm.Name, node.Name))
			}
			if isGameGuest(vm) || vm.Type != "container" {
				// Game servers get their own compose file per host under gaming/;
				// VMs and LXC containers are machines.
				continue
			}
			if _, known := guestService(vm); !known {
				warnings = append(warnings, fmt.Sprintf("%s on %s is not in the service library and was left out of its host's compose file", vm.Name, node.Name))
			}
		}
	}
	for _, dep := range configs.Deployment {
		for _, warning := range dep.Warnings {
			warnings = append(warnings, dep.Host+": "+warning)
		}
	}
	if !hasRouter {
		warnings = append(warnings, "Topology has no router; gateway-dependent files are incomplete")
	}
	networkFiles := map[string][]byte{}
	if plan == nil {
		warnings = append(warnings, "Network configs were left out: the address plan could not be calculated.")
	} else {
		for _, file := range configs.Network {
			networkFiles[file.Path] = []byte(file.Content)
		}
		if _, traffic := ReadNetworkSettings(build.Settings); traffic != nil {
			networkFiles["network/traffic-matrix.csv"] = trafficMatrixCSV(configs.traffic)
		}
	}
	sort.Strings(warnings)

	manifest := exportManifest{
		SchemaVersion: 1,
		BuildID:       build.ID.String(),
		BuildName:     build.Name,
		Revision:      build.Revision,
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		DeviceCount:   len(build.Nodes),
		EdgeCount:     len(build.Edges),
		ServiceCount:  serviceCount,
		Warnings:      warnings,
	}
	manifestJSON, _ := json.MarshalIndent(manifest, "", "  ")
	topologyJSON, _ := json.MarshalIndent(build, "", "  ")

	files := map[string][]byte{
		"README.md":                        []byte(exportReadme(build, manifest)),
		"manifest.json":                    manifestJSON,
		"topology.json":                    topologyJSON,
		"network/ip-plan.csv":              exportIPPlan(build),
		"network/port-map.csv":             exportPortMap(build, nodesByID),
		"hardware/rack-plan.csv":           exportRackPlan(build, nodesByID),
		"hardware/power-budget.csv":        exportPowerBudget(build),
		"hardware/shopping-list.csv":       exportShoppingList(build),
		"hardware/owned-hardware.csv":      exportOwnedHardware(build),
		"automation/ansible-inventory.ini": []byte(configs.AnsibleInventory),
		"automation/playbook.yml":          []byte(configs.AnsiblePlaybook),
		"proxy/nginx.conf":                 []byte(configs.Nginx),
		"proxy/traefik-labels.yml":         []byte(configs.Traefik),
		"implementation-checklist.md":      []byte(exportChecklist(build)),
	}
	for _, dep := range configs.Deployment {
		if dep.Services == 0 {
			// Nothing to start there; its skipped containers are in the warnings.
			continue
		}
		files["deployment/"+dep.Folder+"/docker-compose.yml"] = []byte(dep.Compose)
		files["deployment/"+dep.Folder+"/.env.example"] = []byte(dep.Env)
		for _, extra := range dep.Extra {
			files["deployment/"+dep.Folder+"/"+extra.Path] = []byte(extra.Content)
		}
	}
	for _, group := range [][]GeneratedFile{configs.Monitoring, configs.Backups, configs.Provisioning} {
		for _, file := range group {
			files[file.Path] = []byte(file.Content)
		}
	}
	gamingFiles, err := gamingExportFiles(build)
	if err != nil {
		return nil, "", err
	}
	for path, contents := range gamingFiles {
		files[path] = contents
	}
	for path, contents := range networkFiles {
		files[path] = contents
	}

	var archive bytes.Buffer
	zipWriter := zip.NewWriter(&archive)
	paths := make([]string, 0, len(files))
	for path := range files {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	for _, path := range paths {
		entry, createErr := zipWriter.Create(path)
		if createErr != nil {
			return nil, "", createErr
		}
		if _, writeErr := entry.Write(files[path]); writeErr != nil {
			return nil, "", writeErr
		}
	}
	if err := zipWriter.Close(); err != nil {
		return nil, "", err
	}
	return archive.Bytes(), sanitizeExportName(build.Name) + "-export.zip", nil
}

func exportReadme(build models.Build, manifest exportManifest) string {
	var output strings.Builder
	output.WriteString(fmt.Sprintf("# %s - complete lab export\n\n", build.Name))
	output.WriteString(fmt.Sprintf("Generated from revision %d. Deployable container and proxy entries are emitted only when image, port, and IP data are known.\n\n", build.Revision))
	output.WriteString("Contents: topology.json, network plans, hardware plans, deployment files, automation inventory, proxy configuration, and an implementation checklist.\n\n")
	output.WriteString("hardware/shopping-list.csv lists what is still to buy; hardware/owned-hardware.csv what you already own.\n\n")
	if len(manifest.Warnings) == 0 {
		output.WriteString("No export blockers were detected.\n")
		return output.String()
	}
	output.WriteString("## Warnings to resolve\n\n")
	for _, warning := range manifest.Warnings {
		output.WriteString("- " + warning + "\n")
	}
	return output.String()
}

func exportIPPlan(build models.Build) []byte {
	rows := [][]string{{"kind", "host", "name", "type", "ip", "mac_address"}}
	for _, node := range build.Nodes {
		rows = append(rows, []string{"device", "", node.Name, node.Type, node.IP, node.MacAddress})
		for _, vm := range node.VirtualMachines {
			rows = append(rows, []string{"guest", node.Name, vm.Name, vm.Type, vm.IP, vm.MacAddress})
		}
	}
	return encodeCSV(rows)
}

func exportPortMap(build models.Build, nodes map[uuid.UUID]models.Node) []byte {
	rows := [][]string{{"source", "source_port", "target", "target_port", "type", "speed", "direction", "subnet"}}
	for _, edge := range build.Edges {
		rows = append(rows, []string{
			nodes[edge.SourceNodeID].Name, edge.SourceHandle,
			nodes[edge.TargetNodeID].Name, edge.TargetHandle,
			edge.Type, edge.Speed, edge.Direction, edge.Subnet,
		})
	}
	return encodeCSV(rows)
}

// exportRackPlan lists what each rack holds (a classic rack has one face,
// the front, numbered from the top): devices and accessories, by
// rack name (then id), front before rear, from the top of the rack down.
func exportRackPlan(build models.Build, nodes map[uuid.UUID]models.Node) []byte {
	type line struct {
		rack, rackID, face string
		slot, order        int
		row                []string
	}
	devices := map[uuid.UUID][]rack.Device{}
	ys := map[string]float64{} // a card in a classic rack may have only its y
	for _, node := range build.Nodes {
		if node.ParentID == nil || nodes[*node.ParentID].Type != "rack" {
			continue
		}
		details, _ := detailsMap(node.Details)
		ys[node.ID.String()] = node.Y
		devices[*node.ParentID] = append(devices[*node.ParentID], rack.Device{ID: node.ID.String(), Name: node.Name, Type: node.Type, Details: details})
	}
	var lines []line
	for _, rackNode := range build.Nodes {
		if rackNode.Type != "rack" {
			continue
		}
		details, _ := detailsMap(rackNode.Details)
		spec := rack.SpecOf(details)
		add := func(face string, slot int, position, half, name, kind string, units int) {
			lines = append(lines, line{rack: rackNode.Name, rackID: rackNode.ID.String(), face: face, slot: slot, order: len(lines),
				row: []string{rackNode.Name, face, position, half, name, kind, strconv.Itoa(units)}})
		}
		for _, item := range spec.Items {
			add(item.Face, item.Slot, rack.UnitLabel(spec, item.Slot, item.Units), item.Half, item.Label, item.Kind, item.Units)
		}
		for _, d := range devices[rackNode.ID] {
			m := rack.MountOf(d.Type, d.Details, spec.Style)
			if m.Slot == nil && spec.Style == rack.StyleClassic {
				row := rack.ClassicSlotOf(d.Details, ys[d.ID])
				m.Slot = &row
			}
			slot, position := spec.Size, "unplaced"
			if m.Slot != nil {
				slot = *m.Slot
				position = rack.UnitLabel(spec, slot, m.Units)
			}
			if m.Side != "" {
				position = "side " + m.Side
			}
			add(m.Face, slot, position, m.Half, d.Name, d.Type, m.Units)
		}
	}
	sort.SliceStable(lines, func(i, j int) bool {
		a, b := lines[i], lines[j]
		if a.rack != b.rack {
			return a.rack < b.rack
		}
		if a.rackID != b.rackID {
			return a.rackID < b.rackID
		}
		if a.face != b.face {
			return a.face == rack.Front
		}
		if a.slot != b.slot {
			return a.slot < b.slot
		}
		return a.order < b.order
	})
	rows := [][]string{{"rack", "face", "position", "half", "device", "type", "units"}}
	for _, l := range lines {
		rows = append(rows, l.row)
	}
	return encodeCSV(rows)
}

func exportPowerBudget(build models.Build) []byte {
	rows := [][]string{{"device", "type", "base_watts", "component_watts", "total_watts"}}
	for _, node := range build.Nodes {
		componentWatts := 0.0
		for _, component := range node.InternalComponents {
			componentWatts += component.PowerDraw
		}
		rows = append(rows, []string{
			node.Name, node.Type, formatNumber(node.PowerDraw),
			formatNumber(componentWatts), formatNumber(node.PowerDraw + componentWatts),
		})
	}
	return encodeCSV(rows)
}

func exportShoppingList(build models.Build) []byte {
	rows := [][]string{{"item", "category", "model", "quantity", "estimated_unit_price", "currency", "source"}}
	totals := map[string]float64{}
	var currencies []string
	add := func(row []string) {
		rows = append(rows, row)
		price, err := strconv.ParseFloat(strings.TrimSpace(row[4]), 64)
		if row[4] == "" || err != nil {
			return
		}
		if _, seen := totals[row[5]]; !seen {
			currencies = append(currencies, row[5])
		}
		totals[row[5]] += price
	}
	for _, node := range build.Nodes {
		details, _ := detailsMap(node.Details)
		if !notBought[node.Type] && !ownedItem(details) {
			add(shoppingRow(node.Name, node.Type, details, "topology"))
		}
		for _, component := range node.InternalComponents {
			componentDetails, _ := detailsMap(component.Details)
			if !ownedItem(componentDetails) {
				add(shoppingRow(component.Name, component.Type, componentDetails, node.Name))
			}
		}
	}
	rows = append(rows, rackAccessoryRows(build)...)
	for _, currency := range currencies {
		rows = append(rows, []string{"TOTAL", "", "", "", strconv.FormatFloat(totals[currency], 'f', 2, 64), currency, ""})
	}
	return encodeSafeCSV(rows)
}

// rackAccessoryOrder is the order accessories are listed in.
var rackAccessoryOrder = []string{"patch_panel", "shelf", "blank", "cable_manager", "brush"}

// rackAccessoryRows lists the accessories of every rack to buy, one row per
// kind and size (and port count of a patch panel), with the racks that need
// them. Accessories have no price.
func rackAccessoryRows(build models.Build) [][]string {
	type size struct {
		kind         string
		units, ports int
	}
	counts := map[size]int{}
	racks := map[size][]string{}
	for _, node := range build.Nodes {
		if node.Type != "rack" {
			continue
		}
		details, _ := detailsMap(node.Details)
		for _, item := range rack.SpecOf(details).Items {
			key := size{item.Kind, item.Units, item.Ports}
			if counts[key] == 0 || racks[key][len(racks[key])-1] != node.Name {
				racks[key] = append(racks[key], node.Name)
			}
			counts[key]++
		}
	}
	keys := make([]size, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := keys[i], keys[j]
		if a.kind != b.kind {
			return slices.Index(rackAccessoryOrder, a.kind) < slices.Index(rackAccessoryOrder, b.kind)
		}
		if a.units != b.units {
			return a.units < b.units
		}
		return a.ports < b.ports
	})
	rows := make([][]string, 0, len(keys))
	for _, key := range keys {
		model := fmt.Sprintf("%dU", key.units)
		if key.kind == "patch_panel" {
			model += fmt.Sprintf(", %d ports", key.ports)
		}
		rows = append(rows, []string{rack.ItemKinds[key.kind].Label, "rack_accessory", model, strconv.Itoa(counts[key]), "", "", strings.Join(racks[key], "; ")})
	}
	return rows
}

// notBought are node types that stand for something not bought: the wall
// socket, the table at a LAN party and the provider's line.
var notBought = map[string]bool{"power_outlet": true, "lan_table": true, "internet": true}

// ownedItem reports whether details link a node or component to an inventory item.
func ownedItem(details map[string]any) bool {
	return detailString(details, inventory.DetailItemID) != ""
}

// exportOwnedHardware lists the nodes and components linked to an inventory item.
func exportOwnedHardware(build models.Build) []byte {
	rows := [][]string{{"item", "category", "model", "inventory_item", "quantity", "source"}}
	row := func(name, category string, details map[string]any, source string) []string {
		return []string{
			name, category, detailString(details, "model"),
			defaultString(detailString(details, inventory.DetailLabel), detailString(details, inventory.DetailItemID)),
			defaultString(detailString(details, inventory.DetailQuantity), "1"), source,
		}
	}
	for _, node := range build.Nodes {
		details, _ := detailsMap(node.Details)
		if ownedItem(details) {
			rows = append(rows, row(node.Name, node.Type, details, "topology"))
		}
		for _, component := range node.InternalComponents {
			componentDetails, _ := detailsMap(component.Details)
			if ownedItem(componentDetails) {
				rows = append(rows, row(component.Name, component.Type, componentDetails, node.Name))
			}
		}
	}
	return encodeSafeCSV(rows)
}

func shoppingRow(name, category string, details map[string]any, source string) []string {
	return []string{
		name, category, detailString(details, "model"), "1",
		detailString(details, "price_est"), defaultString(detailString(details, "currency"), "USD"), source,
	}
}

func exportChecklist(build models.Build) string {
	var output strings.Builder
	output.WriteString(`# Implementation checklist

## Validate
- [ ] Resolve every warning in manifest.json
- [ ] Verify port labels and static IP assignments

## Stage hardware
- [ ] Label devices and cables
- [ ] Verify rack placement and UPS capacity

## Configure network
`)
	for _, node := range build.Nodes {
		if node.IP != "" {
			output.WriteString(fmt.Sprintf("- [ ] Configure %s (%s) at %s\n", oneLine(node.Name), node.Type, node.IP))
		}
	}
	output.WriteString(`
## Deploy and verify
- [ ] Copy each deployment/<host>/.env.example to .env and fill in its empty values
- [ ] Review image tags, volumes, and ports
- [ ] Test service health, DNS, gateway, and remote access
- [ ] Test a backup restore
`)
	return output.String()
}

func encodeCSV(rows [][]string) []byte {
	var output bytes.Buffer
	writer := csv.NewWriter(&output)
	_ = writer.WriteAll(rows)
	writer.Flush()
	return output.Bytes()
}

// encodeSafeCSV writes rows of user text for spreadsheets: a cell that starts
// with =, +, - or @ gets a leading ' so it is not run as a formula.
func encodeSafeCSV(rows [][]string) []byte {
	for _, row := range rows {
		for i, cell := range row {
			if cell != "" && strings.ContainsRune("=+-@", rune(cell[0])) {
				row[i] = "'" + cell
			}
		}
	}
	return encodeCSV(rows)
}

func detailString(details map[string]any, key string) string {
	value, exists := details[key]
	if !exists || value == nil {
		return ""
	}
	switch typed := value.(type) {
	case string:
		return typed
	case float64:
		return formatNumber(typed)
	case bool:
		return strconv.FormatBool(typed)
	default:
		encoded, _ := json.Marshal(typed)
		return string(encoded)
	}
}

func formatNumber(value float64) string {
	return strconv.FormatFloat(value, 'f', -1, 64)
}

func sanitizeExportName(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			return r
		}
		return '-'
	}, value)
	value = strings.Trim(value, "-")
	if value == "" {
		return "homelab"
	}
	return value
}
