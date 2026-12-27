package services

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func TestCapacityGB(t *testing.T) {
	cases := map[any]float64{"4TB": 4000, "500GB": 500, "2x 2TB": 4000, "1.5 T": 1500, "250": 250, 750.0: 750, "big": 0}
	for in, want := range cases {
		if got := capacityGB(in); got != want {
			t.Errorf("capacityGB(%v) = %v, want %v", in, got, want)
		}
	}
}

func TestPoolMath(t *testing.T) {
	six := []float64{4000, 4000, 4000, 4000, 4000, 4000}
	if got := poolUsableGB("raidz2", six); got != 16000 {
		t.Errorf("raidz2 usable = %v", got)
	}
	if got := poolTolerance("raidz2", 6); got != 2 {
		t.Errorf("raidz2 tolerance = %v", got)
	}
	mixed := []float64{2000, 4000}
	if poolUsableGB("mirror", mixed) != 2000 || poolWastedGB("mirror", mixed) != 2000 {
		t.Errorf("mirror of 2000+4000: usable %v, waste %v", poolUsableGB("mirror", mixed), poolWastedGB("mirror", mixed))
	}
	if poolUsableGB("raid10", six) != 12000 || poolTolerance("raid10", 6) != 1 {
		t.Error("raid10")
	}
	disks := map[string]storageDisk{"d1": {Name: "Disk", SizeGB: 4000, Quantity: 3}}
	if got := len(diskSizes(disks, storagePool{Disks: []string{"d1"}})); got != 3 {
		t.Errorf("quantity 3 counts as %d disks", got)
	}
}

func poolHost(pools any, components []ComponentDTO, vms []VMDTO) NodeDTO {
	return NodeDTO{ID: "n1", Type: "nas", Name: "NAS", Details: map[string]any{"storage_pools": pools},
		InternalComponents: components, VMs: vms}
}

func disk(id string, quantity int) ComponentDTO {
	details := map[string]any{"storage": "4TB"}
	if quantity > 0 {
		details["inventory_quantity"] = float64(quantity)
	}
	return ComponentDTO{ID: id, Type: "disk", Name: "Disk " + id, Details: details}
}

func pool(name, layout string, disks ...string) map[string]any {
	ids := make([]any, len(disks))
	for i, d := range disks {
		ids[i] = d
	}
	return map[string]any{"id": "p-" + name, "name": name, "layout": layout, "disks": ids}
}

func TestValidateStoragePools(t *testing.T) {
	two := []ComponentDTO{disk("a", 0), disk("b", 0)}
	many := make([]any, 17)
	for i := range many {
		many[i] = pool("p"+string(rune('a'+i)), "single", "a")
	}
	cases := []struct {
		name string
		node NodeDTO
		want string
	}{
		{"no disks", poolHost([]any{pool("tank", "single", "a")}, nil, nil), "NAS: storage pools are only planned on hosts with disks"},
		{"too many", poolHost(many, two, nil), "NAS: at most 16 storage pools"},
		{"name", poolHost([]any{pool("", "single", "a")}, two, nil), "NAS: pool names must be 1-40 characters and used once"},
		{"dup name", poolHost([]any{pool("t", "single", "a"), pool("t", "single", "b")}, two, nil), "NAS: pool names must be 1-40 characters and used once"},
		{"layout", poolHost([]any{pool("tank", "raid5", "a")}, two, nil), "NAS: pool tank has an unknown layout"},
		{"foreign", poolHost([]any{pool("tank", "mirror", "a", "x")}, two, nil), "NAS: pool tank uses x, which is not a disk of this host"},
		{"two pools", poolHost([]any{pool("t1", "single", "a"), pool("t2", "single", "a")}, two, nil), "NAS: disk Disk a is in two pools"},
		{"min", poolHost([]any{pool("tank", "raidz1", "a", "b")}, two, nil), "NAS: pool tank needs at least 3 disks for RAIDZ1"},
		{"even", poolHost([]any{pool("tank", "raid10", "a")}, []ComponentDTO{disk("a", 5)}, nil), "NAS: pool tank needs an even number of disks"},
		{"single", poolHost([]any{pool("tank", "single", "a")}, []ComponentDTO{disk("a", 2)}, nil), "NAS: a single-disk pool holds exactly one disk"},
		{"guest", poolHost([]any{pool("tank", "mirror", "a", "b")}, two, []VMDTO{{Name: "Web", Details: map[string]any{"pool": "nope"}}}), "Web on NAS: its pool is not a pool of this host"},
	}
	for _, tc := range cases {
		err := validateStoragePools([]NodeDTO{tc.node})
		if err == nil || !errors.Is(err, ErrInvalidTopology) || !strings.HasSuffix(err.Error(), tc.want) {
			t.Errorf("%s: got %v, want %q", tc.name, err, tc.want)
		}
	}
	ok := poolHost([]any{pool("tank", "mirror", "a", "b")}, two, []VMDTO{{Name: "Web", Details: map[string]any{"pool": "p-tank"}}})
	if err := validateStoragePools([]NodeDTO{ok}); err != nil {
		t.Errorf("valid pool refused: %v", err)
	}
}

func TestStorageWarnings(t *testing.T) {
	raw := func(v any) json.RawMessage { b, _ := json.Marshal(v); return b }
	d1, d2 := uuid.New(), uuid.New()
	node := models.Node{ID: uuid.New(), Name: "NAS", Type: "nas",
		Details: raw(map[string]any{"storage_pools": []any{
			map[string]any{"id": "p1", "name": "tank", "layout": "mirror", "disks": []string{d1.String(), d2.String()}},
			map[string]any{"id": "p2", "name": "scratch", "layout": "single", "disks": []string{}},
		}}),
		InternalComponents: []models.NodeComponent{
			{ID: d1, Type: "disk", Name: "A", Details: raw(map[string]any{"storage": 1000})},
			{ID: d2, Type: "disk", Name: "B", Details: raw(map[string]any{"storage": 1000})},
		},
		VirtualMachines: []models.VirtualMachine{
			{Name: "Big", Type: "vm", Details: raw(map[string]any{"pool": "p1", "disk_gb": 940})},
			{Name: "Small", Type: "vm", Details: raw(map[string]any{"pool": "p1"})},
		},
	}
	issues := storageWarnings([]models.Node{node})
	var codes []string
	for _, issue := range issues {
		codes = append(codes, issue.Code+": "+issue.Message)
	}
	got := strings.Join(codes, "\n")
	if !strings.Contains(got, "pool_full: Pool tank of NAS is planned at 95% (950 of 1000 GB)") {
		t.Errorf("missing pool_full:\n%s", got)
	}
	if !strings.Contains(got, "pool_no_redundancy: Pool scratch of NAS survives no failed disk") {
		t.Errorf("missing pool_no_redundancy:\n%s", got)
	}
}

func TestValidateNetworkStorageWarnings(t *testing.T) {
	tx := testTx(t)
	builds := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@pools.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	build, err := builds.Create(user.ID, SyncGraphInput{Name: "Pools"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	d1, d2 := uuid.NewString(), uuid.NewString()
	saved, err := builds.UpdateAndCalculate(build.ID, user.ID, SyncGraphInput{
		Name:     "Pools",
		Revision: build.Revision,
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router"},
			{ID: "nas", Type: "nas", Name: "NAS", Details: map[string]any{"storage_pools": []any{
				map[string]any{"id": "p1", "name": "tank", "layout": "single", "disks": []any{d1}},
			}},
				InternalComponents: []ComponentDTO{
					{ID: d1, Type: "disk", Name: "Disk 1", Details: map[string]any{"storage": float64(1000)}},
					{ID: d2, Type: "disk", Name: "Disk 2", Details: map[string]any{"storage": float64(1000)}},
				},
				VMs: []VMDTO{{ID: uuid.NewString(), Name: "Files", Type: "vm", Details: map[string]any{"pool": "p1", "disk_gb": float64(950)}}},
			},
		},
		Edges: []EdgeDTO{{Source: "router", SourceHandle: "eth0", Target: "nas", TargetHandle: TargetHandle}},
	}, newIPAMStub(t, tx))
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	nasID := ""
	for _, node := range saved.Nodes {
		if node.Name == "NAS" {
			nasID = node.ID.String()
		}
	}

	ipam := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"valid":true,"errors":[],"warnings":[]}`))
	}))
	defer ipam.Close()
	raw, err := (&IPService{db: tx, client: ipam.Client(), ipamURL: ipam.URL}).ValidateNetwork(build.ID)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	var result struct {
		Warnings []validationIssue `json:"warnings"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatalf("decode validation: %v", err)
	}
	found := map[string]string{}
	for _, warning := range result.Warnings {
		found[warning.Code+"@"+warning.NodeID] = warning.Message
	}
	want := map[string]string{
		"pool_full@" + nasID:          "Pool tank of NAS is planned at 95% (950 of 1000 GB)",
		"pool_no_redundancy@" + nasID: "Pool tank of NAS survives no failed disk",
	}
	for key, message := range want {
		if found[key] != message {
			t.Errorf("warning %s = %q, want %q; all: %s", key, found[key], message, raw)
		}
	}
}
