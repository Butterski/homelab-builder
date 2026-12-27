package services

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

// testGuest is an in-memory guest; created orders the labels of buildLabels.
func testGuest(name, kind string, details map[string]any) models.VirtualMachine {
	raw, _ := json.Marshal(details)
	return models.VirtualMachine{ID: uuid.New(), Name: name, Type: kind, Details: raw}
}

var testClock = time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC)

func testHost(name, kind, ip string, guests ...models.VirtualMachine) models.Node {
	testClock = testClock.Add(time.Minute)
	for i := range guests {
		guests[i].CreatedAt = testClock.Add(time.Duration(i+1) * time.Second)
	}
	return models.Node{ID: uuid.New(), Name: name, Type: kind, IP: ip, Details: json.RawMessage(`{}`), VirtualMachines: guests, CreatedAt: testClock}
}

func deploymentOf(t *testing.T, deployments []HostDeployment, host string) HostDeployment {
	t.Helper()
	for _, dep := range deployments {
		if dep.Host == host {
			return dep
		}
	}
	t.Fatalf("no deployment for %s in %+v", host, deployments)
	return HostDeployment{}
}

func guestOf(t *testing.T, dep HostDeployment, name string) DeployedGuest {
	t.Helper()
	for _, guest := range dep.Guests {
		if guest.Name == name {
			return guest
		}
	}
	t.Fatalf("no guest %s on %s", name, dep.Host)
	return DeployedGuest{}
}

func portOf(t *testing.T, guest DeployedGuest, proto string, container int) PublishedPort {
	t.Helper()
	for _, port := range guest.Ports {
		if port.Proto == proto && port.Container == container {
			return port
		}
	}
	t.Fatalf("%s has no port %s/%d: %+v", guest.Name, proto, container, guest.Ports)
	return PublishedPort{}
}

func TestPlanDeployments_OneFilePerHost(t *testing.T) {
	build := &models.Build{Nodes: []models.Node{
		testHost("Router", "router", "192.168.1.1", testGuest("AdGuard Home", "container", nil)),
		testHost("Media Box", "server", "192.168.1.20", testGuest("Jellyfin", "container", nil), testGuest("Plex VM", "vm", nil)),
		testHost("NAS", "nas", "192.168.1.10", testGuest("Nextcloud", "container", nil)),
	}}
	deployments := PlanDeployments(build, nil, buildLabels(build))
	if len(deployments) != 2 || deployments[0].Host != "Media Box" || deployments[1].Host != "NAS" {
		t.Fatalf("deployments: %+v", deployments)
	}
	if deployments[0].Folder != "media-box" || deployments[1].Folder != "nas" {
		t.Fatalf("folders: %s, %s", deployments[0].Folder, deployments[1].Folder)
	}
	if len(deployments[0].Guests) != 1 || deployments[0].Guests[0].Key != "jellyfin" {
		t.Fatalf("a VM is a machine, not a container: %+v", deployments[0].Guests)
	}
}

func TestPlanDeployments_FixedPortHeldByAnotherService(t *testing.T) {
	build := &models.Build{Nodes: []models.Node{testHost("nas", "nas", "192.168.1.10",
		testGuest("A qBittorrent", "container", map[string]any{"catalog_service_name": "qBittorrent"}),
		testGuest("B Nextcloud", "container", map[string]any{"catalog_service_name": "Nextcloud"}),
		testGuest("C Vaultwarden", "container", map[string]any{"catalog_service_name": "Vaultwarden"}),
	)}}
	dep := PlanDeployments(build, nil, buildLabels(build))[0]
	if port := portOf(t, guestOf(t, dep, "A qBittorrent"), "tcp", 8080); port.Host != 8080 || port.Remapped {
		t.Fatalf("qBittorrent keeps its fixed port: %+v", port)
	}
	if port := portOf(t, guestOf(t, dep, "B Nextcloud"), "tcp", 80); port.Host != 8081 || !port.Remapped {
		t.Fatalf("Nextcloud moves to the next free port: %+v", port)
	}
	if port := portOf(t, guestOf(t, dep, "C Vaultwarden"), "tcp", 80); port.Host != 8000 || port.Remapped {
		t.Fatalf("Vaultwarden keeps its default: %+v", port)
	}
}

func TestPlanDeployments_FixedPortDropped(t *testing.T) {
	build := &models.Build{Nodes: []models.Node{testHost("nas", "nas", "192.168.1.10",
		testGuest("Ad blocker", "container", map[string]any{"catalog_service_name": "Pi-hole"}), testGuest("AdGuard Home", "container", nil),
	)}}
	dep := PlanDeployments(build, nil, buildLabels(build))[0]
	adguard := guestOf(t, dep, "AdGuard Home")
	for _, proto := range []string{"tcp", "udp"} {
		if port := portOf(t, adguard, proto, 53); !port.Dropped || port.Host != 0 {
			t.Fatalf("AdGuard's %s/53 is dropped: %+v", proto, port)
		}
	}
	if port := portOf(t, guestOf(t, dep, "Ad blocker"), "udp", 53); port.Host != 53 {
		t.Fatalf("Pi-hole keeps port 53: %+v", port)
	}
	want := "AdGuard Home cannot publish udp/53: Ad blocker already uses it on this host"
	if !strings.Contains(strings.Join(dep.Warnings, "\n"), want) {
		t.Fatalf("warnings: %v", dep.Warnings)
	}
}

func TestPlanDeployments_GamePortsAreTaken(t *testing.T) {
	// Valheim's ports moved by 4903 land on 7359/udp, Jellyfin's discovery port.
	game := map[string]any{gaming.InstanceKey: gaming.Instance{Profile: "valheim", PortOffset: 4903}.Details()}
	build := &models.Build{Nodes: []models.Node{testHost("nas", "nas", "192.168.1.10",
		testGuest("Jellyfin", "container", nil), testGuest("Valheim", "container", game),
	)}}
	dep := PlanDeployments(build, nil, buildLabels(build))[0]
	if len(dep.Guests) != 1 {
		t.Fatalf("a game server stays in the game files: %+v", dep.Guests)
	}
	port := portOf(t, dep.Guests[0], "udp", 7359)
	if port.Host == 7359 || !port.Remapped {
		t.Fatalf("Jellyfin's discovery port moves off the game's: %+v", port)
	}
}

func TestPlanDeployments_MacvlanAndUnknown(t *testing.T) {
	macvlan := testGuest("Jellyfin", "container", map[string]any{"container_network": "macvlan"})
	macvlan.IP = "192.168.1.60"
	build := &models.Build{Nodes: []models.Node{testHost("nas", "nas", "192.168.1.10", macvlan, testGuest("My App", "container", nil))}}
	dep := PlanDeployments(build, nil, buildLabels(build))[0]
	guest := guestOf(t, dep, "Jellyfin")
	if !guest.Macvlan || guest.IP != "192.168.1.60" {
		t.Fatalf("macvlan guest: %+v", guest)
	}
	for _, port := range guest.Ports {
		if port.Host != 0 {
			t.Fatalf("a macvlan guest publishes nothing: %+v", guest.Ports)
		}
	}
	if len(dep.Skipped) != 1 || dep.Skipped[0] != "My App: not in the service library, so its image and ports are unknown" {
		t.Fatalf("skipped: %v", dep.Skipped)
	}
}

func TestAnsibleInventory_Groups(t *testing.T) {
	proxmox := testHost("PVE", "server", "192.168.1.5", testGuest("Home Assistant", "lxc", nil))
	proxmox.Details = json.RawMessage(`{"proxmox_node":"pve"}`)
	proxmox.VirtualMachines[0].IP = "192.168.1.30"
	docker := testHost("Docker Box", "minipc", "192.168.1.6", testGuest("Jellyfin", "container", nil))
	build := &models.Build{Nodes: []models.Node{proxmox, docker, testHost("Router", "router", "192.168.1.1")}}
	labels := buildLabels(build)
	inventory := ansibleInventory(build, PlanDeployments(build, nil, buildLabels(build)), labels)
	for _, want := range []string{
		"[proxmox_hosts]\npve ansible_host=192.168.1.5\n",
		"[proxmox_hosts:vars]\nansible_user=root\n",
		"[docker_hosts]\ndocker-box ansible_host=192.168.1.6\n",
		"[servers]\ndocker-box ansible_host=192.168.1.6\n",
		"[lxc]\nhome-assistant ansible_host=192.168.1.30\n",
	} {
		if !strings.Contains(inventory, want) {
			t.Errorf("inventory lacks %q:\n%s", want, inventory)
		}
	}
	if strings.Contains(inventory, "jellyfin") || strings.Contains(inventory, "router") || strings.Contains(inventory, "[vms]") {
		t.Fatalf("containers, routers and empty groups stay out:\n%s", inventory)
	}
}

func TestTimezoneSetting(t *testing.T) {
	if err := validateBuildSettings(map[string]any{"timezone": "Europe/Berlin"}); err != nil {
		t.Fatalf("a known zone is refused: %v", err)
	}
	err := validateBuildSettings(map[string]any{"timezone": "Mars/Olympus"})
	if err == nil || !strings.Contains(err.Error(), "settings.timezone is not a known time zone") {
		t.Fatalf("an unknown zone: %v", err)
	}
	if got := ReadDeploySettings(json.RawMessage(`{}`)); got != "Etc/UTC" {
		t.Fatalf("default zone %q", got)
	}
	if got := ReadDeploySettings(json.RawMessage(`{"timezone":"Europe/Berlin"}`)); got != "Europe/Berlin" {
		t.Fatalf("zone %q", got)
	}
}

func TestContainerNetworkValidation(t *testing.T) {
	node := func(vm VMDTO) []NodeDTO { return []NodeDTO{{Name: "NAS", Type: "nas", VMs: []VMDTO{vm}}} }
	if err := validateAddressSettings(node(VMDTO{Name: "Jellyfin", Type: "container", Details: map[string]any{"container_network": "macvlan"}})); err != nil {
		t.Fatalf("macvlan on a container is refused: %v", err)
	}
	want := `Plex on NAS: details.container_network must be "macvlan" and only on a container`
	for _, vm := range []VMDTO{
		{Name: "Plex", Type: "vm", Details: map[string]any{"container_network": "macvlan"}},
		{Name: "Plex", Type: "container", Details: map[string]any{"container_network": "bridge"}},
	} {
		if err := validateAddressSettings(node(vm)); err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%+v: %v", vm, err)
		}
	}
}
