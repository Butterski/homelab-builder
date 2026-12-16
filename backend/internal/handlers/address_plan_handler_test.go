package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/Butterski/homelab-builder/backend/internal/testutil"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func TestBuildHandler_AddressPlan(t *testing.T) {
	t.Setenv("IPAM_URL", testutil.IPAMStub(t))
	tx := testutil.Tx(t)
	buildSvc := services.NewBuildService(tx)
	ipSvc := services.NewIPService(tx)
	handler := NewBuildHandler(buildSvc, ipSvc, services.NewBuildVersionService(tx, buildSvc, ipSvc))

	owner := testutil.User(t, tx)
	created, err := buildSvc.Create(owner.ID, services.SyncGraphInput{Name: "Plan"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	build, err := buildSvc.UpdateAndCalculate(created.ID, owner.ID, services.SyncGraphInput{
		Name:     "Plan",
		Revision: created.Revision,
		Nodes: []services.NodeDTO{
			{ID: "router", Type: "router", Name: "Router", IP: "192.168.1.1", Details: map[string]any{
				"address_plan": map[string]any{"lan": map[string]any{"host_start": 120.0}},
			}, VMs: []services.VMDTO{{ID: uuid.NewString(), Type: "other", Name: "WireGuard"}}},
			{ID: "nas", Type: "nas", Name: "NAS", Details: map[string]any{}},
		},
		Edges: []services.EdgeDTO{{Source: "router", SourceHandle: "eth0", Target: "nas", TargetHandle: "target-0"}},
	}, ipSvc)
	if err != nil {
		t.Fatalf("save: %v", err)
	}

	request := func(userID uuid.UUID) *httptest.ResponseRecorder {
		req, _ := http.NewRequest(http.MethodGet, "/api/builds/"+build.ID.String()+"/address-plan", nil)
		recorder := httptest.NewRecorder()
		ctx, _ := ginCreateTestContext(recorder, req)
		ctx.Params = gin.Params{{Key: "id", Value: build.ID.String()}}
		ctx.Set("user_id", userID)
		handler.AddressPlan(ctx)
		return recorder
	}

	other := models.User{GoogleID: "u2-" + uuid.NewString(), Email: uuid.NewString() + "@u2.com", Name: "U2"}
	if err := tx.Create(&other).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	if recorder := request(other.ID); recorder.Code != http.StatusForbidden {
		t.Fatalf("another account must not read the plan, got %d", recorder.Code)
	}

	recorder := request(owner.ID)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var body struct {
		Revision uint64                     `json:"revision"`
		Zones    map[string]json.RawMessage `json:"zones"`
		Networks []map[string]any           `json:"networks"`
		Entries  []map[string]any           `json:"entries"`
		Issues   []map[string]any           `json:"issues"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Revision != build.Revision || len(body.Zones) == 0 || body.Issues == nil {
		t.Fatalf("unexpected plan: %s", recorder.Body.String())
	}
	if len(body.Networks) != 1 {
		t.Fatalf("expected the router's LAN, got %s", recorder.Body.String())
	}
	lan := body.Networks[0]
	for _, key := range []string{"id", "node_id", "key", "kind", "name", "subnet", "gateway", "dhcp_enabled", "dhcp_pool", "capacity", "assigned", "free", "host_start", "host_block", "plan"} {
		if _, ok := lan[key]; !ok {
			t.Fatalf("network has no %q: %v", key, lan)
		}
	}
	if plan, _ := lan["plan"].(map[string]any); plan["host_start"] != 120.0 || lan["key"] != "lan" || lan["kind"] != "router" {
		t.Fatalf("unexpected network: %v", lan)
	}
	// The router, the NAS and the router's package.
	if len(body.Entries) != 3 {
		t.Fatalf("expected 3 entries, got %v", body.Entries)
	}
	for _, entry := range body.Entries {
		if entry["name"] == "WireGuard" && (entry["kind"] != "guest" || entry["ip"] != "192.168.1.1" || entry["mode"] != "auto") {
			t.Fatalf("the router's package shares its address: %v", entry)
		}
	}
}
