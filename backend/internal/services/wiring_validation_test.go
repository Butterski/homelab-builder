package services

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

// TestValidateNetworkIssueCodes checks that every finding says what kind it
// is: hlbIPAM's errors and warnings, a power warning and a VLAN mismatch.
func TestValidateNetworkIssueCodes(t *testing.T) {
	tx := testTx(t)
	builds := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@codes.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	build, err := builds.Create(user.ID, SyncGraphInput{Name: "Codes"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	vlans := []any{map[string]any{"id": 10, "name": "Lab"}, map[string]any{"id": 20, "name": "IoT"}}
	saved, err := builds.UpdateAndCalculate(build.ID, user.ID, SyncGraphInput{
		Name:     "Codes",
		Revision: build.Revision,
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router"},
			{ID: "ups", Type: "ups", Name: "UPS", Details: map[string]any{"capacity_w": float64(900)}},
			{ID: "server", Type: "server_v2", Name: "Server", PowerDraw: 1150},
			{ID: "core", Type: "switch", Name: "Core", Details: map[string]any{
				"ports": 8, "vlans": vlans, "port_config": map[string]any{"eth1": map[string]any{"untagged_vlan": 10}},
			}},
			{ID: "edge", Type: "switch", Name: "Edge", Details: map[string]any{
				"ports": 8, "vlans": vlans, "port_config": map[string]any{"target-0": map[string]any{"untagged_vlan": 20}},
			}},
		},
		Edges: []EdgeDTO{
			{Source: "router", SourceHandle: "eth0", Target: "core", TargetHandle: TargetHandle},
			{Source: "core", SourceHandle: "eth0", Target: "server", TargetHandle: TargetHandle},
			{Source: "core", SourceHandle: "eth1", Target: "edge", TargetHandle: TargetHandle},
			{Source: "ups", SourceHandle: "pwr-out-0", Target: "server", TargetHandle: "pwr-in-0", Type: "power"},
		},
	}, newIPAMStub(t, tx))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	ids := map[string]string{}
	for _, node := range saved.Nodes {
		ids[node.Name] = node.ID.String()
	}

	ipam := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"valid":false,"errors":[{"node_id":"` + ids["Router"] + `:lan","message":"lan conflict"}],` +
			`"warnings":[{"node_id":"` + ids["Core"] + `","message":"subnet nearly full"}]}`))
	}))
	defer ipam.Close()
	raw, err := (&IPService{db: tx, client: ipam.Client(), ipamURL: ipam.URL}).ValidateNetwork(build.ID)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	var result struct {
		Errors   []validationIssue `json:"errors"`
		Warnings []validationIssue `json:"warnings"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatalf("decode validation: %v", err)
	}
	if len(result.Errors) != 1 || result.Errors[0].Code != "address_conflict" || result.Errors[0].NodeID != ids["Router"] {
		t.Fatalf("hlbIPAM error without its code: %s", raw)
	}
	codes := map[string]string{}
	for _, warning := range result.Warnings {
		codes[warning.Code+"@"+warning.NodeID] = warning.Message
	}
	for _, want := range []string{
		"address@" + ids["Core"],
		"power_overloaded@" + ids["UPS"],
		"vlan_mismatch@" + ids["Core"],
		"vlan_mismatch@" + ids["Edge"],
	} {
		if _, ok := codes[want]; !ok {
			t.Errorf("missing warning %s in %s", want, raw)
		}
	}
}

func TestSaveRefusesInvalidPortSettings(t *testing.T) {
	svc, user := newKindTestUser(t)
	router := func(portConfig map[string]any) SyncGraphInput {
		return SyncGraphInput{Name: "Ports", Nodes: []NodeDTO{{
			ID:   uuid.NewString(),
			Type: "router",
			Name: "Edge",
			Details: map[string]any{
				"ports":       4,
				"port_config": portConfig,
			},
		}}}
	}

	_, err := svc.Create(user.ID, router(map[string]any{"eth1": map[string]any{"role": "lan", "address": "192.168.10.0/24"}}))
	if !errors.Is(err, ErrInvalidTopology) {
		t.Fatalf("expected ErrInvalidTopology for a network address, got %v", err)
	}

	if _, err := svc.Create(user.ID, router(map[string]any{"eth1": map[string]any{"role": "lan", "address": "192.168.10.1/24", "dhcp": true}})); err != nil {
		t.Fatalf("a valid port address was refused: %v", err)
	}
}

func TestSaveRefusesUndefinedSwitchVLAN(t *testing.T) {
	svc, user := newKindTestUser(t)
	input := SyncGraphInput{Name: "VLANs", Nodes: []NodeDTO{{
		ID:   uuid.NewString(),
		Type: "switch",
		Name: "Core",
		Details: map[string]any{
			"ports":       8,
			"vlans":       []any{map[string]any{"id": 10, "name": "Users"}},
			"port_config": map[string]any{"eth0": map[string]any{"untagged_vlan": 20}},
		},
	}}}
	if _, err := svc.Create(user.ID, input); !errors.Is(err, ErrInvalidTopology) {
		t.Fatalf("expected ErrInvalidTopology for an undefined VLAN, got %v", err)
	}
}
