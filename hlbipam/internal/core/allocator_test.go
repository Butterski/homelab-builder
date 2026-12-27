package core

import (
	"fmt"
	"strings"
	"testing"

	"github.com/Butterski/hlbipam/internal/models"
)

func TestAllocate_SingleRouterLinearTopology(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1", "srv1", "pc1"}},
			{ID: "srv1", Type: "server", Connections: []string{"sw1"},
				VMs: []models.VMDTO{{ID: "vm1"}, {ID: "vm2"}}},
			{ID: "pc1", Type: "pc", Connections: []string{"sw1"}},
		},
	}

	resp := Allocate(req)

	assertIP(t, resp, "sw1", "192.168.1.10")
	// VMHostTypeOrder: nas, server, pc, minipc, sbc
	assertIP(t, resp, "srv1", "192.168.1.100")
	assertIP(t, resp, "pc1", "192.168.1.150")

	vmIPs := findVMIPs(resp, "srv1")
	if len(vmIPs) != 2 {
		t.Fatalf("expected 2 VM IPs, got %d", len(vmIPs))
	}
	if vmIPs[0] != "192.168.1.101" {
		t.Errorf("vm1 expected .101, got %s", vmIPs[0])
	}
	if vmIPs[1] != "192.168.1.102" {
		t.Errorf("vm2 expected .102, got %s", vmIPs[1])
	}

	if len(resp.Conflicts) != 0 {
		t.Errorf("unexpected conflicts: %v", resp.Conflicts)
	}
}

func TestAllocate_ExistingIPsPreserved(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1", "srv1"}, ExistingIP: "192.168.1.15"},
			{ID: "srv1", Type: "server", Connections: []string{"sw1"}},
		},
	}

	resp := Allocate(req)
	assertIP(t, resp, "sw1", "192.168.1.15")
	assertIP(t, resp, "srv1", "192.168.1.100")
}

func TestAllocate_MultipleRoutersMultipleSubnets(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
			{ID: "r2", GatewayIP: "10.0.0.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1"}},
			{ID: "sw2", Type: "switch", Connections: []string{"r2"}},
		},
	}

	resp := Allocate(req)

	ip1 := findNodeIP(resp, "sw1")
	ip2 := findNodeIP(resp, "sw2")

	if ip1 != "192.168.1.10" {
		t.Errorf("sw1 expected 192.168.1.10, got %s", ip1)
	}
	if ip2 != "10.0.0.10" {
		t.Errorf("sw2 expected 10.0.0.10, got %s", ip2)
	}
}

func TestAllocate_DHCPExclusionRange(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "ap1", Type: "access_point", Connections: []string{"r1"}},
			{ID: "nas1", Type: "nas", Connections: []string{"r1"}},
		},
	}

	resp := Allocate(req)

	if findNodeIP(resp, "ap1") != "192.168.1.20" {
		t.Errorf("ap1 expected .20, got %s", findNodeIP(resp, "ap1"))
	}
	if findNodeIP(resp, "nas1") != "192.168.1.136" {
		t.Errorf("nas1 expected .100, got %s", findNodeIP(resp, "nas1"))
	}
}

func TestAllocate_DottedSubnetMaskKeepsAssignmentsInGateway24(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.0.1", Subnet: "192.168.0.1/255.255.255.0", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server_v2", Connections: []string{"r1"}},
			{ID: "pc1", Type: "pc", Connections: []string{"r1"}},
		},
	}

	resp := Allocate(req)

	assertPrefix(t, findNodeIP(resp, "srv1"), "192.168.0.")
	assertPrefix(t, findNodeIP(resp, "pc1"), "192.168.0.")
}

func TestAllocate_NATServerWANStaysInParentSubnet(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.0.1", Subnet: "192.168.0.1/255.255.255.0", DHCPEnabled: true},
			{ID: "srv1:lan", GatewayIP: "192.168.1.1", Subnet: "192.168.1.1/24", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server_v2", Connections: []string{"r1"}},
			{ID: "pc1", Type: "pc", Connections: []string{"srv1:lan"}},
		},
	}

	resp := Allocate(req)

	assertPrefix(t, findNodeIP(resp, "srv1"), "192.168.0.")
	assertPrefix(t, findNodeIP(resp, "pc1"), "192.168.1.")
	if resp.Routers[1].GatewayIP != "192.168.1.1" {
		t.Fatalf("NAT LAN gateway changed: got %s", resp.Routers[1].GatewayIP)
	}
}

func TestAllocate_SyntheticNATRouterNeverClaimsOwnerWAN(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "srv1:lan", GatewayIP: "192.168.1.1", Subnet: "192.168.1.1/24", DHCPEnabled: true},
			{ID: "r1", GatewayIP: "192.168.0.1", Subnet: "192.168.0.1/255.255.255.0", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server_v2", Connections: []string{"r1", "srv1:lan"}},
			{ID: "pc1", Type: "pc", Connections: []string{"srv1:lan"}},
		},
	}

	resp := Allocate(req)

	assertPrefix(t, findNodeIP(resp, "srv1"), "192.168.0.")
	assertPrefix(t, findNodeIP(resp, "pc1"), "192.168.1.")
}

func TestAllocate_PortGatewayNeverClaimsOwner(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "srv1:eth2", GatewayIP: "192.168.10.1", Subnet: "192.168.10.1/26", DHCPEnabled: true},
			{ID: "r1", GatewayIP: "192.168.0.1", Subnet: "192.168.0.1/24", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "firewall", Connections: []string{"r1", "srv1:eth2"}},
			{ID: "pc1", Type: "pc", Connections: []string{"srv1:eth2"}},
		},
	}

	resp := Allocate(req)

	assertPrefix(t, findNodeIP(resp, "srv1"), "192.168.0.")
	assertPrefix(t, findNodeIP(resp, "pc1"), "192.168.10.")
	if resp.Routers[0].Subnet != "192.168.10.1/26" {
		t.Fatalf("port subnet changed: got %s", resp.Routers[0].Subnet)
	}
}

func TestAllocate_ClassAMaskUsesThe10Network(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "10.25.44.1", Subnet: "10.25.44.1/255.0.0.0", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server_v2", Connections: []string{"r1"}},
		},
	}

	resp := Allocate(req)

	assertPrefix(t, findNodeIP(resp, "srv1"), "10.")
}

func TestAllocate_MultipleServersGetSeparateBlocks(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1", "srv1", "srv2"}},
			{ID: "srv1", Type: "server", Connections: []string{"sw1"},
				VMs: []models.VMDTO{{ID: "vm1"}}},
			{ID: "srv2", Type: "server", Connections: []string{"sw1"},
				VMs: []models.VMDTO{{ID: "vm2"}}},
		},
	}

	resp := Allocate(req)
	ip1 := findNodeIP(resp, "srv1")
	ip2 := findNodeIP(resp, "srv2")

	if ip1 == ip2 {
		t.Fatalf("two servers got same IP: %s", ip1)
	}
	if ip1 == "" || ip2 == "" {
		t.Fatalf("servers must have IPs: srv1=%s, srv2=%s", ip1, ip2)
	}
}

func TestAllocate_NewServerAndVPSGetComputeBlocks(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "fw1", GatewayIP: "10.10.0.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"fw1", "srv1", "vps1"}},
			{ID: "srv1", Type: "server_v2", Connections: []string{"sw1"}, VMs: []models.VMDTO{{ID: "vm1"}}},
			{ID: "vps1", Type: "vps", Connections: []string{"sw1"}, VMs: []models.VMDTO{{ID: "vm2"}}},
		},
	}

	resp := Allocate(req)

	if findNodeIP(resp, "srv1") == "" {
		t.Fatalf("new server did not receive an IP")
	}
	if findNodeIP(resp, "vps1") == "" {
		t.Fatalf("vps did not receive an IP")
	}
	if len(findVMIPs(resp, "srv1")) != 1 || findVMIPs(resp, "srv1")[0] == "" {
		t.Fatalf("server VM did not receive an IP")
	}
	if len(findVMIPs(resp, "vps1")) != 1 || findVMIPs(resp, "vps1")[0] == "" {
		t.Fatalf("vps VM did not receive an IP")
	}
}

func TestAllocate_NonNetworkTypesSkipped(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "gpu1", Type: "gpu", Connections: []string{"r1"}},
			{ID: "cpu1", Type: "cpu", Connections: []string{"r1"}},
			{ID: "pcie1", Type: "pcie", Connections: []string{"r1"}},
			{ID: "hba1", Type: "hba", Connections: []string{"r1"}},
		},
	}

	resp := Allocate(req)
	for _, n := range resp.Nodes {
		if n.AssignedIP != "" {
			t.Errorf("non-network device %s should not have IP, got %s", n.ID, n.AssignedIP)
		}
	}
}

func TestCPUZoneAndNetworkClassification(t *testing.T) {
	zone := GetZone("cpu", nil)
	if zone.BaseOffset != 199 || zone.Step != 1 || zone.CanHostVMs {
		t.Fatalf("unexpected CPU allocation zone: %+v", zone)
	}
	if !NonNetworkTypes["cpu"] {
		t.Fatal("CPU must be classified as a non-network device")
	}
}

func TestAllocate_DefaultGatewayAssigned(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{{ID: "r1"}},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1"}},
		},
	}

	resp := Allocate(req)

	if resp.Routers[0].GatewayIP != "192.168.1.1" {
		t.Errorf("expected default gateway 192.168.1.1, got %s", resp.Routers[0].GatewayIP)
	}
	assertIP(t, resp, "sw1", "192.168.1.10")
}

// ── Helpers ──

func assertIP(t *testing.T, resp models.AllocateResponse, nodeID, expectedIP string) {
	t.Helper()
	ip := findNodeIP(resp, nodeID)
	if ip != expectedIP {
		t.Errorf("node %s: expected IP %s, got %s", nodeID, expectedIP, ip)
	}
}

func assertPrefix(t *testing.T, ip, prefix string) {
	t.Helper()
	if len(ip) < len(prefix) || ip[:len(prefix)] != prefix {
		t.Fatalf("expected IP with prefix %s, got %s", prefix, ip)
	}
}

func findNodeIP(resp models.AllocateResponse, nodeID string) string {
	for _, n := range resp.Nodes {
		if n.ID == nodeID {
			return n.AssignedIP
		}
	}
	return ""
}

func findVMIPs(resp models.AllocateResponse, hostID string) []string {
	for _, n := range resp.Nodes {
		if n.ID == hostID {
			ips := make([]string, len(n.VMs))
			for i, vm := range n.VMs {
				ips[i] = vm.AssignedIP
			}
			return ips
		}
	}
	return nil
}

func TestAllocate_24PortScale(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1", DHCPEnabled: true}, // Uses 70 IPs (.30-.99)
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1"}},
		},
	}

	for i := 1; i <= 24; i++ {
		srvID := fmt.Sprintf("srv%d", i)
		req.Nodes[0].Connections = append(req.Nodes[0].Connections, srvID) // Add to sw1
		req.Nodes = append(req.Nodes, models.NodeDTO{
			ID:          srvID,
			Type:        "server",
			Connections: []string{"sw1"},
			VMs:         []models.VMDTO{{ID: fmt.Sprintf("vm%d", i)}},
		})
	}

	resp := Allocate(req)

	if len(resp.Warnings) > 0 {
		t.Logf("Warnings generated in scale test: %v", resp.Warnings)
	}

	assignedSet := make(map[string]bool)
	hostCount := 0
	vmCount := 0

	for _, n := range resp.Nodes {
		if n.AssignedIP == "" {
			t.Errorf("node %s did not get an IP", n.ID)
		} else {
			t.Logf("Node %s got IP %s", n.ID, n.AssignedIP)
			if assignedSet[n.AssignedIP] {
				t.Errorf("duplicate IP assigned: %s on node %s", n.AssignedIP, n.ID)
			}
			assignedSet[n.AssignedIP] = true
			if n.Type == "server" {
				hostCount++
			}
		}

		for _, vm := range n.VMs {
			if vm.AssignedIP == "" {
				t.Errorf("vm %s under host %s did not get an IP", vm.ID, n.ID)
			} else {
				t.Logf("VM %s under host %s got IP %s", vm.ID, n.ID, vm.AssignedIP)
				if assignedSet[vm.AssignedIP] {
					t.Errorf("duplicate IP assigned to VM: %s on vm %s", vm.AssignedIP, vm.ID)
				}
				assignedSet[vm.AssignedIP] = true
				vmCount++
			}
		}
	}

	if hostCount != 24 {
		t.Errorf("expected 24 hosts allocated, got %d", hostCount)
	}
	if vmCount != 24 {
		t.Errorf("expected 24 VMs allocated, got %d", vmCount)
	}
}

// Two sites behind one Internet node: the walk from each router stops at the
// Internet node, so neither site's devices land in the other's subnet.
func TestAllocate_InternetNodeEndsTheWalk(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "ra", GatewayIP: "192.168.1.1"},
			{ID: "rb", GatewayIP: "10.0.0.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "swa", Type: "switch", Connections: []string{"ra"}},
			{ID: "ma", Type: "modem", Connections: []string{"ra", "inet"}},
			{ID: "inet", Type: "internet", Connections: []string{"ma", "mb"}},
			{ID: "mb", Type: "modem", Connections: []string{"inet", "rb"}},
			{ID: "swb", Type: "switch", Connections: []string{"rb"}},
		},
	}

	resp := Allocate(req)

	assertIP(t, resp, "swa", "192.168.1.10")
	assertIP(t, resp, "swb", "10.0.0.10")
	if ip := findNodeIP(resp, "inet"); ip != "" {
		t.Errorf("the Internet node takes no address, got %s", ip)
	}
	if ip := findNodeIP(resp, "ma"); ip != "" {
		assertPrefix(t, ip, "192.168.1.")
	}
	if ip := findNodeIP(resp, "mb"); ip != "" {
		assertPrefix(t, ip, "10.0.0.")
	}
}

// Two homes behind one Internet node may both use 192.168.1.0/24 with the
// gateway 192.168.1.1: each site is numbered on its own and nothing conflicts.
// The routers come back in the order they were sent.
func TestAllocate_SitesMayShareASubnet(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "rb", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
			{ID: "ra", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
		},
		Nodes: []models.NodeDTO{
			{ID: "ra", Type: "router", Connections: []string{"swa", "ma"}},
			{ID: "swa", Type: "switch", Connections: []string{"ra", "pca"}},
			{ID: "pca", Type: "pc", Connections: []string{"swa"}},
			{ID: "ma", Type: "modem", Connections: []string{"ra", "inet"}},
			{ID: "inet", Type: "internet", Connections: []string{"ma", "mb"}},
			{ID: "mb", Type: "modem", Connections: []string{"inet", "rb"}},
			{ID: "rb", Type: "router", Connections: []string{"mb", "swb"}},
			{ID: "swb", Type: "switch", Connections: []string{"rb", "pcb"}},
			{ID: "pcb", Type: "pc", Connections: []string{"swb"}},
		},
	}

	resp := Allocate(req)

	if len(resp.Conflicts) != 0 {
		t.Fatalf("two sites with the same subnet do not conflict, got %v", resp.Conflicts)
	}
	for i, router := range req.Routers {
		if resp.Routers[i].ID != router.ID {
			t.Fatalf("router %d: expected %s in request order, got %s", i, router.ID, resp.Routers[i].ID)
		}
	}
	for _, router := range resp.Routers {
		if router.GatewayIP != "192.168.1.1" || router.Subnet != "192.168.1.0/24" {
			t.Fatalf("each site keeps its gateway, got %+v", router)
		}
	}
	for _, id := range []string{"swa", "swb"} {
		assertIP(t, resp, id, "192.168.1.10")
	}
	if a, b := findNodeIP(resp, "pca"), findNodeIP(resp, "pcb"); a == "" || a != b {
		t.Fatalf("each site numbers its PC on its own, got %q and %q", a, b)
	}
	if a, b := findNodeIP(resp, "ma"), findNodeIP(resp, "mb"); a == "" || a != b {
		t.Fatalf("each site numbers its modem on its own, got %q and %q", a, b)
	}
	for _, router := range resp.Routers {
		if router.Assigned != resp.Routers[0].Assigned {
			t.Fatalf("each site counts only its own addresses, got %+v", resp.Routers)
		}
	}
}

// Two routers on one LAN with the same gateway still conflict.
func TestAllocate_SameGatewayOnOneLANConflicts(t *testing.T) {
	resp := Allocate(models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "ra", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
			{ID: "rb", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
		},
		Nodes: []models.NodeDTO{
			{ID: "ra", Type: "router", Connections: []string{"sw"}},
			{ID: "sw", Type: "switch", Connections: []string{"ra", "rb"}},
			{ID: "rb", Type: "router", Connections: []string{"sw"}},
		},
	})

	if messages := conflictsFor(resp, "rb"); len(messages) == 0 || !strings.Contains(messages[0], "gateway IP 192.168.1.1 conflicts with ra") {
		t.Fatalf("expected the shared gateway to conflict, got %v", resp.Conflicts)
	}
}

// A host's second NIC on a router port network takes the host number of the
// host's own address there; when that one is taken, an address of the nic zone.
func TestAllocate_SecondNICMirrorsItsHost(t *testing.T) {
	request := func(nodes ...models.NodeDTO) models.AllocateRequest {
		return models.AllocateRequest{
			Routers: []models.RouterDTO{
				{ID: "r1", GatewayIP: "192.168.1.1"},
				{ID: "r1:eth2", GatewayIP: "10.0.20.1", Subnet: "10.0.20.1/24"},
			},
			Nodes: append([]models.NodeDTO{
				{ID: "r1", Type: "router", Connections: []string{"swa", "r1:eth2"}},
				{ID: "swa", Type: "switch", Connections: []string{"r1", "srv"}},
				{ID: "swb", Type: "switch", Connections: []string{"r1:eth2", "srv:nic-1"}},
				{ID: "srv", Type: "server", Connections: []string{"swa"}, ExistingIP: "192.168.1.150", Mode: models.ModeStatic},
				{ID: "srv:nic-1", Type: "nic", Connections: []string{"swb"}, MirrorOf: "srv"},
			}, nodes...),
		}
	}

	resp := Allocate(request())
	assertIP(t, resp, "srv", "192.168.1.150")
	assertIP(t, resp, "srv:nic-1", "10.0.20.150")
	assertIP(t, resp, "swb", "10.0.20.10")

	taken := Allocate(request(models.NodeDTO{ID: "pc", Type: "pc", Connections: []string{"swb"}, ExistingIP: "10.0.20.150", Mode: models.ModeStatic}))
	assertIP(t, taken, "pc", "10.0.20.150")
	assertIP(t, taken, "srv:nic-1", "10.0.20.90")
}

func TestAllocate_DHCPOffWarningCountsDevices(t *testing.T) {
	for _, tc := range []struct {
		clients int
		want    string
	}{
		{1, "1 device expects an address from DHCP, but DHCP is off on this network"},
		{2, "2 devices expect an address from DHCP, but DHCP is off on this network"},
	} {
		resp := Allocate(models.AllocateRequest{
			Routers: []models.RouterDTO{{ID: "r1", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"}},
			Nodes:   []models.NodeDTO{{ID: "pc1", Type: "pc", Connections: []string{"r1"}, Mode: models.ModeDHCP, DHCPClients: tc.clients - 1}},
		})
		found := false
		for _, warning := range resp.Warnings {
			found = found || warning.Message == tc.want
		}
		if !found {
			t.Errorf("%d clients: want warning %q, got %v", tc.clients, tc.want, resp.Warnings)
		}
	}
}
