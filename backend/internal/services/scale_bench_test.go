package services

import (
	"fmt"
	"testing"

	"github.com/google/uuid"
)

// scaleInput is a build of about n devices as a large lab draws it: a router
// with eight networks on its ports, a switch per 46 devices, and every second
// host running three guests.
func scaleInput(n int) SyncGraphInput {
	router := uuid.NewString()
	portConfig := map[string]any{}
	for port := 1; port <= 8; port++ {
		portConfig[fmt.Sprintf("eth%d", port)] = map[string]any{"role": "lan", "address": fmt.Sprintf("10.%d.0.1/24", port)}
	}
	input := SyncGraphInput{
		Name:     "Scale",
		Settings: map[string]any{},
		Nodes: []NodeDTO{{ID: router, Type: "router", Name: "Core", IP: "192.168.1.1", X: 0, Y: 0,
			Details: map[string]any{"ports": 24, "dhcp_enabled": true, "port_config": portConfig}}},
	}
	types := []string{"server", "nas", "pc", "minipc", "sbc"}
	var sw string
	swPort := 0
	switches := 0
	for i := 0; len(input.Nodes) < n; i++ {
		if sw == "" || swPort == 47 {
			sw = uuid.NewString()
			switches++
			input.Nodes = append(input.Nodes, NodeDTO{ID: sw, Type: "switch", Name: fmt.Sprintf("Switch %d", switches),
				X: float64(switches * 400), Y: 300, Details: map[string]any{"ports": 48}})
			// Switches hang off the router's LAN and its port networks in turn.
			input.Edges = append(input.Edges, EdgeDTO{Source: router, SourceHandle: fmt.Sprintf("eth%d", switches),
				Target: sw, TargetHandle: TargetHandle, Type: "ethernet", Speed: "10 GbE"})
			swPort = 0
			continue
		}
		swPort++
		host := uuid.NewString()
		nodeType := types[i%len(types)]
		node := NodeDTO{ID: host, Type: nodeType, Name: fmt.Sprintf("%s-%d", nodeType, i), X: float64(i * 10), Y: 600,
			PowerDraw: 40, MacAddress: fmt.Sprintf("aa:bb:cc:%02x:%02x:%02x", i>>16&0xff, i>>8&0xff, i&0xff),
			Details: map[string]any{"cpu": 8, "ram": 32}}
		if i%2 == 0 && (nodeType == "server" || nodeType == "nas" || nodeType == "minipc") {
			for g, name := range []string{"Jellyfin", "Pi-hole", "Grafana"} {
				node.VMs = append(node.VMs, VMDTO{ID: uuid.NewString(), Name: fmt.Sprintf("%s %d", name, g), Type: "container",
					Status: "running", CPUCores: 1, RAMMB: 1024, Details: map[string]any{"catalog_service_name": name}})
			}
		}
		input.Nodes = append(input.Nodes, node)
		input.Edges = append(input.Edges, EdgeDTO{Source: sw, SourceHandle: fmt.Sprintf("eth%d", swPort),
			Target: host, TargetHandle: TargetHandle, Type: "ethernet", Speed: "1 GbE"})
	}
	return input
}

// scaleFixture saves a build of n devices against the real hlbIPAM.
func scaleFixture(b *testing.B, n int) (*BuildService, *IPService, uuid.UUID, uuid.UUID, SyncGraphInput) {
	b.Helper()
	tx := testDB.Begin()
	b.Cleanup(func() { tx.Rollback() })
	builds, ip := NewBuildService(tx), NewIPService(tx)
	user := newScaleUser(b, builds)
	created, err := builds.Create(user, SyncGraphInput{Name: "Scale"})
	if err != nil {
		b.Fatalf("create: %v", err)
	}
	input := scaleInput(n)
	input.Revision = created.Revision
	saved, err := builds.UpdateAndCalculate(created.ID, user, input, ip)
	if err != nil {
		b.Fatalf("save: %v", err)
	}
	snapshot, err := BuildToSyncInput(saved)
	if err != nil {
		b.Fatalf("snapshot: %v", err)
	}
	return builds, ip, created.ID, user, snapshot
}

func newScaleUser(b *testing.B, builds *BuildService) uuid.UUID {
	b.Helper()
	user := struct {
		ID       uuid.UUID `gorm:"type:uuid;default:gen_random_uuid();primaryKey"`
		Email    string
		GoogleID string
	}{Email: uuid.NewString() + "@scale.test", GoogleID: uuid.NewString()}
	if err := builds.db.Table("users").Create(&user).Error; err != nil {
		b.Fatalf("user: %v", err)
	}
	return user.ID
}

// BenchmarkScaleSave is one autosave of a 1000-device build: the graph is
// written again and its addresses calculated, as PUT /builds/:id/topology does.
func BenchmarkScaleSave(b *testing.B) {
	builds, ip, buildID, user, snapshot := scaleFixture(b, 1000)
	b.ResetTimer()
	for b.Loop() {
		snapshot.Revision = mustRevision(b, builds, buildID)
		if _, err := builds.UpdateAndCalculate(buildID, user, snapshot, ip); err != nil {
			b.Fatalf("save: %v", err)
		}
	}
}

func BenchmarkScaleValidate(b *testing.B) {
	_, ip, buildID, _, _ := scaleFixture(b, 1000)
	b.ResetTimer()
	for b.Loop() {
		if _, err := ip.ValidateNetwork(buildID); err != nil {
			b.Fatalf("validate: %v", err)
		}
	}
}

func BenchmarkScaleGetByID(b *testing.B) {
	builds, _, buildID, _, _ := scaleFixture(b, 1000)
	b.ResetTimer()
	for b.Loop() {
		if _, err := builds.GetByID(buildID); err != nil {
			b.Fatalf("get: %v", err)
		}
	}
}

func BenchmarkScaleAddressPlan(b *testing.B) {
	_, ip, buildID, _, _ := scaleFixture(b, 1000)
	b.ResetTimer()
	for b.Loop() {
		if _, err := ip.AddressPlan(buildID); err != nil {
			b.Fatalf("address plan: %v", err)
		}
	}
}

func mustRevision(b *testing.B, builds *BuildService, buildID uuid.UUID) uint64 {
	b.Helper()
	var revision uint64
	if err := builds.db.Table("builds").Select("revision").Where("id = ?", buildID).Scan(&revision).Error; err != nil {
		b.Fatalf("revision: %v", err)
	}
	return revision
}
