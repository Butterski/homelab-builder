package services

import (
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestValidateAddressSettings(t *testing.T) {
	plan := func(entry map[string]any) map[string]any {
		return map[string]any{"address_plan": map[string]any{"lan": entry}}
	}
	router := func(details map[string]any) NodeDTO {
		if details == nil {
			details = map[string]any{}
		}
		details["subnet_mask"] = "255.255.255.0"
		return NodeDTO{ID: "r", Type: "router", Name: "Router", IP: "192.168.1.1", Details: details}
	}
	cases := []struct {
		name string
		node NodeDTO
		want string // "" when the save is accepted
	}{
		{"no settings", NodeDTO{ID: "n", Type: "nas", Name: "NAS", Details: map[string]any{}}, ""},
		{"static with address", NodeDTO{ID: "n", Type: "nas", Name: "NAS", IP: "192.168.1.40", Details: map[string]any{"address_mode": "static"}}, ""},
		{"static without address", NodeDTO{ID: "n", Type: "nas", Name: "NAS", Details: map[string]any{"address_mode": "static"}}, "valid IPv4"},
		{"unknown mode", NodeDTO{ID: "n", Type: "nas", Name: "NAS", Details: map[string]any{"address_mode": "pinned"}}, "auto, static, dhcp or none"},
		{"dhcp and none", NodeDTO{ID: "n", Type: "switch", Name: "Switch", Details: map[string]any{"address_mode": "none"}}, ""},
		{"static guest", NodeDTO{ID: "n", Type: "nas", Name: "NAS", Details: map[string]any{}, VMs: []VMDTO{
			{ID: "g", Name: "DNS", Details: map[string]any{"address_mode": "static", "static_ip": "192.168.1.53"}},
		}}, ""},
		{"static guest without address", NodeDTO{ID: "n", Type: "nas", Name: "NAS", Details: map[string]any{}, VMs: []VMDTO{
			{ID: "g", Name: "DNS", Details: map[string]any{"address_mode": "static", "static_ip": ""}},
		}}, "static_ip"},
		{"full plan", router(plan(map[string]any{
			"ranges":       map[string]any{"switch": map[string]any{"start": 10.0, "end": 19.0}, "access_point": map[string]any{"start": 20.0, "end": 0.0}},
			"host_start":   100.0,
			"host_block":   10.0,
			"dhcp_start":   "192.168.1.50",
			"dhcp_end":     "192.168.1.149",
			"reservations": []any{map[string]any{"ip": "192.168.1.40", "label": " Printer "}},
		})), ""},
		{"plan on a switch", NodeDTO{ID: "s", Type: "switch", Name: "Switch", Details: plan(map[string]any{})}, "address plan"},
		{"unknown network", router(map[string]any{"address_plan": map[string]any{"eth9": map[string]any{}}}), "not a network"},
		{"port network", router(map[string]any{"address_plan": map[string]any{"eth1": map[string]any{"host_block": 4.0}}}), ""},
		{"unknown setting", router(plan(map[string]any{"pool": 3.0})), "unknown setting"},
		{"range for a host type", router(plan(map[string]any{"ranges": map[string]any{"nas": map[string]any{"start": 10.0}}})), "cannot have an address range"},
		{"range ends before it starts", router(plan(map[string]any{"ranges": map[string]any{"switch": map[string]any{"start": 30.0, "end": 20.0}}})), "must end"},
		{"fractional offset", router(plan(map[string]any{"host_start": 10.5})), "wrong kind"},
		{"host block too large", router(plan(map[string]any{"host_block": 300.0})), "host_block"},
		{"half a DHCP range", router(plan(map[string]any{"dhcp_start": "192.168.1.50"})), "together"},
		{"DHCP range outside the subnet", router(plan(map[string]any{"dhcp_start": "192.168.2.50", "dhcp_end": "192.168.2.60"})), "inside"},
		{"DHCP range over the gateway", router(plan(map[string]any{"dhcp_start": "192.168.1.1", "dhcp_end": "192.168.1.60"})), "gateway"},
		{"DHCP range backwards", router(plan(map[string]any{"dhcp_start": "192.168.1.90", "dhcp_end": "192.168.1.60"})), "after"},
		{"reservation without label", router(plan(map[string]any{"reservations": []any{map[string]any{"ip": "192.168.1.40", "label": "  "}}})), "label"},
		{"reservation not an address", router(plan(map[string]any{"reservations": []any{map[string]any{"ip": "printer", "label": "Printer"}}})), "IPv4"},
		// The NAT LAN of a server is picked by the calculation: only the shape is checked.
		{"NAT LAN plan", NodeDTO{ID: "v", Type: "server_v2", Name: "Server", Details: plan(map[string]any{"dhcp_start": "10.0.0.50", "dhcp_end": "10.0.0.60"})}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateAddressSettings([]NodeDTO{tc.node})
			if tc.want == "" {
				if err != nil {
					t.Fatalf("expected the save to be accepted, got %v", err)
				}
				return
			}
			if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("expected a 422 reason with %q, got %v", tc.want, err)
			}
		})
	}
}

// addressPlanBuild saves a router with a LAN plan and a port network, and the
// devices that show every mode: what planIPAM sends and what a save writes.
func addressPlanBuild(t *testing.T) (*BuildService, *IPService, uuid.UUID, *models.Build) {
	t.Helper()
	tx := testTx(t)
	builds := NewBuildService(tx)
	ipam := newIPAMStub(t, tx)
	userID := newTestUser(t, tx).ID
	created, err := builds.Create(userID, SyncGraphInput{Name: "Plan"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	build, err := builds.UpdateAndCalculate(created.ID, userID, SyncGraphInput{
		Name:     "Plan",
		Revision: created.Revision,
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router", IP: "192.168.1.1", Details: map[string]any{
				"subnet_mask":  "255.255.255.0",
				"dhcp_enabled": true,
				"ports":        4.0,
				"port_config":  map[string]any{"eth1": map[string]any{"role": "lan", "address": "192.168.10.1/24"}},
				"address_plan": map[string]any{
					"lan":  map[string]any{"host_start": 120.0, "reservations": []any{map[string]any{"ip": "192.168.1.40", "label": "Printer"}}},
					"eth1": map[string]any{"host_block": 4.0},
				},
			}, VMs: []VMDTO{{ID: "wireguard", Type: "other", Name: "WireGuard"}}},
			{ID: "switch", Type: "switch", Name: "Switch", IP: "192.168.1.10", Details: map[string]any{"address_mode": "none"}},
			{ID: "nas", Type: "nas", Name: "NAS", IP: "192.168.1.77", Details: map[string]any{"address_mode": "static"}, VMs: []VMDTO{
				{ID: "dns", Type: "container", Name: "DNS", IP: "192.168.1.78", Details: map[string]any{"address_mode": "static", "static_ip": "192.168.1.53"}},
				{ID: "media", Type: "container", Name: "Media", IP: "192.168.1.79"},
				{ID: "laptop", Type: "vm", Name: "Lease", IP: "192.168.1.80", Details: map[string]any{"address_mode": "dhcp"}},
			}},
			{ID: "pc", Type: "pc", Name: "PC", IP: "192.168.1.20", Details: map[string]any{"address_mode": "dhcp"}},
		},
		Edges: []EdgeDTO{
			{Source: "router", SourceHandle: "eth0", Target: "switch", TargetHandle: TargetHandle},
			{Source: "switch", SourceHandle: "eth0", Target: "nas", TargetHandle: TargetHandle},
			{Source: "switch", SourceHandle: "eth1", Target: "pc", TargetHandle: TargetHandle},
		},
	}, ipam)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	return builds, ipam, userID, build
}

func TestPlanIPAM_SendsModesStaticsAndPlans(t *testing.T) {
	_, ipam, _, build := addressPlanBuild(t)
	nodes, edges, err := loadTopology(ipam.db, build.ID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	id := map[string]string{}
	for _, n := range nodes {
		id[n.Name] = n.ID.String()
		for _, vm := range n.VirtualMachines {
			id[vm.Name] = vm.ID.String()
		}
	}
	plan := planIPAM(nodes, edges)

	routers := map[string]ipamRouter{}
	for _, router := range plan.request.Routers {
		routers[router.ID] = router
	}
	lan := routers[id["Router"]].Plan
	if lan == nil || lan.HostStart != 120 || len(lan.Reservations) != 1 || lan.Reservations[0].Label != "Printer" {
		t.Fatalf("the router's LAN plan was not sent: %+v", lan)
	}
	if port := routers[id["Router"]+":eth1"].Plan; port == nil || port.HostBlock != 4 {
		t.Fatalf("the port plan was not sent: %+v", port)
	}

	sent := map[string]ipamNode{}
	guests := map[string]ipamVM{}
	for _, node := range plan.request.Nodes {
		sent[node.ID] = node
		for _, vm := range node.VMs {
			guests[vm.ID] = vm
		}
	}
	for name, want := range map[string]ipamNode{
		"Router": {ExistingIP: "192.168.1.1"},
		"Switch": {Mode: "none"},
		"NAS":    {ExistingIP: "192.168.1.77", Mode: "static"},
		"PC":     {Mode: "dhcp"},
	} {
		got := sent[id[name]]
		if got.ExistingIP != want.ExistingIP || got.Mode != want.Mode {
			t.Fatalf("%s sent as %+v, want existing_ip %q mode %q", name, got, want.ExistingIP, want.Mode)
		}
	}
	for name, want := range map[string]ipamVM{
		"DNS":       {ExistingIP: "192.168.1.53", Mode: "static"},
		"Media":     {ExistingIP: "192.168.1.79"}, // auto keeps the address it has
		"Lease":     {Mode: "dhcp"},
		"WireGuard": {}, // on a router: shares its address, asks for none
	} {
		got := guests[id[name]]
		if got.ExistingIP != want.ExistingIP || got.Mode != want.Mode {
			t.Fatalf("guest %s sent as %+v, want existing_ip %q mode %q", name, got, want.ExistingIP, want.Mode)
		}
	}
}

func TestSave_AddressModesAndRouterGuests(t *testing.T) {
	_, _, _, build := addressPlanBuild(t)
	ips := map[string]string{}
	for _, n := range build.Nodes {
		ips[n.Name] = n.IP
		for _, vm := range n.VirtualMachines {
			ips[vm.Name] = vm.IP
		}
	}
	want := map[string]string{
		"Router":    "192.168.1.1",
		"Switch":    "", // none
		"PC":        "", // dhcp
		"NAS":       "192.168.1.77",
		"DNS":       "192.168.1.53",
		"Lease":     "",
		"WireGuard": "192.168.1.1", // a router's package shares its address
	}
	for name, ip := range want {
		if ips[name] != ip {
			t.Fatalf("%s has %q, want %q (all: %v)", name, ips[name], ip, ips)
		}
	}
}

func TestAddressPlan_DescribesNetworksAndEntries(t *testing.T) {
	_, ipam, _, build := addressPlanBuild(t)
	view, err := ipam.AddressPlan(build.ID)
	if err != nil {
		t.Fatalf("address plan: %v", err)
	}
	if view.Revision != build.Revision || view.Zones["switch"].BaseOffset != 10 || !view.Zones["nas"].CanHostVMs {
		t.Fatalf("revision or zones: %d %+v", view.Revision, view.Zones)
	}
	routerID := ""
	for _, n := range build.Nodes {
		if n.Type == "router" {
			routerID = n.ID.String()
		}
	}
	networks := map[string]AddressNetwork{}
	for _, network := range view.Networks {
		networks[network.ID] = network
	}
	lan, port := networks[routerID], networks[routerID+":eth1"]
	if lan.Kind != "router" || lan.Key != "lan" || lan.Name != "Router · LAN" || lan.NodeID != routerID || lan.Plan.HostStart != 120 || lan.Capacity != 253 {
		t.Fatalf("router LAN: %+v", lan)
	}
	if port.Kind != "port" || port.Key != "eth1" || port.Name != "Router · eth1" || port.NodeID != routerID || port.Plan.HostBlock != 4 {
		t.Fatalf("port network: %+v", port)
	}
	// The router stores a dotted mask; the plan gives the network, not the gateway.
	if lan.Subnet != "192.168.1.0/24" || lan.Gateway != "192.168.1.1" || port.Subnet != "192.168.10.0/24" {
		t.Fatalf("subnets: LAN %s via %s, port %s", lan.Subnet, lan.Gateway, port.Subnet)
	}

	entries := map[string]AddressEntry{}
	for _, entry := range view.Entries {
		entries[entry.Name] = entry
	}
	if len(view.Entries) != 8 {
		t.Fatalf("expected 4 devices and 4 guests, got %+v", view.Entries)
	}
	if router := entries["Router"]; router.Kind != "node" || router.Mode != "auto" || router.IP != "192.168.1.1" || router.NetworkID == nil || *router.NetworkID != routerID {
		t.Fatalf("router entry: %+v", router)
	}
	if wg := entries["WireGuard"]; wg.Kind != "guest" || wg.HostID != routerID || wg.IP != "192.168.1.1" || wg.Mode != "auto" {
		t.Fatalf("router package entry: %+v", wg)
	}
	if pc := entries["PC"]; pc.Mode != "dhcp" || pc.IP != "" {
		t.Fatalf("dhcp device entry: %+v", pc)
	}
	if dns := entries["DNS"]; dns.Mode != "static" || dns.IP != "192.168.1.53" {
		t.Fatalf("static guest entry: %+v", dns)
	}
	if view.Issues == nil {
		t.Fatal("issues must be a list, not null")
	}
}

// Real hlbIPAM: a router's package shares the router's address and takes
// nothing from the network.
func TestCalculateNetwork_RouterGuestSharesRouterAddress(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	sw := createNode(t, tx, buildID, "switch", "Switch", "")
	connectNodes(t, tx, buildID, router.ID, sw.ID)
	vm := models.VirtualMachine{NodeID: router.ID, Name: "WireGuard", Type: "other", Status: "running"}
	if err := tx.Create(&vm).Error; err != nil {
		t.Fatalf("create guest: %v", err)
	}

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var updated models.VirtualMachine
	if err := tx.First(&updated, "id = ?", vm.ID).Error; err != nil {
		t.Fatalf("reload guest: %v", err)
	}
	if updated.IP != "192.168.1.1" {
		t.Fatalf("the router's package should share 192.168.1.1, got %q", updated.IP)
	}
	if ip := fetchIP(t, tx, sw.ID); ip == "" || ip == "192.168.1.1" {
		t.Fatalf("the switch should keep its own address, got %q", ip)
	}
}

func TestNetworkCIDR(t *testing.T) {
	for in, want := range map[string]string{
		"192.168.1.1/24":            "192.168.1.0/24",
		"192.168.1.1/255.255.255.0": "192.168.1.0/24",
		"10.0.20.1/255.255.0.0":     "10.0.0.0/16",
		"":                          "",
	} {
		if got := networkCIDR(in); got != want {
			t.Errorf("networkCIDR(%q) = %q, want %q", in, got, want)
		}
	}
}
