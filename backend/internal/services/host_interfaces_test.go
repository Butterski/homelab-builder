package services

import (
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

// multiNICTopology is a router whose eth2 serves 10.0.20.0/24: switch A on
// eth0 holds the NAS uplink, switch B on eth2 holds an access point and the NAS's NIC 2.
// The NAS also has a BMC without a cable.
func multiNICTopology(t *testing.T) (svc *IPService, buildID uuid.UUID, router, nas, ap models.Node) {
	t.Helper()
	tx := testTx(t)
	svc = NewIPService(tx)
	buildID = newBuildID(t, tx)
	router = createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	setDetails(t, tx, &router, map[string]any{
		"dhcp_enabled": true, "subnet_mask": "255.255.255.0", "ports": 4,
		"port_config": map[string]any{"eth2": map[string]any{"role": "lan", "address": "10.0.20.1/24", "dhcp": true}},
	})
	swA := createNode(t, tx, buildID, "switch", "Switch A", "")
	swB := createNode(t, tx, buildID, "switch", "Switch B", "")
	ap = createNode(t, tx, buildID, "access_point", "AP", "")
	nas = createNode(t, tx, buildID, "nas", "NAS", "")
	setDetails(t, tx, &nas, map[string]any{
		"nic_count": 2, "bmc": true,
		"host_ifaces": map[string]any{"nic-1": map[string]any{"mac": "aa:bb:cc:dd:ee:01", "role": "storage"}},
	})
	connectNodesWithMeta(t, tx, buildID, router.ID, swA.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, router.ID, swB.ID, "eth2", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, swB.ID, ap.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, swA.ID, nas.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, swB.ID, nas.ID, "eth1", "nic-1", "auto")
	return svc, buildID, router, nas, ap
}

func lastOctet(ip string) string {
	return ip[strings.LastIndex(ip, ".")+1:]
}

func TestCalculateNetwork_SecondNICJoinsItsOwnNetwork(t *testing.T) {
	skipWithoutIPAM(t)
	svc, buildID, router, nas, ap := multiNICTopology(t)

	if err := svc.CalculateNetwork(buildID); err != nil {
		t.Fatalf("calculate: %v", err)
	}
	if ip := fetchIP(t, svc.db, ap.ID); !hasPrefix(ip, "10.0.20.") {
		t.Fatalf("the AP behind eth2 must stay in 10.0.20.0/24, got %q", ip)
	}
	nasIP := fetchIP(t, svc.db, nas.ID)
	if !hasPrefix(nasIP, "192.168.1.") {
		t.Fatalf("the NAS uplink stays in the router's LAN, got %q", nasIP)
	}
	addresses, _ := fetchDetails(t, svc.db, nas.ID)["iface_addresses"].(map[string]any)
	nic, _ := addresses["nic-1"].(map[string]any)
	nicIP, _ := nic["ip"].(string)
	if !hasPrefix(nicIP, "10.0.20.") || lastOctet(nicIP) != lastOctet(nasIP) {
		t.Fatalf("NIC 2 should mirror %s in 10.0.20.0/24, got %v", nasIP, addresses)
	}
	if nic["network_id"] != router.ID.String()+":eth2" {
		t.Fatalf("NIC 2 should be in the eth2 network, got %v", nic["network_id"])
	}
	if _, ok := addresses["bmc"]; ok {
		t.Fatalf("an uncabled BMC gets no address: %v", addresses)
	}

	plan, err := svc.AddressPlan(buildID)
	if err != nil {
		t.Fatalf("address plan: %v", err)
	}
	entries := map[string]AddressEntry{}
	for _, entry := range plan.Entries {
		entries[entry.ID] = entry
	}
	nicEntry, ok := entries[nas.ID.String()+":nic-1"]
	if !ok || nicEntry.Kind != "interface" || nicEntry.Name != "NAS · NIC 2" || nicEntry.Type != "nic" ||
		nicEntry.HostID != nas.ID.String() || nicEntry.IP != nicIP || nicEntry.Mode != addressModeAuto ||
		nicEntry.NetworkID == nil || *nicEntry.NetworkID != router.ID.String()+":eth2" {
		t.Fatalf("unexpected NIC entry %+v", nicEntry)
	}
	bmcEntry, ok := entries[nas.ID.String()+":bmc"]
	if !ok || bmcEntry.Name != "NAS · BMC" || bmcEntry.Type != "bmc" || bmcEntry.IP != "" || bmcEntry.NetworkID != nil {
		t.Fatalf("unexpected BMC entry %+v", bmcEntry)
	}

	nodes, edges, err := loadTopology(svc.db, buildID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	found := false
	build := &models.Build{Nodes: nodes, Edges: edges}
	for _, host := range collectHosts(plan, build, buildLabels(build)) {
		if host.ID != nas.ID.String()+":nic-1" {
			continue
		}
		found = true
		if host.Label != "nas-nic2" || host.IP != nicIP || host.MAC != "aa:bb:cc:dd:ee:01" || host.NetworkID != router.ID.String()+":eth2" {
			t.Fatalf("unexpected interface host %+v", host)
		}
	}
	if !found {
		t.Fatal("the network files do not list NIC 2")
	}
}

func TestPlanIPAM_BondedUplinkSendsNoInterface(t *testing.T) {
	tx := testTx(t)
	buildID := newBuildID(t, tx)
	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	sw := createNode(t, tx, buildID, "switch", "Switch", "")
	nas := createNode(t, tx, buildID, "nas", "NAS", "")
	setDetails(t, tx, &nas, map[string]any{
		"nic_count": 2,
		"bonds":     []any{map[string]any{"name": "bond0", "mode": "802.3ad", "members": []any{"nic-1", "target-0"}}},
	})
	connectNodesWithMeta(t, tx, buildID, router.ID, sw.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, sw.ID, nas.ID, "eth0", "target-0", "auto")
	connectNodesWithMeta(t, tx, buildID, sw.ID, nas.ID, "eth1", "nic-1", "auto")
	nodes, edges, err := loadTopology(tx, buildID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}

	plan := planIPAM(nodes, edges)
	for _, node := range plan.request.Nodes {
		if strings.HasPrefix(node.ID, nas.ID.String()+":") {
			t.Fatalf("a bond of the uplink and NIC 2 is the NAS itself, got %+v", node)
		}
		if node.ID == nas.ID.String() && (len(node.Connections) != 1 || node.Connections[0] != sw.ID.String()) {
			t.Fatalf("the NAS should reach the switch once, got %v", node.Connections)
		}
	}
}

func multiNICNodes() (sw, host NodeDTO) {
	sw = NodeDTO{ID: uuid.NewString(), Type: "switch", Name: "Switch", Details: map[string]any{"ports": float64(4)}}
	host = NodeDTO{ID: uuid.NewString(), Type: "server_v2", Name: "PVE", Details: map[string]any{"nic_count": float64(2)}}
	return sw, host
}

func TestValidateEdgeEndpoints_SecondCableThroughAnExtraNIC(t *testing.T) {
	sw, host := multiNICNodes()
	nodes := []NodeDTO{sw, host}
	uplink := EdgeDTO{Source: sw.ID, SourceHandle: "eth0", Target: host.ID, TargetHandle: TargetHandle, Type: "ethernet"}

	second := EdgeDTO{Source: sw.ID, SourceHandle: "eth1", Target: host.ID, TargetHandle: "nic-1", Type: "ethernet"}
	if err := validateEdgeEndpoints(nodes, []EdgeDTO{uplink, second}); err != nil {
		t.Fatalf("a second cable through nic-1 is allowed: %v", err)
	}

	duplicate := EdgeDTO{Source: sw.ID, SourceHandle: "eth1", Target: host.ID, TargetHandle: "eth0", Type: "ethernet"}
	if err := validateEdgeEndpoints(nodes, []EdgeDTO{uplink, duplicate}); err == nil || !strings.Contains(err.Error(), "duplicate connection between") {
		t.Fatalf("a second cable without an extra interface is a duplicate, got %v", err)
	}

	missing := EdgeDTO{Source: sw.ID, SourceHandle: "eth1", Target: host.ID, TargetHandle: "nic-3", Type: "ethernet"}
	if err := validateEdgeEndpoints(nodes, []EdgeDTO{uplink, missing}); err == nil || !strings.Contains(err.Error(), "port nic-3 does not exist on PVE") {
		t.Fatalf("nic-3 does not exist with nic_count 2, got %v", err)
	}

	bmc := EdgeDTO{Source: sw.ID, SourceHandle: "eth1", Target: host.ID, TargetHandle: "bmc", Type: "ethernet"}
	if err := validateEdgeEndpoints(nodes, []EdgeDTO{uplink, bmc}); err == nil || !strings.Contains(err.Error(), "port bmc does not exist on PVE") {
		t.Fatalf("bmc does not exist without details.bmc, got %v", err)
	}
}

func TestValidateHostInterfaces_Messages(t *testing.T) {
	bond := func(name, mode string, members ...any) map[string]any {
		return map[string]any{"name": name, "mode": mode, "members": members}
	}
	cases := []struct {
		nodeType string
		details  map[string]any
		want     string
	}{
		{"switch", map[string]any{"bmc": true}, "Box: only servers, NAS, PCs, mini PCs and SBCs take extra network interfaces"},
		{"nas", map[string]any{"nic_count": float64(5)}, "Box: nic_count must be a whole number from 1 to 4"},
		{"nas", map[string]any{"nic_count": 1.5}, "Box: nic_count must be a whole number from 1 to 4"},
		{"nas", map[string]any{"nic_count": float64(2), "host_ifaces": map[string]any{"nic-2": map[string]any{}}}, "Box: nic-2 is not an interface of this device"},
		{"nas", map[string]any{"host_ifaces": map[string]any{"bmc": map[string]any{}}}, "Box: bmc is not an interface of this device"},
		{"nas", map[string]any{"nic_count": float64(2), "host_ifaces": map[string]any{"nic-1": map[string]any{"mode": "magic"}}}, "Box: interface nic-1 has an unknown address mode"},
		{"nas", map[string]any{"nic_count": float64(2), "host_ifaces": map[string]any{"nic-1": map[string]any{"mode": "static"}}}, "Box: interface nic-1 is static and needs an IPv4 address"},
		{"nas", map[string]any{"bmc": true, "host_ifaces": map[string]any{"bmc": map[string]any{"mac": "zz:11"}}}, "Box: interface bmc has an invalid MAC address"},
		{"nas", map[string]any{"bmc": true, "host_ifaces": map[string]any{"bmc": map[string]any{"role": "uplink"}}}, "Box: interface bmc has an unknown role"},
		{"nas", map[string]any{"bmc": true, "host_ifaces": map[string]any{"bmc": map[string]any{"comment": strings.Repeat("x", 81)}}}, "Box: the comment of bmc is longer than 80 characters"},
		{"nas", map[string]any{"nic_count": float64(4), "bonds": []any{
			bond("bond0", "802.3ad", "target-0", "nic-1"), bond("bond1", "802.3ad", "nic-2", "nic-3"),
			bond("bond2", "802.3ad", "target-0", "nic-1"), bond("bond3", "802.3ad", "target-0", "nic-1"), bond("bond4", "802.3ad", "target-0", "nic-1"),
		}}, "Box: at most 4 bonds"},
		{"nas", map[string]any{"nic_count": float64(2), "bonds": []any{bond("bond9", "802.3ad", "target-0", "nic-1")}}, "Box: bond9 needs a name bond0 to bond7, used once"},
		{"nas", map[string]any{"nic_count": float64(4), "bonds": []any{bond("bond0", "802.3ad", "target-0", "nic-1"), bond("bond0", "802.3ad", "nic-2", "nic-3")}}, "Box: bond0 needs a name bond0 to bond7, used once"},
		{"nas", map[string]any{"nic_count": float64(2), "bonds": []any{bond("bond0", "round-robin", "target-0", "nic-1")}}, "Box: bond0 has an unknown mode"},
		{"nas", map[string]any{"nic_count": float64(2), "bonds": []any{bond("bond0", "802.3ad", "target-0")}}, "Box: bond0 needs 2 to 4 members from its own NICs"},
		{"nas", map[string]any{"nic_count": float64(2), "bmc": true, "bonds": []any{bond("bond0", "802.3ad", "target-0", "bmc")}}, "Box: bond0 needs 2 to 4 members from its own NICs"},
		{"nas", map[string]any{"nic_count": float64(2), "bonds": []any{bond("bond0", "802.3ad", "target-0", "nic-2")}}, "Box: bond0 needs 2 to 4 members from its own NICs"},
		{"nas", map[string]any{"nic_count": float64(3), "bonds": []any{bond("bond0", "802.3ad", "target-0", "nic-1"), bond("bond1", "active-backup", "nic-1", "nic-2")}}, "Box: nic-1 is in two bonds"},
	}
	for _, tc := range cases {
		err := validateHostInterfaces([]NodeDTO{{ID: uuid.NewString(), Type: tc.nodeType, Name: "Box", Details: tc.details}})
		if err == nil || !errors.Is(err, ErrInvalidTopology) || !strings.HasSuffix(err.Error(), tc.want) {
			t.Errorf("%v: want %q, got %v", tc.details, tc.want, err)
		}
	}

	valid := map[string]any{
		"nic_count": float64(3), "bmc": true,
		"host_ifaces": map[string]any{
			"nic-1": map[string]any{"mode": "static", "ip": "10.0.20.5", "mac": "AA:BB:CC:DD:EE:01", "role": "storage", "comment": "iSCSI"},
			"bmc":   map[string]any{"mode": "dhcp", "role": "mgmt"},
		},
		"bonds": []any{bond("bond0", "balance-alb", "target-0", "nic-2")},
	}
	if err := validateHostInterfaces([]NodeDTO{{ID: uuid.NewString(), Type: "nas", Name: "Box", Details: valid}}); err != nil {
		t.Fatalf("valid interfaces refused: %v", err)
	}
}

func TestApplyOps_SecondCableThroughNICNeedsAHandleToDisconnect(t *testing.T) {
	f := newOpsFixture()
	withNICs := mustApply(t, f.base, TopologyOp{Op: "update_node", Node: f.server, Details: map[string]any{"nic_count": float64(2)}}).Input

	again := applyError(t, withNICs, ApplyOptions{}, TopologyOp{Op: "connect", Source: f.sw, Target: f.server})
	if !strings.Contains(again.Message, "already connected") {
		t.Fatalf("a second cable without an extra interface is refused, got %q", again.Message)
	}

	cabled := mustApply(t, withNICs, TopologyOp{Op: "connect", Source: f.sw, Target: f.server, TargetHandle: "nic-1"}).Input
	links := 0
	for _, edge := range cabled.Edges {
		if (edge.Source == f.sw && edge.Target == f.server) || (edge.Source == f.server && edge.Target == f.sw) {
			links++
		}
	}
	if links != 2 {
		t.Fatalf("expected two cables between the switch and the server, got %d", links)
	}

	several := applyError(t, cabled, ApplyOptions{}, TopologyOp{Op: "disconnect", Source: f.server, Target: f.sw})
	if !strings.Contains(several.Message, "several cables join") || !strings.Contains(several.Message, "name source_handle or target_handle") {
		t.Fatalf("unexpected error %q", several.Message)
	}

	left := mustApply(t, cabled, TopologyOp{Op: "disconnect", Source: f.server, Target: f.sw, SourceHandle: "nic-1"}).Input
	remaining := findEdge(t, left, f.sw, f.server)
	if remaining.TargetHandle != TargetHandle {
		t.Fatalf("the uplink should stay, got %+v", remaining)
	}
	for _, edge := range left.Edges {
		if edge.TargetHandle == "nic-1" || edge.SourceHandle == "nic-1" {
			t.Fatalf("the nic-1 cable should be gone: %+v", edge)
		}
	}
}

func TestHostInterfaceWarnings_LACPBondSplitOverTwoSwitches(t *testing.T) {
	buildID := uuid.New()
	swA := models.Node{ID: uuid.New(), BuildID: buildID, Type: "switch", Name: "Switch A"}
	swB := models.Node{ID: uuid.New(), BuildID: buildID, Type: "switch", Name: "Switch B"}
	host := models.Node{ID: uuid.New(), BuildID: buildID, Type: "nas", Name: "NAS",
		Details: []byte(`{"nic_count":3,"bonds":[{"name":"bond0","mode":"802.3ad","members":["target-0","nic-1","nic-2"]}]}`)}
	edges := []models.Edge{
		{SourceNodeID: swA.ID, SourceHandle: "eth0", TargetNodeID: host.ID, TargetHandle: "target-0", Type: "ethernet"},
		{SourceNodeID: swB.ID, SourceHandle: "eth0", TargetNodeID: host.ID, TargetHandle: "nic-1", Type: "ethernet"},
	}

	issues := hostInterfaceWarnings([]models.Node{swA, swB, host}, edges)
	want := []validationIssue{
		{NodeID: host.ID.String(), Code: "bond_member_uncabled", Message: "bond0 of NAS: NIC 3 has no cable."},
		{NodeID: host.ID.String(), Code: "bond_lacp_split", Message: "bond0 of NAS uses LACP, but its cables end on Switch A and Switch B; LACP needs both on one switch."},
	}
	if len(issues) != len(want) {
		t.Fatalf("unexpected issues %+v", issues)
	}
	for i := range want {
		if issues[i] != want[i] {
			t.Fatalf("issue %d: want %+v, got %+v", i, want[i], issues[i])
		}
	}
}
