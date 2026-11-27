package core

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/Butterski/hlbipam/internal/models"
)

// homeNetwork is a router with DHCP, a switch, an access point with Wi-Fi
// clients, a LAN table, a server with two guests and a PC.
func homeNetwork() models.AllocateRequest {
	return models.AllocateRequest{
		Routers: []models.RouterDTO{{ID: "r1", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24", DHCPEnabled: true}},
		Nodes: []models.NodeDTO{
			{ID: "r1", Type: "router", Connections: []string{"sw1"}},
			{ID: "sw1", Type: "switch", Connections: []string{"r1", "ap1", "srv1", "pc1", "table1"}},
			{ID: "ap1", Type: "access_point", Connections: []string{"sw1"}, DHCPClients: 10},
			{ID: "srv1", Type: "server", Connections: []string{"sw1"}, VMs: []models.VMDTO{{ID: "vm1"}, {ID: "vm2"}}},
			{ID: "pc1", Type: "pc", Connections: []string{"sw1"}},
			{ID: "table1", Type: "lan_table", Connections: []string{"sw1"}, DHCPClients: 8},
		},
	}
}

// lanWith is a /24 LAN behind router r1 with the given plan and devices.
func lanWith(dhcp bool, plan *models.NetworkPlan, nodes ...models.NodeDTO) models.AllocateRequest {
	return models.AllocateRequest{
		Routers: []models.RouterDTO{{ID: "r1", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24", DHCPEnabled: dhcp, Plan: plan}},
		Nodes:   nodes,
	}
}

func onR1(id, kind string) models.NodeDTO {
	return models.NodeDTO{ID: id, Type: kind, Connections: []string{"r1"}}
}

func conflictsFor(resp models.AllocateResponse, nodeID string) []string {
	var messages []string
	for _, conflict := range resp.Conflicts {
		if conflict.NodeID == nodeID {
			messages = append(messages, conflict.Message)
		}
	}
	return messages
}

func findNode(t *testing.T, resp models.AllocateResponse, nodeID string) models.NodeResult {
	t.Helper()
	for _, n := range resp.Nodes {
		if n.ID == nodeID {
			return n
		}
	}
	t.Fatalf("node %s missing from the response", nodeID)
	return models.NodeResult{}
}

func assertVMIP(t *testing.T, resp models.AllocateResponse, hostID, vmID, expectedIP string) {
	t.Helper()
	for _, vm := range findNode(t, resp, hostID).VMs {
		if vm.ID == vmID {
			if vm.AssignedIP != expectedIP {
				t.Errorf("guest %s on %s: expected IP %q, got %q", vmID, hostID, expectedIP, vm.AssignedIP)
			}
			return
		}
	}
	t.Fatalf("guest %s missing from host %s", vmID, hostID)
}

func TestAllocate_EmptyPlanAndAutoModesChangeNothing(t *testing.T) {
	before := Allocate(homeNetwork())

	// Today's addresses for this network.
	for id, ip := range map[string]string{"sw1": "192.168.1.10", "ap1": "192.168.1.20", "srv1": "192.168.1.136", "pc1": "192.168.1.186", "r1": "", "table1": ""} {
		assertIP(t, before, id, ip)
	}
	assertVMIP(t, before, "srv1", "vm1", "192.168.1.137")
	assertVMIP(t, before, "srv1", "vm2", "192.168.1.138")
	router := before.Routers[0]
	if router.DHCPStart != "192.168.1.50" || router.DHCPEnd != "192.168.1.135" || router.DHCPClients != 18 {
		t.Fatalf("unexpected pool: %+v", router)
	}
	if router.Capacity != 254 || router.Assigned != 7 || router.HostStart != 136 || router.HostBlock != 50 {
		t.Fatalf("unexpected plan figures: %+v", router)
	}
	if len(before.Conflicts) != 0 || len(before.Warnings) != 0 {
		t.Fatalf("unexpected issues: %v %v", before.Conflicts, before.Warnings)
	}

	req := homeNetwork()
	req.Routers[0].Plan = &models.NetworkPlan{}
	for i := range req.Nodes {
		req.Nodes[i].Mode = "auto"
		for j := range req.Nodes[i].VMs {
			req.Nodes[i].VMs[j].Mode = "auto"
		}
	}
	if after := Allocate(req); !reflect.DeepEqual(before, after) {
		t.Fatalf("an empty plan and explicit auto modes changed the result:\nbefore %+v\nafter  %+v", before, after)
	}
}

func TestAllocate_NoneModeSwitchStillCarriesTraffic(t *testing.T) {
	sw := models.NodeDTO{ID: "sw1", Type: "switch", Mode: "none", ExistingIP: "192.168.1.10", Connections: []string{"r1", "srv1", "pc1"}}
	resp := Allocate(lanWith(false, nil,
		sw,
		models.NodeDTO{ID: "srv1", Type: "server", Connections: []string{"sw1"}},
		models.NodeDTO{ID: "pc1", Type: "pc", Connections: []string{"sw1"}},
	))

	assertIP(t, resp, "sw1", "")
	assertIP(t, resp, "srv1", "192.168.1.100")
	assertIP(t, resp, "pc1", "192.168.1.150")
	for _, id := range []string{"sw1", "srv1", "pc1"} {
		if got := findNode(t, resp, id).RouterID; got != "r1" {
			t.Errorf("%s: expected router r1, got %q", id, got)
		}
	}
	if len(resp.Conflicts) != 0 || len(resp.Warnings) != 0 {
		t.Fatalf("unexpected issues: %v %v", resp.Conflicts, resp.Warnings)
	}
	if resp.Routers[0].Assigned != 3 {
		t.Fatalf("a device without an address takes none, got %d assigned", resp.Routers[0].Assigned)
	}
}

func TestAllocate_DHCPModeDevicesGrowThePool(t *testing.T) {
	// 80 seats already fill the pool to .50-.149; eight PCs on DHCP make 88
	// leases, 110 addresses with headroom.
	req := partyTopology("192.168.1.0/24", true, 10, 8)
	for i := range 8 {
		id := fmt.Sprintf("pc%d", i+1)
		req.Nodes[0].Connections = append(req.Nodes[0].Connections, id)
		req.Nodes = append(req.Nodes, models.NodeDTO{ID: id, Type: "pc", Mode: "dhcp", ExistingIP: "192.168.1.200", Connections: []string{"sw1"}})
	}

	resp := Allocate(req)

	router := resp.Routers[0]
	if router.DHCPClients != 88 || router.DHCPStart != "192.168.1.50" || router.DHCPEnd != "192.168.1.159" || router.DHCPSize != 110 {
		t.Fatalf("expected the pool to grow to .50-.159 for 88 leases, got %+v", router)
	}
	for i := range 8 {
		assertIP(t, resp, fmt.Sprintf("pc%d", i+1), "")
	}
	assertIP(t, resp, "srv1", "192.168.1.160")
	if len(resp.Conflicts) != 0 || len(resp.Warnings) != 0 {
		t.Fatalf("unexpected issues: %v %v", resp.Conflicts, resp.Warnings)
	}
}

func TestAllocate_DHCPAndNoneGuests(t *testing.T) {
	resp := Allocate(lanWith(true, nil,
		models.NodeDTO{ID: "srv1", Type: "server", Connections: []string{"r1"}, VMs: []models.VMDTO{
			{ID: "lease", Mode: "dhcp"},
			{ID: "bridged", Mode: "none", ExistingIP: "192.168.1.140"},
			{ID: "web"},
		}},
	))

	if resp.Routers[0].DHCPClients != 1 {
		t.Fatalf("a DHCP guest counts towards the demand, got %d", resp.Routers[0].DHCPClients)
	}
	assertIP(t, resp, "srv1", "192.168.1.136")
	assertVMIP(t, resp, "srv1", "lease", "")
	assertVMIP(t, resp, "srv1", "bridged", "")
	assertVMIP(t, resp, "srv1", "web", "192.168.1.137")
	if len(resp.Conflicts) != 0 {
		t.Fatalf("unexpected conflicts: %v", resp.Conflicts)
	}
}

func TestAllocate_GuestsOfADHCPHostFollowTheBlocks(t *testing.T) {
	resp := Allocate(lanWith(true, nil,
		models.NodeDTO{ID: "srv1", Type: "server", Mode: "dhcp", Connections: []string{"r1"}, VMs: []models.VMDTO{{ID: "g1"}}},
		models.NodeDTO{ID: "srv2", Type: "server", Connections: []string{"r1"}},
	))

	assertIP(t, resp, "srv1", "")
	// srv2 is the only host with a block: .136-.185.
	assertIP(t, resp, "srv2", "192.168.1.136")
	assertVMIP(t, resp, "srv1", "g1", "192.168.1.186")
	if resp.Routers[0].DHCPClients != 1 {
		t.Fatalf("the DHCP host counts towards the demand, got %d", resp.Routers[0].DHCPClients)
	}
}

func TestAllocate_RoleRanges(t *testing.T) {
	plan := &models.NetworkPlan{Ranges: map[string]models.RoleRange{
		"switch":       {Start: 10, End: 11},
		"access_point": {Start: 40},
	}}
	resp := Allocate(lanWith(false, plan,
		onR1("sw1", "switch"), onR1("sw2", "switch"), onR1("sw3", "switch"),
		onR1("ap1", "access_point"), onR1("ps5", "console"),
	))

	assertIP(t, resp, "sw1", "192.168.1.10")
	assertIP(t, resp, "sw2", "192.168.1.11")
	assertIP(t, resp, "sw3", "192.168.1.12")
	assertIP(t, resp, "ap1", "192.168.1.40")
	assertIP(t, resp, "ps5", "192.168.1.30")

	if messages := warningsFor(resp, "sw3"); len(messages) != 1 || messages[0] != "switch range of 192.168.1.0/24 is full; an address outside it was used" {
		t.Fatalf("expected one full-range warning on sw3, got %v (all: %v)", messages, resp.Warnings)
	}
	if len(resp.Warnings) != 1 || len(resp.Conflicts) != 0 {
		t.Fatalf("unexpected issues: %v %v", resp.Conflicts, resp.Warnings)
	}
}

func TestAllocate_RoleRangeMovesTheType(t *testing.T) {
	plan := &models.NetworkPlan{Ranges: map[string]models.RoleRange{"switch": {Start: 200, End: 209}}}
	resp := Allocate(lanWith(false, plan, onR1("sw1", "switch")))
	assertIP(t, resp, "sw1", "192.168.1.200")
}

func TestAllocate_HostStartAndHostBlock(t *testing.T) {
	plan := &models.NetworkPlan{HostStart: 50, HostBlock: 5}
	srv1 := onR1("srv1", "server")
	srv1.VMs = []models.VMDTO{{ID: "vm1"}, {ID: "vm2"}}
	srv2 := onR1("srv2", "server")
	srv2.VMs = []models.VMDTO{{ID: "vm3"}}

	resp := Allocate(lanWith(false, plan, srv1, srv2, onR1("pc1", "pc")))

	assertIP(t, resp, "srv1", "192.168.1.50")
	assertVMIP(t, resp, "srv1", "vm1", "192.168.1.51")
	assertVMIP(t, resp, "srv1", "vm2", "192.168.1.52")
	assertIP(t, resp, "srv2", "192.168.1.55")
	assertVMIP(t, resp, "srv2", "vm3", "192.168.1.56")
	assertIP(t, resp, "pc1", "192.168.1.60")
	if router := resp.Routers[0]; router.HostStart != 50 || router.HostBlock != 5 {
		t.Fatalf("expected the effective host start 50 and block 5, got %+v", router)
	}
}

func TestAllocate_HostStartInsideThePoolMovesPastIt(t *testing.T) {
	resp := Allocate(lanWith(true, &models.NetworkPlan{HostStart: 60}, onR1("srv1", "server")))

	assertIP(t, resp, "srv1", "192.168.1.136")
	if resp.Routers[0].HostStart != 136 {
		t.Fatalf("expected the effective host start after the pool, got %d", resp.Routers[0].HostStart)
	}
}

func TestAllocate_CustomDHCPRange(t *testing.T) {
	plan := &models.NetworkPlan{DHCPStart: "192.168.1.200", DHCPEnd: "192.168.1.249"}
	sw := onR1("sw1", "switch")
	sw.Mode = "static"
	// Inside the computed pool, outside the owner's range.
	sw.ExistingIP = "192.168.1.60"

	resp := Allocate(lanWith(true, plan, sw, onR1("srv1", "server")))

	router := resp.Routers[0]
	if router.DHCPStart != "192.168.1.200" || router.DHCPEnd != "192.168.1.249" || router.DHCPSize != 50 {
		t.Fatalf("expected the owner's pool .200-.249, got %+v", router)
	}
	assertIP(t, resp, "sw1", "192.168.1.60")
	assertIP(t, resp, "srv1", "192.168.1.100")
	if len(resp.Conflicts) != 0 || len(resp.Warnings) != 0 {
		t.Fatalf("unexpected issues: %v %v", resp.Conflicts, resp.Warnings)
	}
}

func TestAllocate_InvalidCustomDHCPRangeKeepsTheComputedPool(t *testing.T) {
	cases := map[string]struct {
		start, end, want string
	}{
		"outside the subnet": {"10.0.0.5", "10.0.0.9", "not inside subnet 192.168.1.0/24"},
		"start after end":    {"192.168.1.150", "192.168.1.140", "starts after it ends"},
		"over the gateway":   {"192.168.1.1", "192.168.1.40", "includes the gateway 192.168.1.1"},
		"start only":         {"192.168.1.40", "", "needs both a start and an end"},
		"not an address":     {"abc", "192.168.1.40", "not a pair of IPv4 addresses"},
		"broadcast address":  {"192.168.1.200", "192.168.1.255", "not inside subnet"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			req := lanWith(true, &models.NetworkPlan{DHCPStart: tc.start, DHCPEnd: tc.end}, onR1("sw1", "switch"))
			resp := Allocate(req)

			messages := conflictsFor(resp, "r1")
			if len(messages) != 1 || !strings.Contains(messages[0], tc.want) || !strings.HasSuffix(messages[0], "the computed pool is used") {
				t.Fatalf("expected one conflict naming %q, got %v", tc.want, resp.Conflicts)
			}
			if router := resp.Routers[0]; router.DHCPStart != "192.168.1.50" || router.DHCPEnd != "192.168.1.135" {
				t.Fatalf("expected the computed pool, got %+v", router)
			}
			if Validate(lanWith(true, &models.NetworkPlan{DHCPStart: tc.start, DHCPEnd: tc.end}, onR1("sw1", "switch"))).Valid {
				t.Fatal("validation must report the same conflict")
			}
		})
	}
}

func TestAllocate_CustomDHCPRangeIgnoredWithDHCPOff(t *testing.T) {
	resp := Allocate(lanWith(false, &models.NetworkPlan{DHCPStart: "abc"}, onR1("sw1", "switch")))
	if len(resp.Conflicts) != 0 || resp.Routers[0].DHCPStart != "" {
		t.Fatalf("a DHCP range means nothing without DHCP: %v %+v", resp.Conflicts, resp.Routers[0])
	}
}

func TestAllocate_DemandIsComparedWithTheCustomPool(t *testing.T) {
	req := partyTopology("192.168.1.0/24", true, 2, 8)
	req.Routers[0].Plan = &models.NetworkPlan{DHCPStart: "192.168.1.200", DHCPEnd: "192.168.1.204"}

	resp := Allocate(req)

	messages := warningsFor(resp, "r1")
	if len(messages) != 1 || !strings.Contains(messages[0], "holds 5 addresses but 16 devices") || !strings.Contains(messages[0], "widen the DHCP range") {
		t.Fatalf("expected a warning about the owner's small pool, got %v", resp.Warnings)
	}
	if resp.Routers[0].DHCPSize != 5 {
		t.Fatalf("the owner's pool does not grow, got %d", resp.Routers[0].DHCPSize)
	}
}

func TestAllocate_Reservations(t *testing.T) {
	plan := &models.NetworkPlan{Reservations: []models.Reservation{
		{IP: "192.168.1.10", Label: " Printer "},
		{IP: "192.168.1.10", Label: "Dup"},
		{IP: "192.168.1.70", Label: "Pool"},
		{IP: "10.0.0.5", Label: "Far"},
		{IP: "nope", Label: "Bad"},
		{IP: "192.168.1.1", Label: "Gw"},
	}}
	sw2 := onR1("sw2", "switch")
	sw2.Mode = "static"
	sw2.ExistingIP = "192.168.1.10"

	resp := Allocate(lanWith(true, plan, onR1("sw1", "switch"), sw2))

	want := []string{
		`reservation "Dup": IP 192.168.1.10 conflicts with reservation "Printer"`,
		`reservation "Pool": IP 192.168.1.70 is inside the DHCP pool`,
		`reservation "Far": IP 10.0.0.5 is outside subnet 192.168.1.0/24`,
		`reservation "Bad": invalid IPv4 address "nope"`,
		`reservation "Gw": IP 192.168.1.1 conflicts with r1`,
	}
	if got := conflictsFor(resp, "r1"); !reflect.DeepEqual(got, want) {
		t.Fatalf("reservation conflicts:\n got %q\nwant %q", got, want)
	}
	if messages := conflictsFor(resp, "sw2"); len(messages) != 1 || !strings.Contains(messages[0], `conflicts with reservation "Printer"`) {
		t.Fatalf("a device on a reserved address must name the reservation, got %v", messages)
	}
	assertIP(t, resp, "sw1", "192.168.1.11")
	assertIP(t, resp, "sw2", "192.168.1.12")
	if resp.Routers[0].Assigned != 4 {
		t.Fatalf("expected the gateway, one reservation and two switches, got %d", resp.Routers[0].Assigned)
	}
}

func TestAllocate_RouterHostsGuests(t *testing.T) {
	router := models.NodeDTO{ID: "r1", Type: "router", Connections: []string{"sw1"}, VMs: []models.VMDTO{
		{ID: "wireguard"},
		// The backend mirrors a guest's address; an auto guest keeps sharing.
		{ID: "adblock", ExistingIP: "192.168.1.1"},
		{ID: "fixed", Mode: "static", ExistingIP: "192.168.1.5"},
		{ID: "in-pool", Mode: "static", ExistingIP: "192.168.1.60"},
		{ID: "lease", Mode: "dhcp"},
		{ID: "bridged", Mode: "none"},
	}}
	resp := Allocate(lanWith(true, nil, router, onR1("sw1", "switch")))

	assertVMIP(t, resp, "r1", "wireguard", "192.168.1.1")
	assertVMIP(t, resp, "r1", "adblock", "192.168.1.1")
	assertVMIP(t, resp, "r1", "fixed", "192.168.1.5")
	assertVMIP(t, resp, "r1", "in-pool", "192.168.1.1")
	assertVMIP(t, resp, "r1", "lease", "")
	assertVMIP(t, resp, "r1", "bridged", "")
	assertIP(t, resp, "r1", "")
	assertIP(t, resp, "sw1", "192.168.1.10")

	if len(resp.Conflicts) != 1 || resp.Conflicts[0].NodeID != "in-pool" || !strings.Contains(resp.Conflicts[0].Message, "inside the DHCP pool") {
		t.Fatalf("expected only the static guest inside the pool to conflict, got %v", resp.Conflicts)
	}
	if r := resp.Routers[0]; r.DHCPClients != 1 || r.Assigned != 3 {
		t.Fatalf("expected one lease and three fixed addresses (gateway, fixed, sw1), got %+v", r)
	}
	if got := findNode(t, resp, "r1").RouterID; got != "r1" {
		t.Fatalf("a gateway router names its own network, got %q", got)
	}
}

func TestAllocate_RouterBehindASwitchSharesItsAddress(t *testing.T) {
	resp := Allocate(lanWith(false, nil,
		models.NodeDTO{ID: "sw1", Type: "switch", Connections: []string{"r1", "r2", "sw2"}},
		models.NodeDTO{ID: "r2", Type: "router", Connections: []string{"sw1"}, VMs: []models.VMDTO{{ID: "svc"}}},
		models.NodeDTO{ID: "sw2", Type: "switch", Connections: []string{"sw1"}, VMs: []models.VMDTO{{ID: "bad"}}},
	))

	assertIP(t, resp, "r2", "192.168.1.2")
	assertVMIP(t, resp, "r2", "svc", "192.168.1.2")
	if messages := conflictsFor(resp, "r2"); len(messages) != 0 {
		t.Fatalf("routers may host guests, got %v", messages)
	}
	if messages := conflictsFor(resp, "sw2"); len(messages) != 1 || messages[0] != "switch nodes cannot host virtual machines or services" {
		t.Fatalf("other infrastructure still cannot host guests, got %v", messages)
	}
}

func TestAllocate_RouterIDNamesTheNetwork(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.0.1", Subnet: "192.168.0.1/24", DHCPEnabled: true},
			{ID: "srv1:lan", GatewayIP: "192.168.1.1", Subnet: "192.168.1.1/24", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "r1", Type: "router", Connections: []string{"srv1"}},
			{ID: "srv1", Type: "server_v2", Connections: []string{"r1"}},
			{ID: "pc1", Type: "pc", Connections: []string{"srv1:lan"}},
			{ID: "orphan", Type: "switch"},
		},
	}

	resp := Allocate(req)

	for id, want := range map[string]string{"r1": "r1", "srv1": "r1", "pc1": "srv1:lan", "orphan": ""} {
		if got := findNode(t, resp, id).RouterID; got != want {
			t.Errorf("%s: expected router %q, got %q", id, want, got)
		}
	}
}
