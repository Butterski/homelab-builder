package core

import (
	"testing"

	"github.com/Butterski/hlbipam/internal/models"
)

// Two sites behind one Internet node with equal subnets are valid; two
// routers on one LAN with the same gateway are not.
func TestValidate_SharedGatewayOnlyConflictsInsideASite(t *testing.T) {
	routers := []models.RouterDTO{
		{ID: "ra", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
		{ID: "rb", GatewayIP: "192.168.1.1", Subnet: "192.168.1.0/24"},
	}
	sites := Validate(models.AllocateRequest{
		Routers: routers,
		Nodes: []models.NodeDTO{
			{ID: "ra", Type: "router", Connections: []string{"swa", "inet"}},
			{ID: "swa", Type: "switch", Connections: []string{"ra"}},
			{ID: "inet", Type: "internet", Connections: []string{"ra", "rb"}},
			{ID: "rb", Type: "router", Connections: []string{"inet", "swb"}},
			{ID: "swb", Type: "switch", Connections: []string{"rb"}},
		},
	})
	if !sites.Valid || len(sites.Errors) != 0 {
		t.Fatalf("two sites may share a subnet, got %v", sites.Errors)
	}

	oneLAN := Validate(models.AllocateRequest{
		Routers: routers,
		Nodes: []models.NodeDTO{
			{ID: "ra", Type: "router", Connections: []string{"sw"}},
			{ID: "sw", Type: "switch", Connections: []string{"ra", "rb"}},
			{ID: "rb", Type: "router", Connections: []string{"sw"}},
		},
	})
	if oneLAN.Valid {
		t.Fatal("two routers on one LAN with the same gateway must conflict")
	}
}

func TestValidate_ValidTopology(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1"}, ExistingIP: "192.168.1.10"},
			{ID: "srv1", Type: "server", Connections: []string{"sw1"}, ExistingIP: "192.168.1.150"},
		},
	}

	resp := Validate(req)
	if !resp.Valid {
		t.Errorf("expected valid, got errors: %v", resp.Errors)
	}
}

func TestValidate_DuplicateIP(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "sw1", Type: "switch", Connections: []string{"r1"}, ExistingIP: "192.168.1.10"},
			{ID: "sw2", Type: "switch", Connections: []string{"r1"}, ExistingIP: "192.168.1.10"},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid due to duplicate IP")
	}
	found := false
	for _, e := range resp.Errors {
		if e.NodeID == "sw2" {
			found = true
		}
	}
	if !found {
		t.Error("expected conflict error for sw2")
	}
}

func TestValidate_WrongSubnet(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server", Connections: []string{"r1"}, ExistingIP: "10.0.0.150"},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid: IP in wrong subnet")
	}
}

func TestValidate_DHCPConflict(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1", DHCPEnabled: true},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server", Connections: []string{"r1"}, ExistingIP: "192.168.1.50"},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid: IP in DHCP range")
	}
}

func TestValidate_InvalidIPv4(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server", Connections: []string{"r1"}, ExistingIP: "not-an-ip"},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid: bad IP format")
	}
}

func TestValidate_VMDuplicateWithHost(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server", Connections: []string{"r1"}, ExistingIP: "192.168.1.150",
				VMs: []models.VMDTO{{ID: "vm1", ExistingIP: "192.168.1.150"}}},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid: VM has same IP as host")
	}
}

func TestValidate_GatewayConflict(t *testing.T) {
	req := models.AllocateRequest{
		Routers: []models.RouterDTO{
			{ID: "r1", GatewayIP: "192.168.1.1"},
		},
		Nodes: []models.NodeDTO{
			{ID: "srv1", Type: "server", Connections: []string{"r1"}, ExistingIP: "192.168.1.1"},
		},
	}

	resp := Validate(req)
	if resp.Valid {
		t.Fatal("expected invalid: node uses gateway IP")
	}
}
