package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrBuildNotFound = errors.New("build not found")
var ErrBuildRevisionConflict = errors.New("build revision conflict")

type BuildService struct {
	db *gorm.DB
}

var ErrInvalidEdgeReferences = errors.New("invalid edge references")
var ErrInvalidTopology = errors.New("invalid topology")

func NewBuildService(db *gorm.DB) *BuildService {
	return &BuildService{db: db}
}

func (s *BuildService) Create(userID uuid.UUID, input SyncGraphInput) (*models.Build, error) {
	if err := validateBuildSettings(input.Settings); err != nil {
		return nil, err
	}
	if err := validateGraphNames(input); err != nil {
		return nil, err
	}
	settingsJSON, _ := json.Marshal(input.Settings)

	build := &models.Build{
		UserID:    userID,
		Name:      input.Name,
		Thumbnail: input.Thumbnail,
		Settings:  settingsJSON,
	}
	if err := applyKindAndPlan(build, input); err != nil {
		return nil, err
	}

	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(build).Error; err != nil {
			return err
		}
		_, err := s.syncGraph(tx, build.ID, input, nil)
		return err
	})

	if err != nil {
		return nil, err
	}

	return s.GetByID(build.ID)
}

// Rename updates only build metadata and never rewrites topology rows.
func (s *BuildService) Rename(buildID, userID uuid.UUID, name string, revision uint64) (*models.Build, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("build name is required")
	}
	if hasControlChars(name) {
		return nil, fmt.Errorf("%w: the project name contains a control character", ErrInvalidTopology)
	}
	err := s.db.Transaction(func(tx *gorm.DB) error {
		var build models.Build
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&build, "id = ?", buildID).Error; err != nil {
			return err
		}
		if build.UserID != userID {
			return errors.New("unauthorized")
		}
		if revision != build.Revision {
			return fmt.Errorf("%w: expected %d, received %d", ErrBuildRevisionConflict, build.Revision, revision)
		}
		build.Name = name
		build.Revision++
		return tx.Save(&build).Error
	})
	if err != nil {
		return nil, err
	}
	return s.GetByID(buildID)
}

// UpdateAndCalculate commits the submitted graph and its calculated addresses as
// one revision. The row lock serializes concurrent writers for the same build.
func (s *BuildService) UpdateAndCalculate(buildID, userID uuid.UUID, input SyncGraphInput, ipService *IPService) (*models.Build, error) {
	err := s.db.Transaction(func(tx *gorm.DB) error {
		return s.SaveAndCalculateTx(tx, buildID, userID, input, ipService)
	})
	if err != nil {
		return nil, err
	}
	return s.GetByID(buildID)
}

// SaveAndCalculateTx writes the graph and its calculated addresses inside an
// already open transaction, so callers can commit it or roll it back as a unit.
func (s *BuildService) SaveAndCalculateTx(tx *gorm.DB, buildID, userID uuid.UUID, input SyncGraphInput, ipService *IPService) error {
	var build models.Build
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&build, "id = ?", buildID).Error; err != nil {
		return err
	}
	if build.UserID != userID {
		return errors.New("unauthorized")
	}
	return s.saveRevisionTx(tx, &build, input, ipService, nil)
}

// SaveSnapshotTx is SaveAndCalculateTx for a graph that was stored before: a
// version being restored or a gallery entry being forked. The rack overlaps
// the snapshot itself holds are kept, as a save keeps those of the build.
func (s *BuildService) SaveSnapshotTx(tx *gorm.DB, buildID, userID uuid.UUID, input SyncGraphInput, ipService *IPService) error {
	var build models.Build
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&build, "id = ?", buildID).Error; err != nil {
		return err
	}
	if build.UserID != userID {
		return errors.New("unauthorized")
	}
	return s.saveRevisionTx(tx, &build, input, ipService, rackClashKeys(input.Nodes))
}

// saveRevisionTx writes the next revision of a locked build: its metadata, its
// graph and the addresses calculated for it.
// tolerated lists rack clash pairs the graph may hold besides those of the
// build as stored.
func (s *BuildService) saveRevisionTx(tx *gorm.DB, build *models.Build, input SyncGraphInput, ipService *IPService, tolerated map[string]bool) error {
	if input.Revision != build.Revision {
		return fmt.Errorf("%w: expected %d, received %d", ErrBuildRevisionConflict, build.Revision, input.Revision)
	}
	if err := validateBuildSettings(input.Settings); err != nil {
		return err
	}
	if err := validateGraphNames(input); err != nil {
		return err
	}
	// The build as it was before this save, at most every few minutes.
	if err := s.maybeCheckpointTx(tx, build.ID); err != nil {
		return err
	}

	settingsJSON, _ := json.Marshal(input.Settings)
	build.Name = input.Name
	build.Settings = settingsJSON
	build.Revision++
	if input.Thumbnail != "" {
		build.Thumbnail = input.Thumbnail
	}
	if err := applyKindAndPlan(build, input); err != nil {
		return err
	}
	if err := tx.Save(build).Error; err != nil {
		return err
	}
	componentDraw, err := s.syncGraph(tx, build.ID, input, tolerated)
	if err != nil {
		return err
	}
	nodes, edges, err := ipService.WithDB(tx).calculateNetwork(build.ID)
	if err != nil {
		return err
	}
	return writeLoads(tx, nodes, edges, componentDraw)
}

// applyKindAndPlan copies the build kind and the gaming plan from a save onto
// the build row. Both are optional in the DTO: an empty kind and a nil plan
// leave the stored values alone, so a client that does not know about them
// cannot wipe them.
func applyKindAndPlan(build *models.Build, input SyncGraphInput) error {
	if input.Kind != "" {
		kind, err := gaming.ParseKind(input.Kind)
		if err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
		build.Kind = string(kind)
	}
	if input.GamingPlan != nil {
		plan, err := input.GamingPlan.Normalize()
		if err != nil {
			return fmt.Errorf("%w: gaming plan: %v", ErrInvalidTopology, err)
		}
		planJSON, err := json.Marshal(plan)
		if err != nil {
			return err
		}
		build.GamingPlan = planJSON
	}
	return nil
}

var proxmoxNodeNamePattern = regexp.MustCompile(`^[A-Za-z0-9.-]{1,63}$`)

// validateProxmoxNodeNames keeps details.proxmox_node a host name: it is written
// into generated files (OpenTofu, import ids) as it is.
func validateProxmoxNodeNames(nodes []NodeDTO) error {
	for _, node := range nodes {
		raw, present := node.Details[DetailProxmoxNode]
		if !present || raw == nil {
			continue
		}
		if name, ok := raw.(string); !ok || (name != "" && !proxmoxNodeNamePattern.MatchString(name)) {
			return fmt.Errorf("%w: %s: the Proxmox node name may hold only letters, digits, - and . (at most 63)", ErrInvalidTopology, oneLine(node.Name))
		}
	}
	return nil
}

// syncGraph replaces the stored graph of a build with input. It returns the
// summed power draw of each node's internal components.
func (s *BuildService) syncGraph(tx *gorm.DB, buildID uuid.UUID, input SyncGraphInput, tolerated map[string]bool) (map[uuid.UUID]float64, error) {
	if err := validateVirtualNetworks(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateWiringDetails(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateHostInterfaces(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateStoragePools(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateProxmoxNodeNames(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateAddressSettings(input.Nodes); err != nil {
		return nil, err
	}
	if err := validateEdgeEndpoints(input.Nodes, input.Edges); err != nil {
		return nil, err
	}
	allowedClashes, err := storedRackClashKeys(tx, buildID)
	if err != nil {
		return nil, err
	}
	for key := range tolerated {
		allowedClashes[key] = true
	}
	if err := validateRacks(input.Nodes, allowedClashes); err != nil {
		return nil, err
	}

	// 1. Delete existing nodes/edges/services (cleanup)
	if err := deleteGraph(tx, buildID); err != nil {
		return nil, err
	}

	idMap := make(map[string]uuid.UUID)
	for _, n := range input.Nodes {
		if parsed, err := uuid.Parse(n.ID); err == nil {
			idMap[n.ID] = parsed
		} else {
			idMap[n.ID] = uuid.New()
		}
	}

	// Rows are written in a few statements instead of one per row. Each row
	// gets its own creation time, one microsecond apart in input order: the
	// topology is read back in that order (loadTopology), and the addresses
	// depend on it.
	clock := newRowClock()
	nodes := make([]models.Node, 0, len(input.Nodes))
	var guests []models.VirtualMachine
	var components []models.NodeComponent
	for _, n := range input.Nodes {
		uid := idMap[n.ID]
		if n.Details == nil {
			n.Details = make(map[string]any)
		}
		if n.SubnetMask != "" {
			n.Details["subnet_mask"] = n.SubnetMask
		}
		if n.Gateway != "" {
			n.Details["gateway"] = n.Gateway
		}
		detailsJSON, _ := json.Marshal(n.Details)

		node := models.Node{
			ID:         uid,
			BuildID:    buildID,
			Type:       n.Type,
			Name:       n.Name,
			X:          n.X,
			Y:          n.Y,
			PowerDraw:  n.PowerDraw,
			IP:         n.IP,
			MacAddress: n.MacAddress,
			Details:    detailsJSON,
			CreatedAt:  clock.next(),
		}
		node.UpdatedAt = node.CreatedAt
		if n.ParentID != nil && *n.ParentID != "" {
			if parentID, ok := idMap[*n.ParentID]; ok {
				node.ParentID = &parentID
			}
		}
		nodes = append(nodes, node)

		for _, vm := range n.VMs {
			vmUID := uuid.New()
			if parsed, err := uuid.Parse(vm.ID); err == nil {
				vmUID = parsed
			}
			vmDetails, _ := json.Marshal(vm.Details)
			guest := models.VirtualMachine{
				ID:         vmUID,
				NodeID:     uid,
				Name:       vm.Name,
				Type:       vm.Type,
				IP:         vm.IP,
				MacAddress: vm.MacAddress,
				OS:         vm.OS,
				CPUCores:   vm.CPUCores,
				RAMMB:      vm.RAMMB,
				Status:     vm.Status,
				Details:    vmDetails,
				CreatedAt:  clock.next(),
			}
			guest.UpdatedAt = guest.CreatedAt
			guests = append(guests, guest)
		}

		for _, comp := range n.InternalComponents {
			compUID := uuid.New()
			if parsed, err := uuid.Parse(comp.ID); err == nil {
				compUID = parsed
			}
			compDetailsJSON, _ := json.Marshal(comp.Details)
			component := models.NodeComponent{
				ID:        compUID,
				NodeID:    uid,
				Type:      comp.Type,
				Name:      comp.Name,
				PowerDraw: comp.PowerDraw,
				Details:   compDetailsJSON,
				CreatedAt: clock.next(),
			}
			component.UpdatedAt = component.CreatedAt
			components = append(components, component)
		}
	}

	edges := make([]models.Edge, 0, len(input.Edges))
	for _, le := range input.Edges {
		sourceUUID, ok1 := idMap[le.Source]
		targetUUID, ok2 := idMap[le.Target]
		if !ok1 || !ok2 {
			continue
		}
		edge := models.Edge{
			ID:               uuid.New(),
			BuildID:          buildID,
			SourceNodeID:     sourceUUID,
			SourceHandle:     le.SourceHandle,
			TargetNodeID:     targetUUID,
			TargetHandle:     le.TargetHandle,
			Type:             defaultString(le.Type, "ethernet"),
			Speed:            le.Speed,
			Subnet:           le.Subnet,
			WirelessStandard: le.WirelessStandard,
			Direction:        defaultString(le.Direction, "auto"),
			Bends:            le.Bends,
			CreatedAt:        clock.next(),
		}
		edges = append(edges, edge)
	}

	var instances []models.ServiceInstance
	for _, ls := range input.Services {
		catalogID, err := uuid.Parse(ls.ID)
		if err != nil {
			continue
		}
		instances = append(instances, models.ServiceInstance{
			BuildID:          buildID,
			CatalogServiceID: catalogID,
			Name:             ls.Name,
			Status:           "stopped",
		})
	}

	// Rack children point at their rack in the same statement, which Postgres
	// checks once the statement ends; the node batch is large enough for any
	// build the canvas can hold.
	insert := tx.Omit(clause.Associations)
	if len(nodes) > 0 {
		if err := insert.CreateInBatches(nodes, nodeInsertBatch).Error; err != nil {
			return nil, err
		}
	}
	if len(guests) > 0 {
		if err := insert.CreateInBatches(guests, rowInsertBatch).Error; err != nil {
			return nil, err
		}
	}
	if len(components) > 0 {
		if err := insert.CreateInBatches(components, rowInsertBatch).Error; err != nil {
			return nil, err
		}
	}
	if len(edges) > 0 {
		if err := insert.CreateInBatches(edges, rowInsertBatch).Error; err != nil {
			return nil, err
		}
	}
	if len(instances) > 0 {
		if err := insert.CreateInBatches(instances, rowInsertBatch).Error; err != nil {
			return nil, err
		}
	}
	componentDraw := make(map[uuid.UUID]float64, len(components))
	for _, component := range components {
		componentDraw[component.NodeID] += component.PowerDraw
	}
	return componentDraw, nil
}

const (
	// nodeInsertBatch keeps every node of a build in one INSERT (about 13
	// parameters a row, under Postgres' 65535).
	nodeInsertBatch = 4000
	rowInsertBatch  = 2000
)

// rowClock hands out strictly increasing creation times, a microsecond
// apart: the resolution Postgres keeps.
type rowClock struct{ at time.Time }

func newRowClock() *rowClock { return &rowClock{at: time.Now().Truncate(time.Microsecond)} }

func (c *rowClock) next() time.Time {
	c.at = c.at.Add(time.Microsecond)
	return c.at
}

// deleteGraph removes every topology row of a build, children first, so it
// works whether or not the foreign keys cascade.
func deleteGraph(tx *gorm.DB, buildID uuid.UUID) error {
	if err := tx.Where("build_id = ?", buildID).Delete(&models.Edge{}).Error; err != nil {
		return err
	}
	if err := tx.Where("build_id = ?", buildID).Delete(&models.ServiceInstance{}).Error; err != nil {
		return err
	}
	if err := tx.Where("node_id IN (?)", tx.Model(&models.Node{}).Select("id").Where("build_id = ?", buildID)).Delete(&models.VirtualMachine{}).Error; err != nil {
		return err
	}
	if err := tx.Where("node_id IN (?)", tx.Model(&models.Node{}).Select("id").Where("build_id = ?", buildID)).Delete(&models.NodeComponent{}).Error; err != nil {
		return err
	}
	return tx.Where("build_id = ?", buildID).Delete(&models.Node{}).Error
}

func validateEdgeEndpoints(nodes []NodeDTO, edges []EdgeDTO) error {
	nodesByID := make(map[string]NodeDTO, len(nodes))
	issues := make([]string, 0)
	knownNodeTypes := map[string]bool{
		"router": true, "switch": true, "access_point": true, "modem": true, "firewall": true,
		"server": true, "server_v2": true, "vps": true, "pc": true, "minipc": true,
		"sbc": true, "nas": true, "iot": true, "ups": true, "pdu": true, "power_outlet": true, "rack": true,
		"disk": true, "gpu": true, "cpu": true, "hba": true, "pcie": true,
		nodeTypeConsole: true, nodeTypeLANTable: true, nodeTypeDevice: true, nodeTypeInternet: true,
	}
	vmIDs := make(map[string]struct{})
	// A message names a device as the user sees it; the id stands in only for
	// a device without a name.
	nameOf := func(id string) string {
		if node, ok := nodesByID[id]; ok && strings.TrimSpace(node.Name) != "" {
			return node.Name
		}
		return id
	}
	for _, node := range nodes {
		if strings.TrimSpace(node.ID) == "" {
			issues = append(issues, "node has an empty id")
			continue
		}
		if _, exists := nodesByID[node.ID]; exists {
			issues = append(issues, fmt.Sprintf("duplicate node id %q", node.ID))
			continue
		}
		nodesByID[node.ID] = node
		if !knownNodeTypes[node.Type] {
			issues = append(issues, fmt.Sprintf("%s has unsupported type %q", nameOf(node.ID), node.Type))
		}
		if len(node.VMs) > 0 && !guestHostNodeTypes[node.Type] {
			issues = append(issues, fmt.Sprintf("%s: %s nodes cannot host virtual machines or services", nameOf(node.ID), node.Type))
		}
		issues = append(issues, gamingNodeIssues(node)...)
		for _, vm := range node.VMs {
			if strings.TrimSpace(vm.ID) == "" {
				issues = append(issues, fmt.Sprintf("service on %s has an empty id", nameOf(node.ID)))
				continue
			}
			if _, exists := vmIDs[vm.ID]; exists {
				issues = append(issues, fmt.Sprintf("duplicate virtual machine id %q", vm.ID))
			} else {
				vmIDs[vm.ID] = struct{}{}
			}
		}
	}

	internetNodes := 0
	for _, node := range nodes {
		if node.Type == nodeTypeInternet {
			internetNodes++
		}
	}
	if internetNodes > 1 {
		issues = append(issues, "a build has at most one Internet node")
	}

	for _, node := range nodes {
		if node.ParentID == nil || *node.ParentID == "" {
			continue
		}
		if *node.ParentID == node.ID {
			issues = append(issues, fmt.Sprintf("%s cannot contain itself", nameOf(node.ID)))
			continue
		}
		parent, exists := nodesByID[*node.ParentID]
		if !exists {
			issues = append(issues, fmt.Sprintf("%s references missing parent %s", nameOf(node.ID), *node.ParentID))
			continue
		}
		if parent.Type != "rack" {
			issues = append(issues, fmt.Sprintf("%s can only be placed inside a rack", nameOf(node.ID)))
		}
		if node.Type == "rack" {
			issues = append(issues, fmt.Sprintf("rack %s cannot be nested", nameOf(node.ID)))
		}
		if floorNodeTypes[node.Type] {
			issues = append(issues, fmt.Sprintf("%s: %s nodes cannot be mounted in a rack", nameOf(node.ID), node.Type))
		}
	}

	allowedEdgeTypes := map[string]bool{"": true, "ethernet": true, "wireless": true, "vpn": true, wiring.EdgeTypePower: true}
	connectsFreely := map[string]bool{
		"router": true, "switch": true, "modem": true, "firewall": true,
		"server_v2": true, "vps": true, "iot": true, nodeTypeInternet: true,
	}
	nestedOnly := map[string]bool{"disk": true, "gpu": true, "cpu": true, "hba": true, "pcie": true, "rack": true}
	seenPairs := make(map[string]struct{}, len(edges))
	usedPorts := make(map[string]struct{})
	tableUplinks := make(map[string]int)
	missingRefs := make([]string, 0)

	for _, edge := range edges {
		source, hasSource := nodesByID[edge.Source]
		target, hasTarget := nodesByID[edge.Target]
		if !hasSource || !hasTarget {
			missing := "source"
			if hasSource {
				missing = "target"
			} else if !hasTarget {
				missing = "source and target"
			}
			missingRefs = append(missingRefs, fmt.Sprintf("%s->%s (missing %s)", edge.Source, edge.Target, missing))
			continue
		}
		if edge.Source == edge.Target {
			issues = append(issues, fmt.Sprintf("self connection on %s", nameOf(edge.Source)))
			continue
		}
		if len(edge.Bends) > maxCableBends {
			issues = append(issues, fmt.Sprintf("%s->%s has more than %d bends", nameOf(edge.Source), nameOf(edge.Target), maxCableBends))
		}
		if !allowedEdgeTypes[edge.Type] {
			issues = append(issues, fmt.Sprintf("%s->%s uses unsupported connection type %q", nameOf(edge.Source), nameOf(edge.Target), edge.Type))
		}

		if edge.Type == wiring.EdgeTypePower {
			if !wiring.IsPowerSource(source.Type) || wiring.PowerHandleIndex(edge.SourceHandle, wiring.PowerOutPrefix) < 0 ||
				wiring.PowerHandleIndex(edge.SourceHandle, wiring.PowerOutPrefix) >= wiring.PowerOutputCount(source.Type, source.Details) {
				issues = append(issues, fmt.Sprintf("%s->%s: a power cable starts at a socket (pwr-out-N) of a UPS, PDU or power outlet", nameOf(edge.Source), nameOf(edge.Target)))
			}
			if index := wiring.PowerHandleIndex(edge.TargetHandle, wiring.PowerInPrefix); index < 0 || index >= wiring.PowerInputCount(target.Type, target.Details) {
				issues = append(issues, fmt.Sprintf("%s has no power input %q", nameOf(edge.Target), edge.TargetHandle))
			}
			for _, endpoint := range []struct{ nodeID, handle string }{{edge.Source, edge.SourceHandle}, {edge.Target, edge.TargetHandle}} {
				port := endpoint.nodeID + "\x00" + endpoint.handle
				if _, used := usedPorts[port]; used {
					issues = append(issues, fmt.Sprintf("port %s on %s is used more than once", endpoint.handle, nameOf(endpoint.nodeID)))
				} else {
					usedPorts[port] = struct{}{}
				}
			}
			continue
		}
		if strings.HasPrefix(edge.SourceHandle, "pwr-") || strings.HasPrefix(edge.TargetHandle, "pwr-") {
			issues = append(issues, fmt.Sprintf("%s->%s plugs a network cable into a power port", nameOf(edge.Source), nameOf(edge.Target)))
		}
		for _, endpoint := range []NodeDTO{source, target} {
			if wiring.IsPowerSource(endpoint.Type) {
				issues = append(issues, fmt.Sprintf("%s is a %s and has no network port", nameOf(endpoint.ID), endpoint.Type))
			}
		}

		for _, endpoint := range []struct {
			node   NodeDTO
			handle string
		}{{source, edge.SourceHandle}, {target, edge.TargetHandle}} {
			if isSecondaryHandle(endpoint.handle) && !handleExists(endpoint.node, endpoint.handle) {
				issues = append(issues, fmt.Sprintf("port %s does not exist on %s", endpoint.handle, nameOf(endpoint.node.ID)))
			}
		}

		left, right := edge.Source, edge.Target
		if right < left {
			left, right = right, left
		}
		// A host's extra interface may run a second cable to the same device.
		pair := left + "\x00" + right + "\x00" + secondaryHandle(edge)
		if _, duplicate := seenPairs[pair]; duplicate {
			issues = append(issues, fmt.Sprintf("duplicate connection between %s and %s", nameOf(left), nameOf(right)))
		} else {
			seenPairs[pair] = struct{}{}
		}

		isLogical := edge.Type == "vpn"
		// A client on an access point's Wi-Fi: no cable, and the access point's
		// port stays free for its uplink.
		isWifiClient := isWifiAssociation(source.Type, target.Type)
		if nestedOnly[source.Type] || nestedOnly[target.Type] {
			issues = append(issues, fmt.Sprintf("%s->%s connects a nested-only component", nameOf(edge.Source), nameOf(edge.Target)))
		}
		if issue := internetLinkIssue(source, target, edge.Type); issue != "" {
			issues = append(issues, issue)
		}
		if !isWifiClient && !connectsFreely[source.Type] && !connectsFreely[target.Type] {
			issues = append(issues, fmt.Sprintf("%s and %s must connect through a router, switch, firewall, modem, or gateway", nameOf(edge.Source), nameOf(edge.Target)))
		}
		if isWifiClient && edge.Type != "wireless" {
			issues = append(issues, fmt.Sprintf("%s->%s joins an access point and must be a wireless connection", nameOf(edge.Source), nameOf(edge.Target)))
		}
		for _, endpoint := range []NodeDTO{source, target} {
			if endpoint.Type != nodeTypeLANTable {
				continue
			}
			if edge.Type == "wireless" || edge.Type == "vpn" {
				issues = append(issues, fmt.Sprintf("LAN table %s needs a cabled uplink", nameOf(endpoint.ID)))
			}
			tableUplinks[endpoint.ID]++
			if tableUplinks[endpoint.ID] == 2 {
				issues = append(issues, fmt.Sprintf("LAN table %s has more than one uplink", nameOf(endpoint.ID)))
			}
		}
		if edge.Type == "wireless" && source.Type != "access_point" && target.Type != "access_point" && source.Type != "iot" && target.Type != "iot" {
			issues = append(issues, fmt.Sprintf("wireless connection %s->%s requires an access point or IoT endpoint", nameOf(edge.Source), nameOf(edge.Target)))
		}

		if !isLogical {
			for _, endpoint := range []struct{ nodeID, handle string }{{edge.Source, edge.SourceHandle}, {edge.Target, edge.TargetHandle}} {
				if endpoint.handle == "" {
					continue
				}
				if isWifiClient && nodesByID[endpoint.nodeID].Type == "access_point" {
					continue
				}
				port := endpoint.nodeID + "\x00" + endpoint.handle
				if _, used := usedPorts[port]; used {
					issues = append(issues, fmt.Sprintf("port %s on %s is used more than once", endpoint.handle, nameOf(endpoint.nodeID)))
				} else {
					usedPorts[port] = struct{}{}
				}
			}
		}
	}
	if node := powerLoopNode(edges); node != "" {
		issues = append(issues, fmt.Sprintf("power cables form a loop through %s", nameOf(node)))
	}

	if len(missingRefs) > 0 {
		return fmt.Errorf("%w: %s", ErrInvalidEdgeReferences, summarizeTopologyIssues(missingRefs))
	}
	if len(issues) > 0 {
		return fmt.Errorf("%w: %s", ErrInvalidTopology, summarizeTopologyIssues(issues))
	}
	return nil
}

// powerLoopNode returns a node that power cables lead back into, or "".
func powerLoopNode(edges []EdgeDTO) string {
	next := map[string][]string{}
	var order []string
	for _, edge := range edges {
		if edge.Type != wiring.EdgeTypePower {
			continue
		}
		if _, seen := next[edge.Source]; !seen {
			order = append(order, edge.Source)
		}
		next[edge.Source] = append(next[edge.Source], edge.Target)
	}
	const (
		unvisited = iota
		active
		done
	)
	state := map[string]int{}
	var visit func(id string) string
	visit = func(id string) string {
		state[id] = active
		for _, n := range next[id] {
			switch state[n] {
			case active:
				return n
			case unvisited:
				if found := visit(n); found != "" {
					return found
				}
			}
		}
		state[id] = done
		return ""
	}
	for _, id := range order {
		if state[id] == unvisited {
			if found := visit(id); found != "" {
				return found
			}
		}
	}
	return ""
}

func summarizeTopologyIssues(issues []string) string {
	const maxExamples = 5
	shown := issues
	if len(shown) > maxExamples {
		shown = shown[:maxExamples]
	}
	summary := strings.Join(shown, "; ")
	if len(issues) > len(shown) {
		summary += fmt.Sprintf("; ... +%d more", len(issues)-len(shown))
	}
	return summary
}

// byCreation orders rows as they were written: syncGraph gives each row its
// own creation time, in input order.
func byCreation(db *gorm.DB) *gorm.DB { return db.Order("created_at, id") }

// byEndpoints orders edges as loadTopology does: edge ids change on every
// save, their endpoints do not.
func byEndpoints(db *gorm.DB) *gorm.DB { return db.Order("created_at, source_node_id, target_node_id") }

// preloadGraph preloads a build's graph in a stable order, the order of
// loadTopology: nodes, guests, components and service instances as written,
// edges by creation time and endpoints. Every reader that answers the API or
// feeds the generators uses it, so equal graphs give equal output.
func preloadGraph(db *gorm.DB, serviceInstances bool) *gorm.DB {
	db = db.Preload("Nodes", byCreation).
		Preload("Nodes.VirtualMachines", byCreation).
		Preload("Nodes.InternalComponents", byCreation).
		Preload("Edges", byEndpoints)
	if serviceInstances {
		db = db.Preload("Nodes.ServiceInstances", byCreation)
	}
	return db
}

func (s *BuildService) GetByID(buildID uuid.UUID) (*models.Build, error) {
	var build models.Build
	if err := preloadGraph(s.db.Preload("User"), true).
		First(&build, "id = ?", buildID).Error; err != nil {
		return nil, err
	}

	var totalPower float64
	for _, n := range build.Nodes {
		totalPower += n.PowerDraw
		for _, comp := range n.InternalComponents {
			totalPower += comp.PowerDraw
		}
	}
	build.TotalPower = totalPower

	return &build, nil
}

type SyncGraphInput struct {
	Name      string         `json:"name" binding:"required"`
	Thumbnail string         `json:"thumbnail"`
	Settings  map[string]any `json:"settings"`
	Revision  uint64         `json:"revision"`
	Nodes     []NodeDTO      `json:"nodes"`
	Edges     []EdgeDTO      `json:"edges"`
	Services  []ServiceDTO   `json:"services"`
	// Kind and GamingPlan are optional: "" and nil keep what the build has.
	Kind       string       `json:"kind,omitempty"`
	GamingPlan *gaming.Plan `json:"gaming_plan,omitempty"`
}

type NodeDTO struct {
	ID                 string         `json:"id"`
	Type               string         `json:"type"`
	Name               string         `json:"name"`
	X                  float64        `json:"x"`
	Y                  float64        `json:"y"`
	PowerDraw          float64        `json:"power_draw"`
	IP                 string         `json:"ip"`
	MacAddress         string         `json:"mac_address"`
	SubnetMask         string         `json:"subnet_mask,omitempty"`
	Gateway            string         `json:"gateway,omitempty"`
	Details            map[string]any `json:"details"`
	VMs                []VMDTO        `json:"vms"`
	InternalComponents []ComponentDTO `json:"internal_components"`
	ParentID           *string        `json:"parent_id,omitempty"`
}

type ComponentDTO struct {
	ID        string         `json:"id"`
	Type      string         `json:"type"`
	Name      string         `json:"name"`
	PowerDraw float64        `json:"power_draw"`
	Details   map[string]any `json:"details"`
}

type VMDTO struct {
	ID         string         `json:"id"`
	Name       string         `json:"name"`
	Type       string         `json:"type"`
	IP         string         `json:"ip"`
	MacAddress string         `json:"mac_address"`
	OS         string         `json:"os"`
	CPUCores   float64        `json:"cpu_cores"`
	RAMMB      int            `json:"ram_mb"`
	Status     string         `json:"status"`
	Details    map[string]any `json:"details"`
}

type ServiceDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// maxCableBends is more corners than a cable gets by hand (MAX_BENDS in the canvas's lib/cables/bends.ts).
const maxCableBends = 16

type EdgeDTO struct {
	Source           string `json:"source"`
	SourceHandle     string `json:"source_handle"`
	Target           string `json:"target"`
	TargetHandle     string `json:"target_handle"`
	Type             string `json:"type"`
	Speed            string `json:"speed"`
	Subnet           string `json:"subnet"`
	WirelessStandard string `json:"wireless_standard"`
	Direction        string `json:"direction"`
	// Corners set by hand on the canvas. Drawing data: no rule reads them, and no LLM sets them.
	Bends []models.CableBend `json:"bends,omitempty"`
}

func defaultString(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// ShareBuild enables public sharing for a build and returns the share token.
func (s *BuildService) ShareBuild(buildID uuid.UUID, userID uuid.UUID) (*models.Build, error) {
	return s.updateSharing(buildID, userID, func(build *models.Build) map[string]any {
		fields := map[string]any{"is_shared": true}
		if build.ShareToken == nil || *build.ShareToken == "" {
			fields["share_token"] = uuid.New().String()
		}
		return fields
	})
}

// UnshareBuild disables public sharing for a build.
func (s *BuildService) UnshareBuild(buildID uuid.UUID, userID uuid.UUID) (*models.Build, error) {
	return s.updateSharing(buildID, userID, func(*models.Build) map[string]any {
		return map[string]any{"is_shared": false}
	})
}

// SetShareEditable sets whether collaborators with the share link can edit the build.
func (s *BuildService) SetShareEditable(buildID uuid.UUID, userID uuid.UUID, editable bool) (*models.Build, error) {
	return s.updateSharing(buildID, userID, func(*models.Build) map[string]any {
		return map[string]any{"shared_editable": editable}
	})
}

// updateSharing writes only the sharing columns of a build its owner asked to
// change, so it cannot undo a topology save that commits in between.
func (s *BuildService) updateSharing(buildID, userID uuid.UUID, fields func(*models.Build) map[string]any) (*models.Build, error) {
	var build models.Build
	if err := s.db.First(&build, "id = ?", buildID).Error; err != nil {
		return nil, ErrBuildNotFound
	}
	if build.UserID != userID {
		return nil, errors.New("unauthorized")
	}
	if err := s.db.Model(&build).Updates(fields(&build)).Error; err != nil {
		return nil, err
	}
	return s.GetByID(buildID)
}

// UpdateByShareToken atomically saves and calculates a shared editable topology.
func (s *BuildService) UpdateByShareToken(token string, input SyncGraphInput, ipService *IPService) (*models.Build, error) {
	var buildID uuid.UUID
	err := s.db.Transaction(func(tx *gorm.DB) error {
		var build models.Build
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("share_token = ? AND is_shared = true AND shared_editable = true", token).First(&build).Error; err != nil {
			return ErrBuildNotFound
		}
		// A save through a share link never changes the kind or the plan.
		input.Kind, input.GamingPlan = "", nil
		if err := s.saveRevisionTx(tx, &build, input, ipService, nil); err != nil {
			return err
		}
		buildID = build.ID
		return nil
	})
	if err != nil {
		return nil, err
	}
	saved, err := s.GetByID(buildID)
	if err != nil {
		return nil, err
	}
	return asSharedView(saved)
}

// GetByShareToken fetches a publicly shared build by its token.
func (s *BuildService) GetByShareToken(token string) (*models.Build, error) {
	var build models.Build
	if err := s.db.Where("share_token = ? AND is_shared = true", token).First(&build).Error; err != nil {
		return nil, ErrBuildNotFound
	}
	shared, err := s.GetByID(build.ID)
	if err != nil {
		return nil, err
	}
	return asSharedView(shared)
}

// asSharedView is a build as someone holding its share link gets it, on a read
// and in the answer to a save. The address friends connect to is the home
// address of the owner, so it is left out, and so is the owner's id. Only the
// copy in memory changes.
func asSharedView(build *models.Build) (*models.Build, error) {
	build.UserID = uuid.Nil
	plan, err := gaming.ParsePlan(build.GamingPlan)
	if err != nil {
		return nil, err
	}
	if plan.Uplink.PublicHost != "" {
		plan.Uplink.PublicHost = ""
		if build.GamingPlan, err = json.Marshal(plan); err != nil {
			return nil, err
		}
	}
	return build, nil
}

func (s *BuildService) ListByUser(userID uuid.UUID) ([]models.Build, error) {
	var builds []models.Build
	// Nodes and edges are enough to draw each build in miniature; guests are not listed.
	if err := s.db.Preload("Nodes", byCreation).Preload("Edges", byEndpoints).Where("user_id = ?", userID).Order("updated_at desc").Find(&builds).Error; err != nil {
		return nil, err
	}
	return builds, nil
}

func (s *BuildService) Delete(buildID uuid.UUID, userID uuid.UUID) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		var owned int64
		if err := tx.Model(&models.Build{}).Where("id = ? AND user_id = ?", buildID, userID).Count(&owned).Error; err != nil {
			return err
		}
		if owned == 0 {
			return errors.New("build not found or unauthorized")
		}
		// The nodes foreign key does not cascade, so clear the topology first.
		if err := deleteGraph(tx, buildID); err != nil {
			return err
		}
		// Its gallery entry goes too: nothing stays published that the owner
		// can no longer withdraw.
		if err := tx.Where("build_id = ?", buildID).Delete(&models.GalleryEntry{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ? AND user_id = ?", buildID, userID).Delete(&models.Build{}).Error
	})
}

// remapNodeStoragePools points the pools of a copied node at the copied disks.
func remapNodeStoragePools(raw json.RawMessage, ids map[string]string) (json.RawMessage, error) {
	if len(raw) == 0 || !strings.Contains(string(raw), "storage_pools") {
		return raw, nil
	}
	var details map[string]any
	if err := json.Unmarshal(raw, &details); err != nil {
		return nil, err
	}
	remapStoragePoolDisks(details, ids)
	return json.Marshal(details)
}

// remapSettingsIDs points the settings of a copied build at the copied devices:
// the sources and targets of backup jobs, and the networks of settings.ipv6.subnets
// (a network id is a node id, or "<node id>:<handle>" for a port network).
func remapSettingsIDs(raw json.RawMessage, ids map[string]string) (json.RawMessage, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return raw, nil
	}
	var settings map[string]any
	if err := json.Unmarshal(raw, &settings); err != nil {
		return nil, err
	}
	remap := func(id string) string {
		if fresh, ok := ids[id]; ok {
			return fresh
		}
		if node, handle, found := strings.Cut(id, ":"); found {
			if fresh, ok := ids[node]; ok {
				return fresh + ":" + handle
			}
		}
		return id
	}
	if backups, ok := settings["backups"].(map[string]any); ok {
		jobs, _ := backups["jobs"].([]any)
		for _, j := range jobs {
			job, ok := j.(map[string]any)
			if !ok {
				continue
			}
			if sources, ok := job["sources"].([]any); ok {
				for k, source := range sources {
					if id, ok := source.(string); ok {
						sources[k] = remap(id)
					}
				}
			}
			if target, ok := job["target"].(map[string]any); ok {
				if id, ok := target["id"].(string); ok {
					target["id"] = remap(id)
				}
			}
		}
	}
	if traffic, ok := settings["traffic"].(map[string]any); ok {
		rules, _ := traffic["rules"].([]any)
		for _, r := range rules {
			rule, ok := r.(map[string]any)
			if !ok {
				continue
			}
			for _, key := range []string{"from", "to"} {
				if id, ok := rule[key].(string); ok {
					rule[key] = remap(id)
				}
			}
		}
	}
	if ipv6, ok := settings["ipv6"].(map[string]any); ok {
		if subnets, ok := ipv6["subnets"].(map[string]any); ok {
			fresh := make(map[string]any, len(subnets))
			for key, value := range subnets {
				fresh[remap(key)] = value
			}
			ipv6["subnets"] = fresh
		}
	}
	return json.Marshal(settings)
}

func (s *BuildService) Duplicate(buildID uuid.UUID, userID uuid.UUID) (*models.Build, error) {
	build, err := s.GetByID(buildID)
	if err != nil {
		return nil, err
	}

	if build.UserID != userID {
		return nil, errors.New("unauthorized to duplicate this build")
	}

	// Every node, guest and component gets a fresh id up front, so details and
	// settings that point at them can be rewritten.
	idMap := make(map[uuid.UUID]uuid.UUID, len(build.Nodes))
	ids := map[string]string{}
	for _, node := range build.Nodes {
		idMap[node.ID] = uuid.New()
		ids[node.ID.String()] = idMap[node.ID].String()
		for _, vm := range node.VirtualMachines {
			ids[vm.ID.String()] = uuid.NewString()
		}
		for _, comp := range node.InternalComponents {
			ids[comp.ID.String()] = uuid.NewString()
		}
	}
	settings, err := remapSettingsIDs(build.Settings, ids)
	if err != nil {
		return nil, err
	}

	// Create a new independent copy with a new UUID
	newBuild := &models.Build{
		UserID:     userID,
		Name:       build.Name + " (Copy)",
		Kind:       build.Kind,
		GamingPlan: build.GamingPlan,
		Thumbnail:  build.Thumbnail,
		Settings:   settings,
	}

	// Start a transaction to insert the new build and sync its data
	err = s.db.Transaction(func(tx *gorm.DB) error {
		// Insert the new base build row to get its ID
		if err := tx.Create(newBuild).Error; err != nil {
			return err
		}

		for _, node := range build.Nodes {
			newUID := idMap[node.ID]

			newVMs := make([]models.VirtualMachine, len(node.VirtualMachines))
			for i, vm := range node.VirtualMachines {
				newVM := vm
				newVM.ID = uuid.MustParse(ids[vm.ID.String()])
				newVM.NodeID = newUID
				newVMs[i] = newVM
			}
			details, err := remapVirtualNetwork(node.Details, ids)
			if err != nil {
				return err
			}
			if details, err = remapNodeStoragePools(details, ids); err != nil {
				return err
			}

			newNode := models.Node{
				ID:         newUID,
				BuildID:    newBuild.ID,
				Type:       node.Type,
				Name:       node.Name,
				X:          node.X,
				Y:          node.Y,
				PowerDraw:  node.PowerDraw,
				IP:         node.IP,
				MacAddress: node.MacAddress,
				Details:    details,
			}
			// Rack-mounted copies point at the copied rack, not the original one.
			if node.ParentID != nil {
				if parentID, ok := idMap[*node.ParentID]; ok {
					newNode.ParentID = &parentID
				}
			}
			if err := tx.Create(&newNode).Error; err != nil {
				return err
			}

			for i := range newVMs {
				if err := tx.Create(&newVMs[i]).Error; err != nil {
					return err
				}
			}

			for _, comp := range node.InternalComponents {
				newComp := comp
				newComp.ID = uuid.MustParse(ids[comp.ID.String()])
				newComp.NodeID = newUID
				if err := tx.Create(&newComp).Error; err != nil {
					return err
				}
			}

			for _, svc := range node.ServiceInstances {
				newSvc := svc
				newSvc.ID = uuid.New()
				newSvc.BuildID = newBuild.ID
				nodeIDPtr := newUID
				newSvc.NodeID = &nodeIDPtr
				if err := tx.Create(&newSvc).Error; err != nil {
					return err
				}
			}
		}

		for _, edge := range build.Edges {
			sourceUUID, ok1 := idMap[edge.SourceNodeID]
			targetUUID, ok2 := idMap[edge.TargetNodeID]

			if ok1 && ok2 {
				newEdge := models.Edge{
					ID:               uuid.New(),
					BuildID:          newBuild.ID,
					SourceNodeID:     sourceUUID,
					SourceHandle:     edge.SourceHandle,
					TargetNodeID:     targetUUID,
					TargetHandle:     edge.TargetHandle,
					Type:             edge.Type,
					Speed:            edge.Speed,
					Subnet:           edge.Subnet,
					WirelessStandard: edge.WirelessStandard,
					Direction:        edge.Direction,
					Bends:            edge.Bends,
				}
				if err := tx.Create(&newEdge).Error; err != nil {
					return err
				}
			}
		}

		// Backlog service instances belong to no node.
		var globalServices []models.ServiceInstance
		if err := tx.Where("build_id = ? AND node_id IS NULL", buildID).Find(&globalServices).Error; err != nil {
			return err
		}
		for _, svc := range globalServices {
			newSvc := svc
			newSvc.ID = uuid.New()
			newSvc.BuildID = newBuild.ID
			if err := tx.Create(&newSvc).Error; err != nil {
				return err
			}
		}

		return nil
	})

	if err != nil {
		return nil, err
	}

	return s.GetByID(newBuild.ID)
}
