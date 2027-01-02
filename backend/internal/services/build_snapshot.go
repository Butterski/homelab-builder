package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// TopologyPreview is the result of a dry run: the build as it would look after a
// save, with calculated addresses and the IPAM validation report.
type TopologyPreview struct {
	Build      *models.Build
	Validation json.RawMessage
}

// errDryRun rolls a preview transaction back after its result has been read.
var errDryRun = errors.New("dry run rollback")

func (s *BuildService) withDB(db *gorm.DB) *BuildService {
	return &BuildService{db: db}
}

// GetOwned loads a build only when it belongs to userID. Missing and foreign
// builds are indistinguishable to the caller.
func (s *BuildService) GetOwned(buildID, userID uuid.UUID) (*models.Build, error) {
	build, err := s.GetByID(buildID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrBuildNotFound
		}
		return nil, err
	}
	if build.UserID != userID {
		return nil, ErrBuildNotFound
	}
	return build, nil
}

// PreviewTopology saves and calculates input inside a transaction that is always
// rolled back, so nothing it computes is persisted.
func (s *BuildService) PreviewTopology(buildID, userID uuid.UUID, input SyncGraphInput, ipService *IPService) (*TopologyPreview, error) {
	var preview *TopologyPreview
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.SaveAndCalculateTx(tx, buildID, userID, input, ipService); err != nil {
			return err
		}
		build, err := s.withDB(tx).GetByID(buildID)
		if err != nil {
			return err
		}
		validation, err := ipService.WithDB(tx).ValidateNetwork(buildID)
		if err != nil {
			return err
		}
		preview = &TopologyPreview{Build: build, Validation: validation}
		return errDryRun
	})
	if !errors.Is(err, errDryRun) {
		if err == nil {
			err = errors.New("preview transaction committed unexpectedly")
		}
		return nil, err
	}
	return preview, nil
}

// BuildToSyncInput converts a loaded build back into the save DTO. Node, VM and
// component UUIDs are kept, so a round trip through syncGraph preserves them.
func BuildToSyncInput(build *models.Build) (SyncGraphInput, error) {
	input := SyncGraphInput{
		Name:     build.Name,
		Revision: build.Revision,
		Kind:     build.Kind,
		Settings: map[string]any{},
		Nodes:    make([]NodeDTO, 0, len(build.Nodes)),
		Edges:    make([]EdgeDTO, 0, len(build.Edges)),
	}
	plan, err := gaming.ParsePlan(build.GamingPlan)
	if err != nil {
		return input, err
	}
	input.GamingPlan = &plan
	if len(build.Settings) > 0 {
		if err := json.Unmarshal(build.Settings, &input.Settings); err != nil {
			return input, err
		}
		if input.Settings == nil {
			input.Settings = map[string]any{}
		}
	}

	// Preload order is not stable; keep insertion order so saves stay deterministic.
	nodes := append([]models.Node(nil), build.Nodes...)
	sort.SliceStable(nodes, func(i, j int) bool {
		if !nodes[i].CreatedAt.Equal(nodes[j].CreatedAt) {
			return nodes[i].CreatedAt.Before(nodes[j].CreatedAt)
		}
		return nodes[i].ID.String() < nodes[j].ID.String()
	})
	for _, node := range nodes {
		details, err := detailsMap(node.Details)
		if err != nil {
			return input, err
		}
		dto := NodeDTO{
			ID:                 node.ID.String(),
			Type:               node.Type,
			Name:               node.Name,
			X:                  node.X,
			Y:                  node.Y,
			PowerDraw:          node.PowerDraw,
			IP:                 node.IP,
			MacAddress:         node.MacAddress,
			Details:            details,
			VMs:                make([]VMDTO, 0, len(node.VirtualMachines)),
			InternalComponents: make([]ComponentDTO, 0, len(node.InternalComponents)),
		}
		if node.ParentID != nil {
			parent := node.ParentID.String()
			dto.ParentID = &parent
		}

		vms := append([]models.VirtualMachine(nil), node.VirtualMachines...)
		sort.SliceStable(vms, func(i, j int) bool {
			if !vms[i].CreatedAt.Equal(vms[j].CreatedAt) {
				return vms[i].CreatedAt.Before(vms[j].CreatedAt)
			}
			return vms[i].ID.String() < vms[j].ID.String()
		})
		for _, vm := range vms {
			vmDetails, err := detailsMap(vm.Details)
			if err != nil {
				return input, err
			}
			dto.VMs = append(dto.VMs, VMDTO{
				ID:         vm.ID.String(),
				Name:       vm.Name,
				Type:       vm.Type,
				IP:         vm.IP,
				MacAddress: vm.MacAddress,
				OS:         vm.OS,
				CPUCores:   vm.CPUCores,
				RAMMB:      vm.RAMMB,
				Status:     vm.Status,
				Details:    vmDetails,
			})
		}

		components := append([]models.NodeComponent(nil), node.InternalComponents...)
		sort.SliceStable(components, func(i, j int) bool {
			if !components[i].CreatedAt.Equal(components[j].CreatedAt) {
				return components[i].CreatedAt.Before(components[j].CreatedAt)
			}
			return components[i].ID.String() < components[j].ID.String()
		})
		for _, component := range components {
			componentDetails, err := detailsMap(component.Details)
			if err != nil {
				return input, err
			}
			dto.InternalComponents = append(dto.InternalComponents, ComponentDTO{
				ID:        component.ID.String(),
				Type:      component.Type,
				Name:      component.Name,
				PowerDraw: component.PowerDraw,
				Details:   componentDetails,
			})
		}
		input.Nodes = append(input.Nodes, dto)
	}

	edges := append([]models.Edge(nil), build.Edges...)
	sort.SliceStable(edges, func(i, j int) bool {
		if !edges[i].CreatedAt.Equal(edges[j].CreatedAt) {
			return edges[i].CreatedAt.Before(edges[j].CreatedAt)
		}
		return edges[i].ID.String() < edges[j].ID.String()
	})
	for _, edge := range edges {
		input.Edges = append(input.Edges, EdgeDTO{
			Source:           edge.SourceNodeID.String(),
			SourceHandle:     edge.SourceHandle,
			Target:           edge.TargetNodeID.String(),
			TargetHandle:     edge.TargetHandle,
			Type:             edge.Type,
			Speed:            edge.Speed,
			Subnet:           edge.Subnet,
			WirelessStandard: edge.WirelessStandard,
			Direction:        edge.Direction,
			Bends:            edge.Bends,
		})
	}
	return input, nil
}

// SyncInputAsBuild is the inverse of BuildToSyncInput without a database: the
// build input would become when saved, before addresses are calculated.
// Existing devices keep the addresses they have; new ones have none. A cable's
// id is derived from its ends, so it keeps its id from one draft to the next.
func SyncInputAsBuild(base *models.Build, input SyncGraphInput) (*models.Build, error) {
	build := &models.Build{
		ID: base.ID, UserID: base.UserID, Name: input.Name, Kind: input.Kind,
		GamingPlan: base.GamingPlan, Settings: base.Settings, Revision: base.Revision,
		ShareToken: base.ShareToken, IsShared: base.IsShared, SharedEditable: base.SharedEditable,
		CreatedAt: base.CreatedAt, UpdatedAt: base.UpdatedAt,
		Nodes: make([]models.Node, 0, len(input.Nodes)),
		Edges: make([]models.Edge, 0, len(input.Edges)),
	}
	if build.Kind == "" {
		build.Kind = base.Kind
	}
	if input.GamingPlan != nil {
		plan, err := json.Marshal(input.GamingPlan)
		if err != nil {
			return nil, err
		}
		build.GamingPlan = plan
	}
	// Creation times keep the order of the input, which is the order the
	// canvas and a save read the graph in.
	at := func(i int) time.Time { return base.CreatedAt.Add(time.Duration(i) * time.Millisecond) }
	marshalDetails := func(details map[string]any) (json.RawMessage, error) {
		if details == nil {
			return json.RawMessage("{}"), nil
		}
		return json.Marshal(details)
	}

	for i, dto := range input.Nodes {
		id, err := uuid.Parse(dto.ID)
		if err != nil {
			return nil, fmt.Errorf("node %q: invalid id", dto.Name)
		}
		details, err := marshalDetails(dto.Details)
		if err != nil {
			return nil, err
		}
		node := models.Node{
			ID: id, BuildID: base.ID, Type: dto.Type, Name: dto.Name, X: dto.X, Y: dto.Y,
			PowerDraw: dto.PowerDraw, IP: dto.IP, MacAddress: dto.MacAddress, Details: details,
			CreatedAt: at(i), UpdatedAt: at(i),
			VirtualMachines:    make([]models.VirtualMachine, 0, len(dto.VMs)),
			InternalComponents: make([]models.NodeComponent, 0, len(dto.InternalComponents)),
		}
		if dto.ParentID != nil && *dto.ParentID != "" {
			parent, err := uuid.Parse(*dto.ParentID)
			if err != nil {
				return nil, fmt.Errorf("node %q: invalid parent id", dto.Name)
			}
			node.ParentID = &parent
		}
		for j, vm := range dto.VMs {
			vmID, err := uuid.Parse(vm.ID)
			if err != nil {
				return nil, fmt.Errorf("guest %q: invalid id", vm.Name)
			}
			vmDetails, err := marshalDetails(vm.Details)
			if err != nil {
				return nil, err
			}
			node.VirtualMachines = append(node.VirtualMachines, models.VirtualMachine{
				ID: vmID, NodeID: id, Name: vm.Name, Type: vm.Type, IP: vm.IP, MacAddress: vm.MacAddress,
				OS: vm.OS, CPUCores: vm.CPUCores, RAMMB: vm.RAMMB, Status: vm.Status, Details: vmDetails,
				CreatedAt: at(j), UpdatedAt: at(j),
			})
		}
		for j, component := range dto.InternalComponents {
			componentID, err := uuid.Parse(component.ID)
			if err != nil {
				return nil, fmt.Errorf("component %q: invalid id", component.Name)
			}
			componentDetails, err := marshalDetails(component.Details)
			if err != nil {
				return nil, err
			}
			node.InternalComponents = append(node.InternalComponents, models.NodeComponent{
				ID: componentID, NodeID: id, Type: component.Type, Name: component.Name,
				PowerDraw: component.PowerDraw, Details: componentDetails, CreatedAt: at(j), UpdatedAt: at(j),
			})
		}
		build.Nodes = append(build.Nodes, node)
	}

	for i, dto := range input.Edges {
		source, err := uuid.Parse(dto.Source)
		if err != nil {
			return nil, fmt.Errorf("connection %d: invalid source", i)
		}
		target, err := uuid.Parse(dto.Target)
		if err != nil {
			return nil, fmt.Errorf("connection %d: invalid target", i)
		}
		build.Edges = append(build.Edges, models.Edge{
			ID:      uuid.NewSHA1(base.ID, []byte(dto.Source+"|"+dto.SourceHandle+"|"+dto.Target+"|"+dto.TargetHandle)),
			BuildID: base.ID, SourceNodeID: source, SourceHandle: dto.SourceHandle,
			TargetNodeID: target, TargetHandle: dto.TargetHandle,
			Type: defaultString(dto.Type, "ethernet"), Speed: dto.Speed, Subnet: dto.Subnet,
			WirelessStandard: dto.WirelessStandard, Direction: defaultString(dto.Direction, "auto"),
			Bends:     dto.Bends,
			CreatedAt: at(i),
		})
	}
	return build, nil
}

// decodeDetails decodes the details of every node and guest of a loaded
// topology once, into Decoded, for the read-only helpers readNodeDetails and
// readGuestDetails. Code that changes details decodes its own copy (detailsMap).
func decodeDetails(nodes []models.Node) {
	for i := range nodes {
		node := &nodes[i]
		if node.Decoded == nil {
			node.Decoded, _ = detailsMap(node.Details)
		}
		for j := range node.VirtualMachines {
			vm := &node.VirtualMachines[j]
			if vm.Decoded == nil {
				vm.Decoded, _ = detailsMap(vm.Details)
			}
		}
	}
}

// readNodeDetails reads a node's details: the map decodeDetails made, which the
// caller must not change, else a fresh decode.
func readNodeDetails(node models.Node) map[string]any {
	if node.Decoded != nil {
		return node.Decoded
	}
	details, _ := detailsMap(node.Details)
	return details
}

// readGuestDetails is readNodeDetails of a guest.
func readGuestDetails(vm models.VirtualMachine) map[string]any {
	if vm.Decoded != nil {
		return vm.Decoded
	}
	details, _ := detailsMap(vm.Details)
	return details
}

// detailsMap decodes stored details. The map is never nil, so callers that can
// live with unreadable details may ignore the error.
func detailsMap(raw json.RawMessage) (map[string]any, error) {
	details := map[string]any{}
	if len(raw) == 0 {
		return details, nil
	}
	if err := json.Unmarshal(raw, &details); err != nil {
		return map[string]any{}, err
	}
	if details == nil {
		details = map[string]any{}
	}
	return details, nil
}
