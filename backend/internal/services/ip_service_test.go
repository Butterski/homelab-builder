package services

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// skipWithoutIPAM skips tests that require the hlbIPAM service to be running.
// In Docker-compose test mode, IPAM_URL is set; locally it is usually absent.
func skipWithoutIPAM(t *testing.T) {
	t.Helper()
	if os.Getenv("IPAM_URL") == "" {
		t.Skip("skipping: IPAM_URL not set (hlbIPAM not running)")
	}
}

// ─── Test helpers ────────────────────────────────────────────────────────────

func createNode(t *testing.T, db *gorm.DB, buildID uuid.UUID, hwType, name, ip string) models.Node {
	t.Helper()
	n := models.Node{
		BuildID: buildID,
		Type:    hwType,
		Name:    name,
		IP:      ip,
		Details: json.RawMessage("{}"),
	}
	if err := db.Create(&n).Error; err != nil {
		t.Fatalf("createNode(%s): %v", name, err)
	}
	return n
}

func connectNodes(t *testing.T, db *gorm.DB, buildID, srcID, dstID uuid.UUID) {
	t.Helper()
	e := models.Edge{
		BuildID:      buildID,
		SourceNodeID: srcID,
		TargetNodeID: dstID,
		Type:         "ethernet",
	}
	if err := db.Create(&e).Error; err != nil {
		t.Fatalf("connectNodes: %v", err)
	}
}

func connectNodesWithMeta(t *testing.T, db *gorm.DB, buildID, srcID, dstID uuid.UUID, sourceHandle, targetHandle, direction string) {
	t.Helper()
	e := models.Edge{
		BuildID:      buildID,
		SourceNodeID: srcID,
		TargetNodeID: dstID,
		SourceHandle: sourceHandle,
		TargetHandle: targetHandle,
		Type:         "ethernet",
		Direction:    direction,
	}
	if err := db.Create(&e).Error; err != nil {
		t.Fatalf("connectNodesWithMeta: %v", err)
	}
}

func fetchIP(t *testing.T, db *gorm.DB, nodeID uuid.UUID) string {
	t.Helper()
	var n models.Node
	if err := db.First(&n, "id = ?", nodeID).Error; err != nil {
		t.Fatalf("fetchIP: %v", err)
	}
	return n.IP
}

func fetchDetails(t *testing.T, db *gorm.DB, nodeID uuid.UUID) map[string]any {
	t.Helper()
	var n models.Node
	if err := db.First(&n, "id = ?", nodeID).Error; err != nil {
		t.Fatalf("fetchDetails: %v", err)
	}
	var details map[string]any
	if err := json.Unmarshal(n.Details, &details); err != nil {
		t.Fatalf("unmarshal details: %v", err)
	}
	return details
}

func setDetails(t *testing.T, db *gorm.DB, node *models.Node, details map[string]any) {
	t.Helper()
	payload, err := json.Marshal(details)
	if err != nil {
		t.Fatalf("marshal details: %v", err)
	}
	node.Details = payload
	if err := db.Save(node).Error; err != nil {
		t.Fatalf("save details: %v", err)
	}
}

func newBuildID(t *testing.T, db *gorm.DB) uuid.UUID {
	t.Helper()
	user := models.User{Email: uuid.NewString() + "@test.com", Name: "T", GoogleID: uuid.NewString()}
	if err := db.Create(&user).Error; err != nil {
		t.Fatalf("newBuildID: create user: %v", err)
	}
	build := models.Build{UserID: user.ID, Name: "test"}
	if err := db.Create(&build).Error; err != nil {
		t.Fatalf("newBuildID: create build: %v", err)
	}
	return build.ID
}

// ─── Integration tests (require hlbIPAM to be running) ──────────────────────

func TestCalculateNetwork_NoNodes(t *testing.T) {
	skipWithoutIPAM(t)
	svc := NewIPService(testTx(t))
	if err := svc.CalculateNetwork(uuid.New()); err != nil {
		t.Errorf("expected nil error for empty build, got: %v", err)
	}
}

func TestCalculateNetwork_RouterWithNoIP_GetsDefault192168(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "")

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, router.ID); ip != "192.168.1.1" {
		t.Errorf("expected router IP 192.168.1.1, got %q", ip)
	}
}

func TestCalculateNetwork_SingleRouter_ConnectedNodesGetSubnetIPs(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	sw := createNode(t, tx, buildID, "switch", "Switch", "")
	server := createNode(t, tx, buildID, "server", "Server", "")

	connectNodes(t, tx, buildID, router.ID, sw.ID)
	connectNodes(t, tx, buildID, sw.ID, server.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	swIP := fetchIP(t, tx, sw.ID)
	serverIP := fetchIP(t, tx, server.ID)

	if swIP == "" {
		t.Error("switch should have an IP, got empty")
	}
	if serverIP == "" {
		t.Error("server should have an IP, got empty")
	}
	if swIP == serverIP {
		t.Errorf("switch and server must not share IP %q", swIP)
	}
	if swIP != "192.168.1.10" {
		t.Errorf("switch expected 192.168.1.10, got %q", swIP)
	}
	if serverIP != "192.168.1.100" {
		t.Errorf("server expected 192.168.1.100, got %q", serverIP)
	}
}

func TestCalculateNetwork_OrphanNodes_GetNoIP(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	connected := createNode(t, tx, buildID, "switch", "Connected Switch", "")
	orphan := createNode(t, tx, buildID, "server", "Orphan Server", "")

	connectNodes(t, tx, buildID, router.ID, connected.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, connected.ID); ip == "" {
		t.Error("connected switch should have an IP")
	}
	if ip := fetchIP(t, tx, orphan.ID); ip != "" {
		t.Errorf("orphan server should have no IP, got %q", ip)
	}
}

func TestCalculateNetwork_TwoRouters_IndependentSubnets(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	routerA := createNode(t, tx, buildID, "router", "Router A", "192.168.0.1")
	swA := createNode(t, tx, buildID, "switch", "Switch A", "")
	routerB := createNode(t, tx, buildID, "router", "Router B", "192.168.2.1")
	swB := createNode(t, tx, buildID, "switch", "Switch B", "")

	connectNodes(t, tx, buildID, routerA.ID, swA.ID)
	connectNodes(t, tx, buildID, routerB.ID, swB.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	ipA := fetchIP(t, tx, swA.ID)
	ipB := fetchIP(t, tx, swB.ID)

	if ipA != "192.168.0.10" {
		t.Errorf("Switch A expected 192.168.0.10, got %q", ipA)
	}
	if ipB != "192.168.2.10" {
		t.Errorf("Switch B expected 192.168.2.10, got %q", ipB)
	}
}

func TestCalculateNetwork_NATServerWANStaysInParent24(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.0.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.255.255.0",
	})
	server := createNode(t, tx, buildID, "server_v2", "NAT Server", "192.168.3.136")
	setDetails(t, tx, &server, map[string]any{
		"nat_enabled":  true,
		"dhcp_enabled": true,
		"address_mode": "static",
	})
	pc := createNode(t, tx, buildID, "pc", "PC", "")

	connectNodes(t, tx, buildID, router.ID, server.ID)
	connectNodes(t, tx, buildID, server.ID, pc.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if ip := fetchIP(t, tx, server.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("server WAN should stay inside router /24, got %q", ip)
	}
	serverDetails := fetchDetails(t, tx, server.ID)
	lanGateway, _ := serverDetails["lan_gateway_ip"].(string)
	lanSubnet, _ := serverDetails["lan_subnet"].(string)
	if !hasPrefix(lanGateway, "192.168.1.") {
		t.Fatalf("server LAN gateway should use the next /24, got gateway=%q subnet=%q", lanGateway, lanSubnet)
	}
	if ip := fetchIP(t, tx, pc.ID); !hasPrefix(ip, "192.168.1.") {
		t.Fatalf("downstream PC should use NAT LAN subnet, got %q", ip)
	}
	interfaces, ok := serverDetails["interfaces"].([]any)
	if !ok || len(interfaces) < 2 {
		t.Fatalf("NAT server should persist WAN/LAN interfaces, got %#v", serverDetails["interfaces"])
	}
}

func TestCalculateNetwork_FirewallOnlyStaysInParentSubnet(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.0.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.255.255.0",
	})
	firewall := createNode(t, tx, buildID, "firewall", "Firewall", "")
	setDetails(t, tx, &firewall, map[string]any{
		"firewall_enabled": true,
		"dhcp_enabled":     true,
	})
	pc := createNode(t, tx, buildID, "pc", "PC", "")

	connectNodes(t, tx, buildID, router.ID, firewall.ID)
	connectNodes(t, tx, buildID, firewall.ID, pc.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if ip := fetchIP(t, tx, firewall.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("firewall-only device should get parent subnet IP, got %q", ip)
	}
	if ip := fetchIP(t, tx, pc.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("PC behind firewall-only device should stay in parent subnet, got %q", ip)
	}
}

func TestCalculateNetwork_NATAutoOnlyPropagatesFromBottomPorts(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.0.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.255.255.0",
	})
	server := createNode(t, tx, buildID, "server_v2", "NAT Server", "")
	setDetails(t, tx, &server, map[string]any{
		"nat_enabled":  true,
		"dhcp_enabled": true,
	})
	topSwitch := createNode(t, tx, buildID, "switch", "Top Switch", "")
	bottomPC := createNode(t, tx, buildID, "pc", "Bottom PC", "")

	connectNodesWithMeta(t, tx, buildID, router.ID, server.ID, "source-0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, topSwitch.ID, server.ID, "source-0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, server.ID, bottomPC.ID, "source-0", "target-0", "auto")

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if ip := fetchIP(t, tx, server.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("server WAN should stay in parent subnet, got %q", ip)
	}
	if ip := fetchIP(t, tx, topSwitch.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("top-port switch should stay in parent subnet, got %q", ip)
	}
	if ip := fetchIP(t, tx, bottomPC.ID); !hasPrefix(ip, "192.168.1.") {
		t.Fatalf("bottom-port PC should receive NAT child subnet, got %q", ip)
	}
}

func TestCalculateNetwork_EdgeDirectionOverridesPortDefault(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.0.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.255.255.0",
	})
	server := createNode(t, tx, buildID, "server_v2", "NAT Server", "")
	setDetails(t, tx, &server, map[string]any{
		"nat_enabled":  true,
		"dhcp_enabled": true,
	})
	forcedLAN := createNode(t, tx, buildID, "pc", "Forced LAN PC", "")
	forcedWAN := createNode(t, tx, buildID, "pc", "Forced WAN PC", "")

	connectNodesWithMeta(t, tx, buildID, router.ID, server.ID, "source-0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, forcedLAN.ID, server.ID, "source-0", "target-0", "lan")
	connectNodesWithMeta(t, tx, buildID, server.ID, forcedWAN.ID, "source-0", "target-0", "wan")

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if ip := fetchIP(t, tx, forcedLAN.ID); !hasPrefix(ip, "192.168.1.") {
		t.Fatalf("explicit LAN edge should override top-port default, got %q", ip)
	}
	if ip := fetchIP(t, tx, forcedWAN.ID); !hasPrefix(ip, "192.168.0.") {
		t.Fatalf("explicit WAN edge should override bottom-port default, got %q", ip)
	}
}

func TestCalculateNetwork_ClassAMaskKeepsAssignmentsInside10Network(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "10.25.44.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.0.0.0",
	})
	server := createNode(t, tx, buildID, "server_v2", "Server", "")

	connectNodes(t, tx, buildID, router.ID, server.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, server.ID); !hasPrefix(ip, "10.") {
		t.Fatalf("server should stay inside 10.0.0.0/8, got %q", ip)
	}
}

func TestCalculateNetwork_RouterIPPreserved(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "10.0.0.1")
	sw := createNode(t, tx, buildID, "switch", "Switch", "")
	connectNodes(t, tx, buildID, router.ID, sw.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, router.ID); ip != "10.0.0.1" {
		t.Errorf("router IP should remain 10.0.0.1, got %q", ip)
	}
	if swIP := fetchIP(t, tx, sw.ID); !hasPrefix(swIP, "10.0.0.") {
		t.Errorf("switch should be in 10.0.0.x, got %q", swIP)
	}
}

func TestCalculateNetwork_NonNetworkTypes_SkipIP(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	gpu := createNode(t, tx, buildID, "gpu", "GPU", "")
	cpu := createNode(t, tx, buildID, "cpu", "CPU", "")
	pcie := createNode(t, tx, buildID, "pcie", "PCIe Card", "")
	disk := createNode(t, tx, buildID, "disk", "Disk", "")

	connectNodes(t, tx, buildID, router.ID, gpu.ID)
	connectNodes(t, tx, buildID, router.ID, cpu.ID)
	connectNodes(t, tx, buildID, router.ID, pcie.ID)
	connectNodes(t, tx, buildID, router.ID, disk.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, gpu.ID); ip != "" {
		t.Errorf("GPU should never get an IP, got %q", ip)
	}
	if ip := fetchIP(t, tx, cpu.ID); ip != "" {
		t.Errorf("CPU should never get an IP, got %q", ip)
	}
	if ip := fetchIP(t, tx, pcie.ID); ip != "" {
		t.Errorf("PCIe card should never get an IP, got %q", ip)
	}
	if ip := fetchIP(t, tx, disk.ID); ip != "" {
		t.Errorf("Disk should never get an IP, got %q", ip)
	}
}

func TestCalculateNetwork_VMsGetSubnetIPs(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	server := createNode(t, tx, buildID, "server", "Server", "")

	vm := models.VirtualMachine{
		NodeID: server.ID,
		Name:   "nginx",
		Type:   "container",
		Status: "stopped",
	}
	if err := tx.Create(&vm).Error; err != nil {
		t.Fatalf("create vm: %v", err)
	}

	connectNodes(t, tx, buildID, router.ID, server.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	serverIP := fetchIP(t, tx, server.ID)
	if serverIP == "" {
		t.Fatal("server should have an IP")
	}

	var updatedVM models.VirtualMachine
	if err := tx.First(&updatedVM, "id = ?", vm.ID).Error; err != nil {
		t.Fatalf("reload vm: %v", err)
	}
	if !hasPrefix(updatedVM.IP, "192.168.1.") {
		t.Errorf("VM should be in 192.168.1.x, got %q (server has %q)", updatedVM.IP, serverIP)
	}
	if updatedVM.IP == serverIP {
		t.Errorf("VM must not share IP %q with its host", serverIP)
	}
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

func hasPrefix(s, prefix string) bool {
	return len(s) >= len(prefix) && s[:len(prefix)] == prefix
}

// ─── Rack node tests ──────────────────────────────────────────────────────────

func TestCalculateNetwork_RackNode_SkippedForIP(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	rack := createNode(t, tx, buildID, "rack", "Main Rack", "")

	connectNodes(t, tx, buildID, router.ID, rack.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, rack.ID); ip != "" {
		t.Errorf("rack should never get an IP, got %q", ip)
	}
}

func TestCalculateNetwork_DeviceInsideRack_GetsIP(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	// Create a switch that is "inside" a rack - it has a parent_id on the model
	// but for IP assignment, parent_id doesn't matter; connectivity (edges) does
	sw := createNode(t, tx, buildID, "switch", "Rack Switch", "")
	rack := createNode(t, tx, buildID, "rack", "Main Rack", "")
	// Set the switch's parent to the rack
	sw.ParentID = &rack.ID
	if err := tx.Save(&sw).Error; err != nil {
		t.Fatalf("set parent_id: %v", err)
	}

	// Connect the switch directly to the router (through the rack logically)
	connectNodes(t, tx, buildID, router.ID, sw.ID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ip := fetchIP(t, tx, sw.ID); ip == "" {
		t.Error("switch inside rack should have an IP")
	}
	if ip := fetchIP(t, tx, rack.ID); ip != "" {
		t.Errorf("rack should never get an IP, got %q", ip)
	}
}

// portGatewayTopology is a router whose eth1 serves 192.168.10.0/24: a switch
// with a PC behind eth1, a NAS on eth0.
func portGatewayTopology(t *testing.T, db *gorm.DB, buildID uuid.UUID) (router, sw, pc, nas models.Node) {
	t.Helper()
	router = createNode(t, db, buildID, "router", "Router", "192.168.1.1")
	setDetails(t, db, &router, map[string]any{
		"dhcp_enabled": true,
		"subnet_mask":  "255.255.255.0",
		"ports":        4,
		"port_config": map[string]any{
			"eth1": map[string]any{"role": "lan", "address": "192.168.10.1/24", "dhcp": true},
		},
	})
	sw = createNode(t, db, buildID, "switch", "Switch", "")
	pc = createNode(t, db, buildID, "pc", "PC", "")
	nas = createNode(t, db, buildID, "nas", "NAS", "")
	connectNodesWithMeta(t, db, buildID, router.ID, sw.ID, "eth1", "target-0", "auto")
	connectNodesWithMeta(t, db, buildID, sw.ID, pc.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, db, buildID, router.ID, nas.ID, "eth0", "target-0", "auto")
	return router, sw, pc, nas
}

func TestPlanIPAM_PortSubnetBecomesGateway(t *testing.T) {
	tx := testTx(t)
	buildID := newBuildID(t, tx)
	router, sw, _, nas := portGatewayTopology(t, tx, buildID)
	nodes, edges, err := loadTopology(tx, buildID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	plan := planIPAM(nodes, edges)
	rid := router.ID.String() + ":eth1"
	var port *ipamRouter
	for i := range plan.request.Routers {
		if plan.request.Routers[i].ID == rid {
			port = &plan.request.Routers[i]
		}
	}
	if port == nil {
		t.Fatalf("no port gateway %s in %+v", rid, plan.request.Routers)
	}
	if port.GatewayIP != "192.168.10.1" || port.Subnet != "192.168.10.1/24" || !port.DHCPEnabled {
		t.Fatalf("unexpected port gateway %+v", *port)
	}
	if ref := plan.portByRouterID[rid]; ref.nodeID != router.ID.String() || ref.handle != "eth1" {
		t.Fatalf("unexpected port lookup %+v", ref)
	}
	for _, node := range plan.request.Nodes {
		switch node.ID {
		case sw.ID.String():
			if len(node.Connections) == 0 || node.Connections[0] != rid {
				t.Fatalf("switch should hang off %s, got %v", rid, node.Connections)
			}
		case nas.ID.String():
			if len(node.Connections) != 1 || node.Connections[0] != router.ID.String() {
				t.Fatalf("NAS should stay on the router, got %v", node.Connections)
			}
		case router.ID.String():
			for _, neighbor := range node.Connections {
				if neighbor == sw.ID.String() {
					t.Fatalf("router should not reach the switch on eth1 directly: %v", node.Connections)
				}
			}
		}
	}
}

func TestCalculateNetwork_PortSubnetServesDevicesBehindIt(t *testing.T) {
	skipWithoutIPAM(t)
	tx := testTx(t)
	svc := NewIPService(tx)
	buildID := newBuildID(t, tx)
	router, sw, pc, nas := portGatewayTopology(t, tx, buildID)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if ip := fetchIP(t, tx, router.ID); ip != "192.168.1.1" {
		t.Fatalf("router address changed: %q", ip)
	}
	for name, id := range map[string]uuid.UUID{"switch": sw.ID, "pc": pc.ID} {
		if ip := fetchIP(t, tx, id); !hasPrefix(ip, "192.168.10.") {
			t.Fatalf("%s behind eth1 should be in 192.168.10.0/24, got %q", name, ip)
		}
	}
	if ip := fetchIP(t, tx, nas.ID); !hasPrefix(ip, "192.168.1.") {
		t.Fatalf("NAS on eth0 should stay in 192.168.1.0/24, got %q", ip)
	}

	networks, _ := fetchDetails(t, tx, router.ID)["port_networks"].(map[string]any)
	eth1, _ := networks["eth1"].(map[string]any)
	if eth1["ip"] != "192.168.10.1" || eth1["subnet"] != "192.168.10.1/24" {
		t.Fatalf("unexpected port_networks: %v", networks)
	}
	if pool, _ := eth1["dhcp_pool"].(map[string]any); pool == nil || !hasPrefix(pool["start"].(string), "192.168.10.") {
		t.Fatalf("expected a DHCP pool on eth1, got %v", eth1["dhcp_pool"])
	}

	// Without the port address the key goes away and eth1 joins the router's subnet.
	setDetails(t, tx, &router, map[string]any{"dhcp_enabled": true, "subnet_mask": "255.255.255.0", "ports": 4})
	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("recalculate: %v", err)
	}
	if _, ok := fetchDetails(t, tx, router.ID)["port_networks"]; ok {
		t.Fatal("stale port_networks was kept")
	}
	if ip := fetchIP(t, tx, pc.ID); !hasPrefix(ip, "192.168.1.") {
		t.Fatalf("pc should fall back to 192.168.1.0/24, got %q", ip)
	}
}
