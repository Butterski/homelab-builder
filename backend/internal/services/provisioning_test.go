package services

import (
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func TestProvisioning_MainTfOfAProxmoxHost(t *testing.T) {
	web := testGuest("web01", "vm", map[string]any{"address_mode": "static"})
	web.IP, web.CPUCores, web.RAMMB = "192.168.1.50", 2, 2048
	dns := testGuest("dns01", "lxc", map[string]any{"proxmox_vmid": 105})
	host := testHost("PVE", "server", "192.168.1.10", web, dns)
	host.Details = []byte(`{"proxmox_node":"pve"}`)
	build := &models.Build{Name: "Lab", Revision: 4, Nodes: []models.Node{host}}
	networkID := "net-1"
	plan := &AddressPlan{
		Networks: []AddressNetwork{{ID: networkID, Subnet: "192.168.1.0/24", Gateway: "192.168.1.1"}},
		Entries:  []AddressEntry{{ID: web.ID.String(), Kind: "guest", NetworkID: &networkID, Mode: "static", IP: "192.168.1.50"}},
	}

	files := provisioningFiles(build, plan, buildLabels(build))
	if len(files) != 3 || files[0].Path != "provisioning/proxmox/main.tf" ||
		files[1].Path != "provisioning/proxmox/terraform.tfvars.example" || files[2].Path != "provisioning/proxmox/README.md" {
		t.Fatalf("files: %+v", files)
	}
	main := files[0].Content
	for _, want := range []string{
		`resource "proxmox_virtual_environment_vm" "web01"`,
		"vm_id           = 200",
		`address = "192.168.1.50/24"`,
		`gateway = "192.168.1.1"`,
		`resource "proxmox_virtual_environment_container" "dns01"`,
		"import {\n  to = proxmox_virtual_environment_container.dns01\n  id = \"pve/105\"\n}",
		`version = "~> 0.127.0"`,
		`node_name       = "pve"`,
	} {
		if !strings.Contains(main, want) {
			t.Errorf("main.tf lacks %q:\n%s", want, main)
		}
	}
	if !strings.Contains(files[1].Content, `proxmox_endpoint = "https://192.168.1.10:8006/"`) {
		t.Errorf("tfvars: %s", files[1].Content)
	}
}

func TestProvisioning_NoProxmoxHostNoFiles(t *testing.T) {
	host := testHost("NAS", "nas", "192.168.1.10", testGuest("web01", "vm", nil))
	build := &models.Build{Name: "Lab", Nodes: []models.Node{host}}
	if files := provisioningFiles(build, nil, buildLabels(build)); len(files) != 0 {
		t.Fatalf("files: %+v", files)
	}
}

func TestProvisioning_AdoptedGuestsDisksAndDatastore(t *testing.T) {
	web := testGuest("web01", "vm", nil)
	dns := testGuest("dns01", "lxc", map[string]any{"proxmox_vmid": 105, "disk_gb": 12.3})
	host := testHost("PVE", "server", "192.168.1.10", web, dns)
	host.Details = []byte(`{"proxmox_node":"pve"}`)
	build := &models.Build{Name: "Lab", Nodes: []models.Node{host}}
	files := provisioningFiles(build, nil, buildLabels(build))
	main := files[0].Content
	_, container, _ := strings.Cut(main, `resource "proxmox_virtual_environment_container"`)
	container, _, _ = strings.Cut(container, "\nresource ")
	_, vm, _ := strings.Cut(main, `resource "proxmox_virtual_environment_vm"`)
	vm, _, _ = strings.Cut(vm, "\nresource ")
	if !strings.Contains(container, "lifecycle {\n    prevent_destroy = true\n    ignore_changes  = all\n  }") {
		t.Errorf("adopted container lacks lifecycle:\n%s", container)
	}
	if strings.Contains(vm, "lifecycle") {
		t.Errorf("a new vm has no lifecycle:\n%s", vm)
	}
	if !strings.Contains(container, "size         = 13\n") {
		t.Errorf("disk 12.3 GB is not rounded up to 13:\n%s", container)
	}
	if !strings.Contains(vm, "initialization {\n    datastore_id = var.datastore_id\n") {
		t.Errorf("vm initialization lacks the datastore:\n%s", vm)
	}
	if !strings.Contains(files[2].Content, "lifecycle") {
		t.Errorf("README does not explain adoption: %s", files[2].Content)
	}
}

func TestHCLString(t *testing.T) {
	got := hclString("a\"b\\c ${x} %{y} $z\nq")
	want := `"a\"b\\c $${x} %%{y} $z\nq"`
	if got != want {
		t.Fatalf("hclString = %s, want %s", got, want)
	}
}
