package services

import (
	"encoding/json"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// A build saved before address modes keeps every address it had: a locked
// device and a guest with a static_ip become static, dhcp_locked disappears.
func TestConvertLegacyAddressModes(t *testing.T) {
	tx := testTx(t)
	buildID := newBuildID(t, tx)
	var before models.Build
	if err := tx.First(&before, "id = ?", buildID).Error; err != nil {
		t.Fatalf("load build: %v", err)
	}

	router := createNode(t, tx, buildID, "router", "Router", "192.168.1.1")
	setDetails(t, tx, &router, map[string]any{"dhcp_locked": true})
	nas := createNode(t, tx, buildID, "nas", "NAS", "192.168.1.77")
	setDetails(t, tx, &nas, map[string]any{"dhcp_locked": true, "ram": 16})
	empty := createNode(t, tx, buildID, "pc", "PC", "")
	setDetails(t, tx, &empty, map[string]any{"dhcp_locked": true})
	unlocked := createNode(t, tx, buildID, "server_v2", "Server", "192.168.1.150")
	setDetails(t, tx, &unlocked, map[string]any{"dhcp_locked": false})
	untouched := createNode(t, tx, buildID, "switch", "Switch", "192.168.1.10")

	guest := func(name, details string) models.VirtualMachine {
		vm := models.VirtualMachine{NodeID: nas.ID, Name: name, Type: "container", Details: json.RawMessage(details)}
		if err := tx.Create(&vm).Error; err != nil {
			t.Fatalf("create guest: %v", err)
		}
		return vm
	}
	pinned := guest("DNS", `{"static_ip": "192.168.1.53"}`)
	auto := guest("Media", `{"static_ip": ""}`)
	chosen := guest("Lease", `{"static_ip": "192.168.1.60", "address_mode": "dhcp"}`)

	report, err := ConvertLegacyAddressModes(tx)
	if err != nil {
		t.Fatalf("convert: %v", err)
	}
	if report != (AddressModeReport{Builds: 1, Nodes: 4, Guests: 1}) {
		t.Fatalf("unexpected report: %+v", report)
	}

	for _, check := range []struct {
		node models.Node
		mode any
	}{
		{router, nil},   // a router has no mode
		{nas, "static"}, // locked with an address
		{empty, nil},    // locked without one: nothing was kept
		{unlocked, nil}, // a false lock is only removed
		{untouched, nil},
	} {
		details := fetchDetails(t, tx, check.node.ID)
		if _, has := details["dhcp_locked"]; has {
			t.Fatalf("%s still has dhcp_locked: %v", check.node.Name, details)
		}
		if details["address_mode"] != check.mode {
			t.Fatalf("%s has address_mode %v, want %v", check.node.Name, details["address_mode"], check.mode)
		}
	}
	if fetchDetails(t, tx, nas.ID)["ram"] != 16.0 {
		t.Fatal("other details of the device were lost")
	}
	if fetchIP(t, tx, nas.ID) != "192.168.1.77" {
		t.Fatal("the address of a converted device changed")
	}

	guestMode := func(vm models.VirtualMachine) any {
		var stored models.VirtualMachine
		if err := tx.First(&stored, "id = ?", vm.ID).Error; err != nil {
			t.Fatalf("reload guest: %v", err)
		}
		details, err := detailsMap(stored.Details)
		if err != nil {
			t.Fatalf("guest details: %v", err)
		}
		return details["address_mode"]
	}
	if mode := guestMode(pinned); mode != "static" {
		t.Fatalf("a guest with a static_ip should be static, got %v", mode)
	}
	if mode := guestMode(auto); mode != nil {
		t.Fatalf("a guest without a static_ip stays auto, got %v", mode)
	}
	if mode := guestMode(chosen); mode != "dhcp" {
		t.Fatalf("a mode the owner chose is kept, got %v", mode)
	}

	var after models.Build
	if err := tx.First(&after, "id = ?", buildID).Error; err != nil {
		t.Fatalf("reload build: %v", err)
	}
	if after.Revision != before.Revision+1 {
		t.Fatalf("revision %d, want %d so an open canvas reloads", after.Revision, before.Revision+1)
	}

	if report, err := ConvertLegacyAddressModes(tx); err != nil || report != (AddressModeReport{}) {
		t.Fatalf("second run changed something: %+v, %v", report, err)
	}
}
