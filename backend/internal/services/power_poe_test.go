package services

import (
	"encoding/json"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestPoELoadStoredAndPruned(t *testing.T) {
	tx := testTx(t)
	builds := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@poe.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	build, err := builds.Create(user.ID, SyncGraphInput{Name: "PoE"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	switchDetails := func(budget bool) map[string]any {
		details := map[string]any{"port_config": map[string]any{"eth0": map[string]any{"poe": "at"}}}
		if budget {
			details["poe_budget_w"] = float64(64)
		}
		return details
	}
	input := func(revision uint64, ids map[string]string, budget bool) SyncGraphInput {
		id := func(name string) string {
			if ids == nil {
				return name
			}
			return ids[name]
		}
		return SyncGraphInput{
			Name:     "PoE",
			Revision: revision,
			Nodes: []NodeDTO{
				{ID: id("UPS"), Type: "ups", Name: "UPS", Details: map[string]any{"capacity_w": float64(900)}},
				{ID: id("Switch"), Type: "switch", Name: "Switch", PowerDraw: 25, Details: switchDetails(budget)},
				{ID: id("AP"), Type: "access_point", Name: "AP", PowerDraw: 12, Details: map[string]any{"poe_powered": true}},
			},
			Edges: []EdgeDTO{
				{Source: id("UPS"), SourceHandle: "pwr-out-0", Target: id("Switch"), TargetHandle: "pwr-in-0", Type: "power"},
				{Source: id("Switch"), SourceHandle: "eth0", Target: id("AP"), TargetHandle: TargetHandle},
			},
		}
	}
	saved, err := builds.UpdateAndCalculate(build.ID, user.ID, input(build.Revision, nil, true), newIPAMStub(t, tx))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	ids := map[string]string{}
	for _, node := range saved.Nodes {
		ids[node.Name] = node.ID.String()
	}
	type stored struct {
		PowerLoad *struct {
			LoadW int `json:"load_w"`
		} `json:"power_load"`
		PoELoad *struct {
			LoadW   int  `json:"load_w"`
			BudgetW *int `json:"budget_w"`
			Ports   int  `json:"ports"`
		} `json:"poe_load"`
	}
	read := func(name string) (stored, string) {
		var node models.Node
		if err := tx.First(&node, "id = ?", ids[name]).Error; err != nil {
			t.Fatalf("reload %s: %v", name, err)
		}
		var out stored
		if err := json.Unmarshal(node.Details, &out); err != nil {
			t.Fatalf("decode %s: %v", name, err)
		}
		return out, string(node.Details)
	}

	sw, raw := read("Switch")
	if load := sw.PoELoad; load == nil || load.LoadW != 12 || load.BudgetW == nil || *load.BudgetW != 64 || load.Ports != 1 {
		t.Fatalf("unexpected poe_load: %s", raw)
	}
	ups, raw := read("UPS")
	if ups.PowerLoad == nil || ups.PowerLoad.LoadW != 37 {
		t.Fatalf("UPS load should hold the switch and the AP it powers (37 W): %s", raw)
	}

	if _, err := builds.UpdateAndCalculate(build.ID, user.ID, input(saved.Revision, ids, false), newIPAMStub(t, tx)); err != nil {
		t.Fatalf("second save: %v", err)
	}
	if sw, raw := read("Switch"); sw.PoELoad != nil {
		t.Fatalf("poe_load should be gone without a budget: %s", raw)
	}
}

func TestCatalogHardwareDetailsPoE(t *testing.T) {
	switchSpec, _ := json.Marshal(map[string]any{"ports": "8x GbE PoE", "poe_budget": "400W"})
	details, _ := catalogHardwareDetails(&models.HardwareComponent{Category: "switch", Spec: switchSpec})
	if details["poe_budget_w"] != float64(400) {
		t.Fatalf("poe_budget_w = %v, want 400", details["poe_budget_w"])
	}
	if _, ok := details["poe_budget"]; ok {
		t.Fatal("poe_budget should be dropped")
	}

	apSpec, _ := json.Marshal(map[string]any{"wifi": "WiFi 6", "poe": "802.3af"})
	details, _ = catalogHardwareDetails(&models.HardwareComponent{Category: "access_point", Spec: apSpec})
	if details["poe_powered"] != true {
		t.Fatalf("poe_powered = %v, want true", details["poe_powered"])
	}
	if _, ok := details["poe"]; ok {
		t.Fatal("poe should be dropped")
	}
}
