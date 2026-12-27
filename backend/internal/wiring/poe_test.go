package wiring

import (
	"strings"
	"testing"
)

func issueWithCode(issues []Issue, code string) *Issue {
	for i := range issues {
		if issues[i].Code == code {
			return &issues[i]
		}
	}
	return nil
}

func poeSwitch(budget float64, ports map[string]any) Node {
	details := map[string]any{"poe_budget_w": budget, "ports": 8}
	if ports != nil {
		details["port_config"] = ports
	}
	return Node{ID: "sw", Name: "Switch", Type: "switch", Details: details, DrawW: 25}
}

func poeDevice(id string, draw float64) Node {
	return Node{ID: id, Name: id, Type: "device", Details: map[string]any{"poe_powered": true}, DrawW: draw}
}

func TestPoEBudgetExceeded(t *testing.T) {
	nodes := []Node{poeSwitch(64, nil), poeDevice("cam1", 40), poeDevice("cam2", 40)}
	edges := []Edge{
		{Source: "sw", SourceHandle: "eth0", Target: "cam1", TargetHandle: "target-0", Type: "ethernet"},
		{Source: "sw", SourceHandle: "eth1", Target: "cam2", TargetHandle: "target-0", Type: "ethernet"},
	}
	issue := issueWithCode(Warnings(nodes, edges), "poe_budget_exceeded")
	if issue == nil || issue.Message != "Switch supplies 80 W of PoE on a 64 W budget" {
		t.Fatalf("issue = %+v", issue)
	}
	load := PoELoads(nodes, edges)["sw"]
	if load.LoadW != 80 || *load.BudgetW != 64 || load.Ports != 2 {
		t.Fatalf("load = %+v", load)
	}
}

func TestPoEPortOff(t *testing.T) {
	nodes := []Node{poeSwitch(64, map[string]any{"eth0": map[string]any{"poe": "off"}}), poeDevice("cam", 5)}
	edges := []Edge{{Source: "sw", SourceHandle: "eth0", Target: "cam", TargetHandle: "target-0", Type: "ethernet"}}
	issue := issueWithCode(Warnings(nodes, edges), "poe_port_off")
	if issue == nil || issue.Message != "cam is powered over Ethernet, but Switch eth0 supplies no PoE" {
		t.Fatalf("issue = %+v", issue)
	}
}

func TestPoEClassLow(t *testing.T) {
	nodes := []Node{poeSwitch(200, map[string]any{"eth0": map[string]any{"poe": "af"}}), poeDevice("ptz", 28)}
	edges := []Edge{{Source: "sw", SourceHandle: "eth0", Target: "ptz", TargetHandle: "target-0", Type: "ethernet"}}
	issue := issueWithCode(Warnings(nodes, edges), "poe_class_low")
	if issue == nil || issue.Message != "ptz draws 28 W, more than 802.3af on Switch eth0 delivers (13 W)" {
		t.Fatalf("issue = %+v", issue)
	}
}

func TestPoENoCable(t *testing.T) {
	issue := issueWithCode(Warnings([]Node{poeDevice("cam", 5)}, nil), "poe_no_cable")
	if issue == nil || issue.Message != "cam is powered over Ethernet but has no cable" {
		t.Fatalf("issue = %+v", issue)
	}
	if PowerInputCount("device", map[string]any{"poe_powered": true}) != 0 {
		t.Fatal("a PoE-powered device has no power input")
	}
}

func TestPoEUplinkRefused(t *testing.T) {
	details := map[string]any{"poe_budget_w": 64.0, "port_config": map[string]any{"target-0": map[string]any{"poe": "at"}}}
	err := ValidatePortConfig("switch", details, 8)
	if err == nil || !strings.Contains(err.Error(), "PoE is supplied on downlink ports only") {
		t.Fatalf("err = %v", err)
	}
	details["port_config"] = map[string]any{"eth1": map[string]any{"poe": "bt"}}
	if err := ValidatePortConfig("switch", details, 8); err != nil {
		t.Fatal(err)
	}
	if ReadPortConfig(details)["eth1"].PoE != "bt" {
		t.Fatal("poe not read")
	}
}

func TestPoELoadChainsToUPS(t *testing.T) {
	nodes := []Node{
		{ID: "ups", Name: "UPS", Type: "ups", Details: map[string]any{"capacity_w": 900.0}},
		poeSwitch(64, nil),
		{ID: "ap", Name: "AP", Type: "access_point", Details: map[string]any{"poe_powered": true}, DrawW: 12},
	}
	edges := []Edge{
		{Source: "ups", SourceHandle: "pwr-out-0", Target: "sw", TargetHandle: "pwr-in-0", Type: EdgeTypePower},
		{Source: "sw", SourceHandle: "eth0", Target: "ap", TargetHandle: "target-0", Type: "ethernet"},
	}
	if load := PowerLoads(nodes, edges)["ups"].LoadW; load != 37 {
		t.Fatalf("UPS load = %d, want 37", load)
	}
}

func TestPoEWirelessAPUplink(t *testing.T) {
	nodes := []Node{
		{ID: "ups", Name: "UPS", Type: "ups", Details: map[string]any{"capacity_w": 900.0}},
		poeSwitch(64, nil),
		{ID: "ap", Name: "AP", Type: "access_point", Details: map[string]any{"poe_powered": true}, DrawW: 12},
		{ID: "phone", Name: "Phone", Type: "device", Details: map[string]any{"poe_powered": true}, DrawW: 5},
	}
	edges := []Edge{
		{Source: "ups", SourceHandle: "pwr-out-0", Target: "sw", TargetHandle: "pwr-in-0", Type: EdgeTypePower},
		{Source: "sw", SourceHandle: "eth0", Target: "ap", TargetHandle: "target-0", Type: "wireless"},
		{Source: "ap", SourceHandle: "eth0", Target: "phone", TargetHandle: "target-0", Type: "wireless"},
	}
	if load := PoELoads(nodes, edges)["sw"]; load.LoadW != 12 || load.Ports != 1 {
		t.Fatalf("switch PoE load = %+v", load)
	}
	if load := PowerLoads(nodes, edges)["ups"].LoadW; load != 37 {
		t.Fatalf("UPS load = %d, want 37", load)
	}
	warnings := Warnings(nodes, edges)
	for _, issue := range warnings {
		if issue.NodeID == "ap" {
			t.Fatalf("AP warning: %+v", issue)
		}
	}
	// A Wi-Fi client of the AP is not fed by that wireless link.
	if issueWithCode(warnings, "poe_no_cable") == nil {
		t.Fatal("phone on Wi-Fi only should have no PoE cable")
	}
	nodes[1].Details["port_config"] = map[string]any{"eth0": map[string]any{"poe": "off"}}
	if issue := issueWithCode(Warnings(nodes, edges), "poe_port_off"); issue == nil || issue.NodeID != "ap" {
		t.Fatalf("port off = %+v", issue)
	}
}

func TestUPSRuntime(t *testing.T) {
	ups := Node{ID: "ups", Name: "UPS", Type: "ups", Details: map[string]any{"battery_wh": 216.0, "capacity_w": 900.0}}
	server := Node{ID: "srv", Name: "Server", Type: "server", Details: map[string]any{}, DrawW: 180}
	edges := []Edge{{Source: "ups", SourceHandle: "pwr-out-0", Target: "srv", TargetHandle: "pwr-in-0", Type: EdgeTypePower}}
	runtime := PowerLoads([]Node{ups, server}, edges)["ups"].RuntimeMin
	if runtime == nil || *runtime != 33.7 {
		t.Fatalf("runtime = %v, want 33.7", runtime)
	}

	ups.Details = map[string]any{"battery_wh": 216.0, "capacity_w": 1000.0}
	server.DrawW = 1000
	nodes := []Node{ups, server}
	runtime = PowerLoads(nodes, edges)["ups"].RuntimeMin
	if runtime == nil || *runtime != 2.3 {
		t.Fatalf("runtime = %v, want 2.3", runtime)
	}
	issue := issueWithCode(Warnings(nodes, edges), "ups_short_runtime")
	if issue == nil || issue.Message != "UPS holds its load of 1000 W for about 2.3 minutes" {
		t.Fatalf("issue = %+v", issue)
	}
}
