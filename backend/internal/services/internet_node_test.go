package services

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestOps_InternetNode(t *testing.T) {
	f := newOpsFixture()
	added := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "net", Type: "internet"},
		TopologyOp{Op: "add_node", Ref: "modem", Type: "modem"},
		TopologyOp{Op: "connect", Source: "modem", Target: "net"},
	)
	net, modem := added.Refs["net"], added.Refs["modem"]
	edge := added.Input.Edges[len(added.Input.Edges)-1]
	if edge.Source != net || edge.SourceHandle != "eth0" || edge.Target != modem || edge.TargetHandle != TargetHandle || edge.Type != "ethernet" {
		t.Fatalf("the line should run from the Internet's eth0 to the modem's uplink, got %+v", edge)
	}

	second := applyError(t, added.Input, ApplyOptions{}, TopologyOp{Op: "add_node", Type: "internet"})
	if !strings.Contains(second.Message, "already has an Internet node") {
		t.Fatalf("a second Internet node should be refused, got %q", second.Message)
	}

	direct := applyError(t, added.Input, ApplyOptions{}, TopologyOp{Op: "connect", Source: f.sw, Target: net})
	if !strings.Contains(direct.Message, "Core Switch cannot connect to the Internet directly") {
		t.Fatalf("a switch on the Internet should be refused, got %q", direct.Message)
	}
}

func TestValidateEdgeEndpoints_InternetRules(t *testing.T) {
	a, b, sw := uuid.NewString(), uuid.NewString(), uuid.NewString()
	nodes := []NodeDTO{
		{ID: a, Type: "internet", Name: "Internet"},
		{ID: b, Type: "internet", Name: "Internet 2"},
	}
	err := validateEdgeEndpoints(nodes, nil)
	if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), "at most one Internet node") {
		t.Fatalf("two Internet nodes should be refused (422), got %v", err)
	}

	nodes = []NodeDTO{{ID: a, Type: "internet", Name: "Internet"}, {ID: sw, Type: "switch", Name: "Switch"}}
	edges := []EdgeDTO{{Source: a, SourceHandle: "eth0", Target: sw, TargetHandle: TargetHandle, Type: "ethernet"}}
	err = validateEdgeEndpoints(nodes, edges)
	if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), "Switch cannot connect to the Internet directly") {
		t.Fatalf("a switch on the Internet should be refused, got %v", err)
	}

	nodes[1].Type = "modem"
	if err := validateEdgeEndpoints(nodes, edges); err != nil {
		t.Fatalf("a modem on the Internet is fine: %v", err)
	}
	if handles := ValidHandles("internet", nil); strings.Join(handles, ",") != "eth0,eth1" {
		t.Fatalf("the Internet node has bottom ports only, got %v", handles)
	}
}
