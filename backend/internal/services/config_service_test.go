package services

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestConfigService_GenerateDockerCompose_DuplicateKeys(t *testing.T) {
	tx := testTx(t)
	buildSvc := NewBuildService(tx)
	configSvc := NewConfigService(tx)

	user := models.User{Email: uuid.NewString() + "@t.com", Name: "Tester", GoogleID: uuid.NewString()}
	tx.Create(&user)

	// Create a build with multiple VMs of the same type (same name: Pi-hole)
	build, err := buildSvc.Create(user.ID, SyncGraphInput{
		Name: "Duplicate Services Build",
		Nodes: []NodeDTO{
			{
				ID:   uuid.NewString(),
				Type: "server",
				Name: "Server 1",
				VMs: []VMDTO{
					{ID: uuid.NewString(), Type: "container", Name: "Pi-hole"},
					{ID: uuid.NewString(), Type: "container", Name: "Pi-hole"},
				},
			},
		},
	})
	if err != nil {
		t.Fatalf("Create build failed: %v", err)
	}

	bundle, err := configSvc.GenerateAll(build.ID, user.ID)
	if err != nil {
		t.Fatalf("GenerateAll failed: %v", err)
	}
	if len(bundle.Deployment) != 1 {
		t.Fatalf("expected one host stack, got %+v", bundle.Deployment)
	}
	composeStr, envStr := bundle.Deployment[0].Compose, bundle.Deployment[0].Env

	// Container keys are DNS labels, unique within the host.
	for _, want := range []string{"  pi-hole:\n", "  pi-hole-2:\n", "    container_name: pi-hole\n", "    container_name: pi-hole-2\n",
		"      FTLCONF_webserver_api_password: ${PI_HOLE_WEB_PASSWORD}\n"} {
		if !strings.Contains(composeStr, want) {
			t.Errorf("compose lacks %q:\n%s", want, composeStr)
		}
	}
	for _, want := range []string{"PI_HOLE_WEB_PASSWORD=\n", "PI_HOLE_2_WEB_PASSWORD=\n"} {
		if !strings.Contains(envStr, want) {
			t.Errorf(".env lacks %q:\n%s", want, envStr)
		}
	}
}

func TestConfigService_GenerateAll_Authorization(t *testing.T) {
	tx := testTx(t)
	buildSvc := NewBuildService(tx)
	configSvc := NewConfigService(tx)

	// User 1 owns the build
	user1 := models.User{Email: uuid.NewString() + "@u1.com", Name: "U1", GoogleID: uuid.NewString()}
	tx.Create(&user1)
	build, err := buildSvc.Create(user1.ID, SyncGraphInput{
		Name: "Private Build",
		Nodes: []NodeDTO{
			{ID: uuid.NewString(), Type: "server", Name: "S1", VMs: []VMDTO{{ID: uuid.NewString(), Type: "container", Name: "Pi-hole"}}},
		},
	})
	if err != nil {
		t.Fatalf("Create build failed: %v", err)
	}

	// User 2 tries to generate config
	user2 := models.User{Email: uuid.NewString() + "@u2.com", Name: "U2", GoogleID: uuid.NewString()}
	tx.Create(&user2)

	// Generate config with owner ID should succeed
	_, err = configSvc.GenerateAll(build.ID, user1.ID)
	if err != nil {
		t.Errorf("expected owner to succeed, got error: %v", err)
	}

	// Generate config with attacker ID should fail
	_, err = configSvc.GenerateAll(build.ID, user2.ID)
	if err == nil {
		t.Error("expected non-owner request to be rejected with error, but it succeeded")
	} else if !strings.Contains(err.Error(), "unauthorized") {
		t.Errorf("expected unauthorized error, got: %v", err)
	}
}

func TestConfigService_GenerateCompleteExport(t *testing.T) {
	tx := testTx(t)
	buildSvc := NewBuildService(tx)
	configSvc := NewConfigService(tx)
	user := models.User{Email: uuid.NewString() + "@export.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	build, err := buildSvc.Create(user.ID, SyncGraphInput{
		Name: "Export Lab",
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router", IP: "192.168.1.1"},
			{ID: "server", Type: "server", Name: "Server", IP: "192.168.1.150", VMs: []VMDTO{
				{ID: "pihole", Type: "container", Name: "Pi-hole", IP: "192.168.1.151"},
				{ID: "unknown", Type: "container", Name: "Unverified Service", IP: "192.168.1.152"},
			}},
		},
		Edges: []EdgeDTO{{Source: "router", Target: "server"}},
	})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}

	archive, filename, err := configSvc.GenerateCompleteExport(build.ID, user.ID)
	if err != nil {
		t.Fatalf("generate export: %v", err)
	}
	if filename != "export-lab-export.zip" {
		t.Fatalf("unexpected filename %q", filename)
	}
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatalf("open zip: %v", err)
	}
	entries := make(map[string]string, len(reader.File))
	for _, file := range reader.File {
		stream, openErr := file.Open()
		if openErr != nil {
			t.Fatalf("open %s: %v", file.Name, openErr)
		}
		contents, readErr := io.ReadAll(stream)
		_ = stream.Close()
		if readErr != nil {
			t.Fatalf("read %s: %v", file.Name, readErr)
		}
		entries[file.Name] = string(contents)
	}
	for _, required := range []string{
		"manifest.json", "topology.json", "network/ip-plan.csv", "network/port-map.csv",
		"hardware/rack-plan.csv", "hardware/power-budget.csv", "hardware/shopping-list.csv",
		"deployment/server/docker-compose.yml", "deployment/server/.env.example", "automation/playbook.yml",
		"automation/ansible-inventory.ini", "implementation-checklist.md",
	} {
		if _, exists := entries[required]; !exists {
			t.Errorf("missing export entry %s", required)
		}
	}
	if _, exists := entries["deployment/docker-compose.yml"]; exists {
		t.Error("the single build-wide compose file is gone: each host has its own")
	}
	compose := entries["deployment/server/docker-compose.yml"]
	if strings.Contains(compose, "unverified-service") {
		t.Error("unverified service must not receive an invented image")
	}
	if !strings.Contains(entries["deployment/server/.env.example"], "PI_HOLE_WEB_PASSWORD=\n") {
		t.Error("the secret is missing from .env.example")
	}
	if !strings.Contains(entries["manifest.json"], "Unverified Service on Server is not in the service library") {
		t.Error("manifest should explain why an unverified service was omitted")
	}
	if strings.Contains(compose, "changeme") {
		t.Error("Docker Compose must not contain a hard-coded default secret")
	}
	if !strings.Contains(compose, "FTLCONF_webserver_api_password: ${PI_HOLE_WEB_PASSWORD}") {
		t.Error("Docker Compose must reference the environment variable")
	}
	if !strings.Contains(entries["proxy/nginx.conf"], "server_name pi-hole.home.arpa;") {
		t.Errorf("nginx config lacks the service's name:\n%s", entries["proxy/nginx.conf"])
	}
	if !strings.Contains(entries["automation/playbook.yml"], "src: ../deployment/server/") {
		t.Errorf("the playbook does not copy the host's stack:\n%s", entries["automation/playbook.yml"])
	}
}

// A router runs its services as packages on its own address: they are not
// containers, so no compose file carries them and the export does not ask for
// an address of their own. Ansible lists machines, never packages.
func TestConfigService_RouterPackagesStayOutOfCompose(t *testing.T) {
	tx := testTx(t)
	buildSvc := NewBuildService(tx)
	configSvc := NewConfigService(tx)
	user := models.User{Email: uuid.NewString() + "@export.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	game := map[string]any{gaming.InstanceKey: gaming.Instance{Profile: "valheim"}.Details()}
	build, err := buildSvc.Create(user.ID, SyncGraphInput{
		Name: "Router packages",
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router", IP: "192.168.1.1", VMs: []VMDTO{
				{ID: "adguard", Type: "container", Name: "AdGuard Home", IP: "192.168.1.1"},
				{ID: "wireguard", Type: "other", Name: "WireGuard"},
				{ID: "valheim", Type: "container", Name: "Valheim", Details: game},
			}},
			{ID: "server", Type: "server", Name: "Server", IP: "192.168.1.150", VMs: []VMDTO{
				{ID: "kuma", Type: "container", Name: "Uptime Kuma", IP: "192.168.1.151"},
			}},
		},
		Edges: []EdgeDTO{{Source: "router", Target: "server"}},
	})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}

	bundle, err := configSvc.GenerateAll(build.ID, user.ID)
	if err != nil {
		t.Fatalf("generate: %v", err)
	}
	if len(bundle.Deployment) != 1 || bundle.Deployment[0].Host != "Server" {
		t.Fatalf("only the server gets a stack: %+v", bundle.Deployment)
	}
	compose := bundle.Deployment[0].Compose
	if !strings.Contains(compose, "  uptime-kuma:\n") {
		t.Fatalf("the server's container is missing:\n%s", compose)
	}
	if strings.Contains(compose, "adguard") {
		t.Fatalf("a router package became a container:\n%s", compose)
	}
	if len(bundle.GameCompose) != 0 {
		t.Fatalf("a router gets no game compose file: %+v", bundle.GameCompose)
	}
	if strings.Contains(bundle.AnsibleInventory, "adguard") || !strings.Contains(bundle.AnsibleInventory, "server ansible_host=192.168.1.150") {
		t.Fatalf("the inventory lists machines only:\n%s", bundle.AnsibleInventory)
	}

	archive, _, err := configSvc.GenerateCompleteExport(build.ID, user.ID)
	if err != nil {
		t.Fatalf("generate export: %v", err)
	}
	reader, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatalf("open zip: %v", err)
	}
	for _, file := range reader.File {
		if strings.HasPrefix(file.Name, "gaming/") && strings.HasSuffix(file.Name, "docker-compose.yml") {
			t.Fatalf("a router package got a game compose file: %s", file.Name)
		}
		if file.Name != "manifest.json" {
			continue
		}
		stream, err := file.Open()
		if err != nil {
			t.Fatalf("open manifest: %v", err)
		}
		manifest, err := io.ReadAll(stream)
		_ = stream.Close()
		if err != nil {
			t.Fatalf("read manifest: %v", err)
		}
		for _, wrong := range []string{"WireGuard on Router has no assigned IP", "WireGuard is not a container", "Valheim on Router"} {
			if strings.Contains(string(manifest), wrong) {
				t.Fatalf("manifest warns about a router package (%q):\n%s", wrong, manifest)
			}
		}
	}
}

// Hardware linked to an inventory item is already owned: it leaves the
// shopping list for a file of its own, and the list ends with its total.
func TestExportShoppingList_OwnedHardwareAndTotals(t *testing.T) {
	build := models.Build{Nodes: []models.Node{
		{Name: "Router", Type: "router", Details: json.RawMessage(`{"price_est":120,"currency":"EUR"}`)},
		{Name: "Mini PC", Type: "minipc", Details: json.RawMessage(`{"inventory_item_id":"item-1","inventory_label":"Lenovo M75q","price_est":300,"currency":"EUR"}`),
			InternalComponents: []models.NodeComponent{
				{Name: "SSD", Type: "disk", Details: json.RawMessage(`{"price_est":"80","currency":"EUR"}`)},
			}},
		{Name: "Wall socket", Type: "power_outlet"},
	}}
	shopping := string(exportShoppingList(build))
	owned := string(exportOwnedHardware(build))
	if strings.Contains(shopping, "\nMini PC,") || strings.Contains(shopping, "Wall socket") {
		t.Errorf("owned hardware or a wall socket is on the shopping list:\n%s", shopping)
	}
	if !strings.HasSuffix(shopping, "TOTAL,,,,200.00,EUR,\n") {
		t.Errorf("the shopping list does not end with its total:\n%s", shopping)
	}
	if !strings.Contains(owned, "Mini PC,minipc,,Lenovo M75q,1,topology") || strings.Contains(owned, "Router") {
		t.Errorf("owned hardware file is wrong:\n%s", owned)
	}

	formulas := models.Build{Nodes: []models.Node{
		{Name: "=HYPERLINK(1)", Type: "router", Details: json.RawMessage(`{"model":"+cmd","price_est":0.1,"currency":"EUR"}`)},
		{Name: "@SUM(1)", Type: "server", Details: json.RawMessage(`{"inventory_item_id":"i","inventory_label":"-2+3"}`)},
		{Name: "Switch", Type: "switch", Details: json.RawMessage(`{"price_est":0.2,"currency":"EUR"}`)},
	}}
	shopping = string(exportShoppingList(formulas))
	owned = string(exportOwnedHardware(formulas))
	if !strings.Contains(shopping, "'=HYPERLINK(1),router,'+cmd,") || !strings.HasSuffix(shopping, "TOTAL,,,,0.30,EUR,\n") {
		t.Errorf("shopping list cells not neutralised or total not two decimals:\n%s", shopping)
	}
	if !strings.Contains(owned, "'@SUM(1),server,,'-2+3,1,topology") {
		t.Errorf("owned hardware cells not neutralised:\n%s", owned)
	}
}
