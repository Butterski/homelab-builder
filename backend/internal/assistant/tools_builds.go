package assistant

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/google/uuid"
)

const maxCreatedBuildsPerDay = 20

func buildTools() []*Tool {
	return []*Tool{
		{
			Name:        "list_builds",
			Title:       "List builds",
			Description: "List the homelab builds this connection can access, newest first. Start here to find a build_id.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{},"additionalProperties":false}`),
			Scope:       ScopeRead,
			ReadOnly:    true,
			handler:     listBuilds,
		},
		{
			Name:  "get_build",
			Title: "Read a build",
			Description: "Read a build's full topology: nodes (with ids, types, addresses, key specs, free ports, rack placement: rack, rack_u and rack_units on mounted devices, size, free units and accessories on racks), " +
				"the VMs/containers and internal components on each node, the connections between nodes, total power draw, " +
				"and the status of recent proposals. Call this before proposing changes and again after the user applies or rejects one.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"build_id":{"type":"string","description":"Build id from list_builds."}},"required":["build_id"],"additionalProperties":false}`),
			Scope:       ScopeRead,
			ReadOnly:    true,
			handler:     getBuild,
		},
		{
			Name:  "validate_build",
			Title: "Validate a build's network",
			Description: "Run the IP address manager's checks on the saved build: unreachable devices, address conflicts, " +
				"exhausted subnets, addresses inside a DHCP pool. Returns errors and warnings per node.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"build_id":{"type":"string"}},"required":["build_id"],"additionalProperties":false}`),
			Scope:       ScopeRead,
			ReadOnly:    true,
			handler:     validateBuild,
		},
		{
			Name:  "generate_configs",
			Title: "Generate deployment files",
			Description: "Generate deployment files from the saved build: per-host compose and .env files, Ansible inventory and playbook, " +
				"nginx, Traefik labels, network files, monitoring, backup and provisioning files. Secrets are empty values the user must fill in.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"build_id":{"type":"string"}},"required":["build_id"],"additionalProperties":false}`),
			Scope:       ScopeRead,
			ReadOnly:    true,
			handler:     generateConfigs,
		},
		{
			Name:  "gaming_report",
			Title: "Check a gaming build",
			Description: "Check the saved build as a game server or LAN party plan. For game servers: what each needs for its players, whether the host is " +
				"large enough, the port forwards to add on which router, the upload remote players need, and what blocks them (carrier-grade NAT, " +
				"port conflicts, no path to the internet). For a LAN party: seats against the DHCP pool, free switch ports, table uplinks and " +
				"the load on each power circuit. Every issue has a severity, a message and a fix.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"build_id":{"type":"string"}},"required":["build_id"],"additionalProperties":false}`),
			Scope:       ScopeRead,
			ReadOnly:    true,
			handler:     gamingReport,
		},
		{
			Name:  "create_build",
			Title: "Create an empty build",
			Description: "Create a new, empty build in the user's account and return its id. " +
				"Fill it afterwards with propose_changes; the user still approves that content.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":120,"description":"Name shown in the user's project list."},"kind":{"type":"string","enum":["homelab","lan_party","game_server"],"description":"What the build is planned for. Defaults to homelab."}},"required":["name"],"additionalProperties":false}`),
			Scope:       ScopePropose,
			Contexts:    []string{ContextMCP},
			AccountWide: true,
			handler:     createBuild,
		},
	}
}

type buildListItem struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	Kind      string    `json:"kind"`
	Nodes     int       `json:"nodes"`
	Revision  uint64    `json:"revision"`
	UpdatedAt time.Time `json:"updated_at"`
	URL       string    `json:"url"`
}

func listBuilds(_ context.Context, r *Registry, actor Actor, _ json.RawMessage) (*Result, error) {
	builds, err := r.deps.Builds.ListByUser(actor.UserID)
	if err != nil {
		return nil, err
	}
	items := make([]buildListItem, 0, len(builds))
	for _, build := range builds {
		if !actor.CanAccess(build.ID) {
			continue
		}
		items = append(items, buildListItem{
			ID: build.ID, Name: build.Name, Kind: build.Kind, Nodes: len(build.Nodes), Revision: build.Revision,
			UpdatedAt: build.UpdatedAt, URL: reviewURL(actor, build.ID, nil),
		})
	}
	return &Result{Data: map[string]any{"builds": items}, Summary: count(len(items), "build", "builds")}, nil
}

type guestView struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Type           string  `json:"type"`
	Status         string  `json:"status,omitempty"`
	IP             string  `json:"ip,omitempty"`
	StaticIP       string  `json:"static_ip,omitempty"`
	CPUCores       float64 `json:"cpu_cores,omitempty"`
	RAMMB          int     `json:"ram_mb,omitempty"`
	OS             string  `json:"os,omitempty"`
	DiskGB         float64 `json:"disk_gb,omitempty"`
	Notes          string  `json:"notes,omitempty"`
	CatalogService string  `json:"catalog_service,omitempty"`
	// Game is set on game servers: profile, players, exposure and port offset.
	Game *gaming.Instance `json:"game,omitempty"`
}

type componentView struct {
	ID        string         `json:"id"`
	Type      string         `json:"type"`
	Name      string         `json:"name"`
	PowerDraw float64        `json:"power_draw_w,omitempty"`
	Details   map[string]any `json:"details,omitempty"`
}

type nodeView struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Name string `json:"name"`
	IP   string `json:"ip,omitempty"`
	// A mounted device: the rack's id, its lowest unit number as printed on
	// that rack, its height and where it sits.
	Rack      string `json:"rack,omitempty"`
	RackU     *int   `json:"rack_u,omitempty"`
	RackUnits int    `json:"rack_units,omitempty"`
	RackFace  string `json:"rack_face,omitempty"`
	RackHalf  string `json:"rack_half,omitempty"`
	RackSide  string `json:"rack_side,omitempty"`
	// RackInfo is set on a rack.
	RackInfo   *rackView           `json:"rack_info,omitempty"`
	PowerDraw  float64             `json:"power_draw_w,omitempty"`
	Ports      *services.PortUsage `json:"ports,omitempty"`
	Details    map[string]any      `json:"details,omitempty"`
	VMs        []guestView         `json:"vms,omitempty"`
	Components []componentView     `json:"components,omitempty"`
	// VirtualNetwork is true when the host has a virtual switch layout; guests
	// added through propose_changes are attached to its first virtual switch.
	VirtualNetwork bool `json:"virtual_network,omitempty"`
}

type rackView struct {
	Size      int    `json:"size"`
	Width     int    `json:"width_inches"`
	Numbering string `json:"numbering"`
	// Classic is a rack made before the elevation: one column of cards, U1
	// at the top, no rear, halves or accessories. Only the owner can switch it.
	Classic     bool                `json:"classic,omitempty"`
	FreeUnits   map[string]int      `json:"free_units"`
	Accessories []rackAccessoryView `json:"accessories,omitempty"`
}

type rackAccessoryView struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Label string `json:"label"`
	Units string `json:"units"`
	Face  string `json:"face"`
	Half  string `json:"half,omitempty"`
}

// describeRack summarises a rack: its settings, the free units of each face
// and its accessories with their unit labels.
func describeRack(rackNode services.NodeDTO, nodes []services.NodeDTO) *rackView {
	spec := rack.SpecOf(rackNode.Details)
	devices := []rack.Device{}
	for _, node := range nodes {
		if node.ParentID != nil && *node.ParentID == rackNode.ID {
			devices = append(devices, rack.Device{ID: node.ID, Name: node.Name, Type: node.Type, Details: node.Details})
		}
	}
	contents := rack.ContentsOf(spec, devices)
	view := &rackView{
		Size: spec.Size, Width: spec.Width, Numbering: "U1 at the bottom",
		FreeUnits: map[string]int{
			rack.Front: spec.Size - rack.UsedUnits(spec, contents.Blocks, rack.Front),
			rack.Rear:  spec.Size - rack.UsedUnits(spec, contents.Blocks, rack.Rear),
		},
	}
	if spec.Numbering == "top" {
		view.Numbering = "U1 at the top"
	}
	if spec.Style == rack.StyleClassic {
		view.Classic = true
		delete(view.FreeUnits, rack.Rear)
	}
	for _, item := range spec.Items {
		view.Accessories = append(view.Accessories, rackAccessoryView{
			ID: item.ID, Kind: item.Kind, Label: item.Label, Units: rack.UnitLabel(spec, item.Slot, item.Units), Face: item.Face, Half: item.Half,
		})
	}
	return view
}

type connectionView struct {
	Source           string `json:"source"`
	SourceName       string `json:"source_name"`
	SourcePort       string `json:"source_port,omitempty"`
	Target           string `json:"target"`
	TargetName       string `json:"target_name"`
	TargetPort       string `json:"target_port,omitempty"`
	Type             string `json:"type"`
	Speed            string `json:"speed,omitempty"`
	Direction        string `json:"direction,omitempty"`
	WirelessStandard string `json:"wireless_standard,omitempty"`
	Subnet           string `json:"subnet,omitempty"`
}

type buildView struct {
	ID          uuid.UUID        `json:"id"`
	Name        string           `json:"name"`
	Kind        string           `json:"kind"`
	GamingPlan  *gaming.Plan     `json:"gaming_plan,omitempty"`
	Revision    uint64           `json:"revision"`
	UpdatedAt   time.Time        `json:"updated_at"`
	TotalPowerW float64          `json:"total_power_w"`
	URL         string           `json:"url"`
	Nodes       []nodeView       `json:"nodes"`
	Connections []connectionView `json:"connections"`
	LocalDomain string           `json:"local_domain"`
	// TrafficRules say which networks may reach which; the owner sets them.
	TrafficRules []services.TrafficRule `json:"traffic_rules,omitempty"`
	Proposals    proposalsView          `json:"proposals"`
	// OwnerRules are the owner's standing rules, for MCP clients; the chat
	// has them in its system prompt.
	OwnerRules map[string]string `json:"owner_rules,omitempty"`
}

type proposalsView struct {
	Pending *services.ProposalSummary  `json:"pending"`
	Recent  []services.ProposalSummary `json:"recent"`
}

// buildIDArg reads the build_id argument of a tool that takes nothing else.
func buildIDArg(actor Actor, args json.RawMessage) (uuid.UUID, error) {
	var in struct {
		BuildID string `json:"build_id"`
	}
	if err := decodeArgs(args, &in); err != nil {
		return uuid.Nil, err
	}
	return ownedBuildID(actor, in.BuildID)
}

// ownedBuildArg loads the build named by the build_id argument, refusing one
// the actor does not own.
func ownedBuildArg(r *Registry, actor Actor, args json.RawMessage) (*models.Build, error) {
	buildID, err := buildIDArg(actor, args)
	if err != nil {
		return nil, err
	}
	return r.deps.Builds.GetOwned(buildID, actor.UserID)
}

func getBuild(_ context.Context, r *Registry, actor Actor, args json.RawMessage) (*Result, error) {
	build, err := ownedBuildArg(r, actor, args)
	if err != nil {
		return nil, err
	}
	view, err := describeBuild(build)
	if err != nil {
		return nil, err
	}
	view.URL = reviewURL(actor, build.ID, nil)
	domain, traffic := services.ReadNetworkSettings(build.Settings)
	view.LocalDomain = domain
	if traffic != nil {
		view.TrafficRules = traffic.Rules
	}
	if state, err := r.deps.Proposals.SyncState(build.ID, actor.UserID); err == nil {
		view.Proposals = proposalsView{Pending: state.Pending, Recent: state.Recent}
	}
	if actor.Source == services.ProposalSourceMCP {
		view.OwnerRules = ownerRules(r, actor.UserID, build.ID)
	}
	summary := count(len(view.Nodes), "device", "devices") + ", " + count(len(view.Connections), "connection", "connections")
	return &Result{Data: view, Summary: summary}, nil
}

// ownerRules collects the owner's standing rules that are set; nil for none.
func ownerRules(r *Registry, userID, buildID uuid.UUID) map[string]string {
	rules := map[string]string{}
	if r.deps.Settings != nil {
		if account := r.deps.Settings.Rules(userID); account != "" {
			rules["account"] = account
		}
	}
	if r.deps.BuildSettings != nil {
		if settings, err := r.deps.BuildSettings.Get(userID, buildID); err == nil && settings.Rules != "" {
			rules["build"] = settings.Rules
		}
	}
	if len(rules) == 0 {
		return nil
	}
	return rules
}

// describeBuild renders a build the way an LLM needs it: ids for every entity,
// readable names next to them, and free ports so connections can be planned.
func derefString(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func describeBuild(build *models.Build) (*buildView, error) {
	input, err := services.BuildToSyncInput(build)
	if err != nil {
		return nil, err
	}
	ports := services.NodePortUsage(input)
	names := make(map[string]string, len(input.Nodes))
	for _, node := range input.Nodes {
		names[node.ID] = node.Name
	}

	view := &buildView{
		ID: build.ID, Name: build.Name, Kind: input.Kind, Revision: build.Revision, UpdatedAt: build.UpdatedAt,
		TotalPowerW: build.TotalPower,
		Nodes:       make([]nodeView, 0, len(input.Nodes)),
		Connections: make([]connectionView, 0, len(input.Edges)),
		Proposals:   proposalsView{Recent: []services.ProposalSummary{}},
	}
	// The plan is part of the picture only for builds that use it.
	if gaming.Kind(input.Kind).IsGaming() {
		view.GamingPlan = input.GamingPlan
	}
	byID := make(map[string]services.NodeDTO, len(input.Nodes))
	for _, node := range input.Nodes {
		byID[node.ID] = node
	}
	for _, node := range input.Nodes {
		entry := nodeView{ID: node.ID, Type: node.Type, Name: node.Name, IP: node.IP, PowerDraw: node.PowerDraw}
		if usage, ok := ports[node.ID]; ok {
			entry.Ports = &usage
		}
		hidden := map[string]bool{}
		if parent, ok := byID[derefString(node.ParentID)]; ok && parent.Type == "rack" {
			spec := rack.SpecOf(parent.Details)
			m := rack.MountOf(node.Type, node.Details, spec.Style)
			entry.Rack = parent.ID
			entry.RackUnits = m.Units
			if m.Slot != nil {
				low, _ := rack.UnitSpan(spec, *m.Slot, m.Units)
				entry.RackU = &low
			}
			if m.Face == rack.Rear {
				entry.RackFace = m.Face
			}
			entry.RackHalf, entry.RackSide = m.Half, m.Side
			hidden = map[string]bool{"rack_position": true, "rack_units": true, "rack_face": true, "rack_half": true, "rack_side": true}
		} else if node.ParentID != nil {
			entry.Rack = *node.ParentID
		}
		if node.Type == "rack" {
			entry.RackInfo = describeRack(node, input.Nodes)
			hidden = map[string]bool{"rack_size": true, "rack_width": true, "rack_numbering": true, "rack_items": true, "rack_style": true}
		}
		entry.Details = map[string]any{}
		for key, value := range node.Details {
			switch {
			case key == "virtual_network":
				entry.VirtualNetwork = true
			case hidden[key]:
				// shown in the rack fields
			default:
				entry.Details[key] = value
			}
		}
		if len(entry.Details) == 0 {
			entry.Details = nil
		}
		for _, vm := range node.VMs {
			guest := guestView{
				ID: vm.ID, Name: vm.Name, Type: vm.Type, Status: vm.Status, IP: vm.IP,
				CPUCores: vm.CPUCores, RAMMB: vm.RAMMB, OS: vm.OS,
			}
			guest.StaticIP, _ = vm.Details["static_ip"].(string)
			guest.CatalogService, _ = vm.Details["catalog_service_name"].(string)
			guest.DiskGB, _ = vm.Details["disk_gb"].(float64)
			guest.Notes, _ = vm.Details["notes"].(string)
			if instance, found, err := gaming.ParseInstance(vm.Details[gaming.InstanceKey]); found && err == nil {
				guest.Game = &instance
			}
			entry.VMs = append(entry.VMs, guest)
		}
		for _, component := range node.InternalComponents {
			details := component.Details
			if len(details) == 0 {
				details = nil
			}
			entry.Components = append(entry.Components, componentView{
				ID: component.ID, Type: component.Type, Name: component.Name, PowerDraw: component.PowerDraw, Details: details,
			})
		}
		view.Nodes = append(view.Nodes, entry)
	}
	for _, edge := range input.Edges {
		view.Connections = append(view.Connections, connectionView{
			Source: edge.Source, SourceName: names[edge.Source], SourcePort: edge.SourceHandle,
			Target: edge.Target, TargetName: names[edge.Target], TargetPort: edge.TargetHandle,
			Type: edge.Type, Speed: edge.Speed, Direction: edge.Direction,
			WirelessStandard: edge.WirelessStandard, Subnet: edge.Subnet,
		})
	}
	return view, nil
}

type validationIssue struct {
	NodeID   string `json:"node_id,omitempty"`
	NodeName string `json:"node_name,omitempty"`
	Message  string `json:"message"`
}

type validationView struct {
	Valid    bool              `json:"valid"`
	Errors   []validationIssue `json:"errors"`
	Warnings []validationIssue `json:"warnings"`
}

// summary is the report in a few words: "No problems", "1 error, 2 warnings".
func (v validationView) summary() string {
	parts := []string{}
	if len(v.Errors) > 0 {
		parts = append(parts, count(len(v.Errors), "error", "errors"))
	}
	if len(v.Warnings) > 0 {
		parts = append(parts, count(len(v.Warnings), "warning", "warnings"))
	}
	if len(parts) == 0 {
		return "No problems"
	}
	return strings.Join(parts, ", ")
}

// focus lists the nodes the report complains about.
func (v validationView) focus() []string {
	ids := []string{}
	for _, issue := range append(append([]validationIssue{}, v.Errors...), v.Warnings...) {
		ids = append(ids, issue.NodeID)
	}
	return focusOn(ids...)
}

// describeValidation adds node names to an IPAM validation report.
func describeValidation(raw json.RawMessage, build *models.Build) validationView {
	view := validationView{Errors: []validationIssue{}, Warnings: []validationIssue{}}
	if len(raw) == 0 {
		return view
	}
	var report struct {
		Valid    bool              `json:"valid"`
		Errors   []validationIssue `json:"errors"`
		Warnings []validationIssue `json:"warnings"`
	}
	if err := json.Unmarshal(raw, &report); err != nil {
		return view
	}
	names := map[string]string{}
	if build != nil {
		for _, node := range build.Nodes {
			names[node.ID.String()] = node.Name
			for _, vm := range node.VirtualMachines {
				names[vm.ID.String()] = vm.Name
			}
		}
	}
	// IPAM labels the LAN side of a NAT gateway as "<node id>:lan".
	label := func(issues []validationIssue) []validationIssue {
		out := make([]validationIssue, 0, len(issues))
		for _, issue := range issues {
			issue.NodeName = names[issue.NodeID]
			out = append(out, issue)
		}
		return out
	}
	view.Valid = report.Valid
	view.Errors = label(report.Errors)
	view.Warnings = label(report.Warnings)
	return view
}

func validateBuild(_ context.Context, r *Registry, actor Actor, args json.RawMessage) (*Result, error) {
	build, err := ownedBuildArg(r, actor, args)
	if err != nil {
		return nil, err
	}
	raw, err := r.deps.IP.ValidateNetwork(build.ID)
	if err != nil {
		return nil, err
	}
	view := describeValidation(raw, build)
	return &Result{Data: view, Summary: view.summary(), Focus: view.focus()}, nil
}

func generateConfigs(_ context.Context, r *Registry, actor Actor, args json.RawMessage) (*Result, error) {
	build, err := ownedBuildArg(r, actor, args)
	if err != nil {
		return nil, err
	}
	bundle, err := r.deps.Config.GenerateAll(build.ID, actor.UserID)
	if err != nil {
		return nil, err
	}
	return &Result{Data: bundle, Summary: "Files generated"}, nil
}

func gamingReport(_ context.Context, r *Registry, actor Actor, args json.RawMessage) (*Result, error) {
	buildID, err := buildIDArg(actor, args)
	if err != nil {
		return nil, err
	}
	report, err := r.deps.Gaming.Report(buildID, actor.UserID)
	if err != nil {
		return nil, err
	}
	summary, ids := "No issues", []string{}
	if len(report.Issues) > 0 {
		summary = count(len(report.Issues), "issue", "issues")
		for _, issue := range report.Issues {
			ids = append(ids, issue.NodeID)
		}
	}
	return &Result{Data: report, Summary: summary, Focus: focusOn(ids...)}, nil
}

func createBuild(_ context.Context, r *Registry, actor Actor, args json.RawMessage) (*Result, error) {
	var in struct {
		Name string `json:"name"`
		Kind string `json:"kind"`
	}
	if err := decodeArgs(args, &in); err != nil {
		return nil, err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, toolErrorf("name is required")
	}
	// Each successful call leaves an audit event; count those to cap the rate.
	var created int64
	if err := r.deps.DB.Model(&models.Event{}).
		Where("user_id = ? AND event_type = ? AND created_at > ? AND payload->>'tool' = ? AND payload->>'ok' = 'true'",
			actor.UserID, auditEventType(actor), time.Now().Add(-24*time.Hour), "create_build").
		Count(&created).Error; err != nil {
		return nil, err
	}
	if created >= maxCreatedBuildsPerDay {
		return nil, toolErrorf("build limit reached: at most %d builds can be created through this connection per day", maxCreatedBuildsPerDay)
	}
	build, err := r.deps.Builds.Create(actor.UserID, services.SyncGraphInput{Name: name, Kind: in.Kind, Settings: map[string]any{}})
	if err != nil {
		return nil, err
	}
	return &Result{Data: map[string]any{
		"id": build.ID, "name": build.Name, "kind": build.Kind, "revision": build.Revision, "url": reviewURL(actor, build.ID, nil),
		"next": "The build is empty. Add nodes and connections with propose_changes; the user approves them in the builder.",
	}}, nil
}
