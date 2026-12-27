package services

import (
	"encoding/json"
	"errors"
	"net/netip"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestMirrorAddress(t *testing.T) {
	network := netip.MustParsePrefix("fd00:1:2:3::/64")
	for _, c := range []struct{ ip, subnet, want string }{
		{"192.168.1.150", "192.168.1.0/24", "fd00:1:2:3::150"},
		{"10.0.48.57", "10.0.0.0/16", "fd00:1:2:3::1:2345"},
		{"10.0.4.210", "10.0.0.0/16", "fd00:1:2:3::1234"},
	} {
		got, ok := mirrorAddress(network, c.ip, c.subnet)
		if !ok || got.String() != c.want {
			t.Errorf("mirrorAddress(%s in %s) = %v %v, want %s", c.ip, c.subnet, got, ok, c.want)
		}
	}
	if _, ok := mirrorAddress(network, "10.1.0.5", "192.168.1.0/24"); ok {
		t.Error("an address outside its subnet has no mirror")
	}
}

func TestNet64AndSubnetIDs(t *testing.T) {
	if got := net64(netip.MustParsePrefix("fd12:3456:789a::/48"), 3).String(); got != "fd12:3456:789a:3::/64" {
		t.Fatalf("net64 = %s", got)
	}
	if got := net64(netip.MustParsePrefix("2001:db8:aa00::/56"), 0x1f).String(); got != "2001:db8:aa00:1f::/64" {
		t.Fatalf("net64 of a /56 = %s", got)
	}
	ids := defaultSubnetIDs([]string{"a", "b", "c", "d"}, map[string]int{"c": 0, "x": 2})
	// "x" is no network of the plan, so its id 2 stays free.
	if ids["a"] != 1 || ids["b"] != 2 || ids["c"] != 0 || ids["d"] != 3 {
		t.Fatalf("subnet ids: %v", ids)
	}
}

func TestValidateIPv6Settings(t *testing.T) {
	network := uuid.NewString()
	for _, c := range []struct {
		ipv6 map[string]any
		want string
	}{
		{map[string]any{"enabled": true, "prefix": "fd12:3456:789a::1/48"}, "settings.ipv6.prefix must be an IPv6 network"},
		{map[string]any{"enabled": true, "prefix": "fd12:3456:789a::/72"}, "settings.ipv6.prefix must be an IPv6 network"},
		{map[string]any{"enabled": true}, "settings.ipv6.prefix must be an IPv6 network"},
		{map[string]any{"enabled": true, "prefix": "fd12:3456:789a::/48", "subnets": map[string]any{network: 1.0, network + ":eth1": 1.0}}, "settings.ipv6.subnets:"},
		{map[string]any{"enabled": true, "prefix": "fd12:3456:789a::/62", "subnets": map[string]any{network: 4.0}}, "settings.ipv6.subnets:"},
		{map[string]any{"enabled": true, "prefix": "fd12:3456:789a::/48", "subnets": map[string]any{"internet": 1.0}}, "settings.ipv6.subnets:"},
	} {
		err := validateBuildSettings(map[string]any{"ipv6": c.ipv6})
		if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%v: got %v, want %q", c.ipv6, err, c.want)
		}
	}
	ok := map[string]any{"enabled": true, "prefix": "fd12:3456:789a::/48", "subnets": map[string]any{network: 3.0}}
	if err := validateBuildSettings(map[string]any{"ipv6": ok}); err != nil {
		t.Fatalf("a valid setting: %v", err)
	}
	for details, want := range map[string]string{
		`{"ipv6_mode":"eui64"}`:                       "ipv6_mode must be",
		`{"ipv6_address":"fe80::1"}`:                  "ipv6_address must be",
		`{"ipv6_address":"192.168.1.5"}`:              "ipv6_address must be",
		`{"host_ifaces":{"nic-1":{"ipv6_mode":"x"}}}`: "interface nic-1: ipv6_mode",
	} {
		var decoded map[string]any
		_ = json.Unmarshal([]byte(details), &decoded)
		err := validateAddressSettings([]NodeDTO{{Name: "NAS", Type: "nas", Details: decoded}})
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v, want %q", details, err, want)
		}
	}
	if err := validateAddressSettings([]NodeDTO{{Name: "NAS", Type: "nas", Details: map[string]any{"ipv6_mode": "static", "ipv6_address": "fd00::50"}}}); err != nil {
		t.Fatalf("a ULA override: %v", err)
	}
}

func TestApplyIPv6(t *testing.T) {
	router, pc, laptop, server := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	r := router.String()
	build := &models.Build{Nodes: []models.Node{
		{ID: router, Type: "router", Name: "Router", Details: rawDetails(map[string]any{})},
		{ID: pc, Type: "pc", Name: "Desk", Details: rawDetails(map[string]any{})},
		{ID: laptop, Type: "pc", Name: "Laptop", Details: rawDetails(map[string]any{"address_mode": "dhcp"})},
		{ID: server, Type: "server", Name: "Server", Details: rawDetails(map[string]any{"ipv6_mode": "static", "ipv6_address": "fd00:9::5"})},
	}}
	plan := &AddressPlan{
		Networks: []AddressNetwork{{ID: r, NodeID: r, Key: "lan", Kind: "router", Subnet: "192.168.1.0/24", Gateway: "192.168.1.1"}},
		Entries: []AddressEntry{
			{ID: r, Kind: "node", Name: "Router", Type: "router", NetworkID: &r, Mode: "auto", IP: "192.168.1.1"},
			{ID: pc.String(), Kind: "node", Name: "Desk", Type: "pc", NetworkID: &r, Mode: "auto", IP: "192.168.1.150"},
			{ID: laptop.String(), Kind: "node", Name: "Laptop", Type: "pc", NetworkID: &r, Mode: "dhcp"},
			{ID: server.String(), Kind: "node", Name: "Server", Type: "server", NetworkID: &r, Mode: "auto", IP: "192.168.1.151"},
		},
	}
	applyIPv6(plan, build, IPv6Settings{Enabled: true, Prefix: "fd12:3456:789a::/48"})
	if plan.IPv6 == nil || plan.IPv6.Prefix != "fd12:3456:789a::/48" || plan.Networks[0].IPv6Prefix != "fd12:3456:789a::/64" {
		t.Fatalf("plan: %+v %+v", plan.IPv6, plan.Networks[0])
	}
	if e := plan.Entries[0]; e.IPv6 != "fd12:3456:789a::1" || e.IPv6Mode != "static" {
		t.Fatalf("router: %+v", e)
	}
	if e := plan.Entries[1]; e.IPv6 != "fd12:3456:789a::150" {
		t.Fatalf("desk: %+v", e)
	}
	if e := plan.Entries[2]; e.IPv6Mode != "slaac" || e.IPv6 != "" {
		t.Fatalf("a DHCP device: %+v", e)
	}
	if len(plan.Issues) != 1 || plan.Issues[0].Message != "The IPv6 address of Server lies outside fd12:3456:789a::/64" {
		t.Fatalf("issues: %+v", plan.Issues)
	}
}
