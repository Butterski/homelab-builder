package services

import (
	"fmt"
	"math"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

const provisioningProviderVersion = "~> 0.127.0"

// provisioningFiles writes OpenTofu files that create the vm and lxc guests of
// the build's Proxmox hosts with the bpg/proxmox provider, and adopt the ones
// that already exist on the cluster. No such guest: no files.
func provisioningFiles(build *models.Build, plan *AddressPlan, labels map[string]string) []GeneratedFile {
	type guest struct {
		node models.Node
		vm   models.VirtualMachine
	}
	var guests []guest
	firstHostIP := ""
	for _, node := range nodesByName(build.Nodes) {
		if !isProxmoxHost(node) {
			continue
		}
		if firstHostIP == "" && isIPv4(node.IP) {
			firstHostIP = node.IP
		}
		for _, vm := range guestsByName(node.VirtualMachines) {
			if vm.Type == "vm" || vm.Type == "lxc" {
				guests = append(guests, guest{node: node, vm: vm})
			}
		}
	}
	if len(guests) == 0 {
		return []GeneratedFile{}
	}
	vmids := plannedVMIDs(build, labels)
	entries, networks := map[string]AddressEntry{}, map[string]AddressNetwork{}
	if plan != nil {
		for _, entry := range plan.Entries {
			entries[entry.ID] = entry
		}
		for _, network := range plan.Networks {
			networks[network.ID] = network
		}
	}

	var out strings.Builder
	fmt.Fprintf(&out, `# OpenTofu / Terraform for the Proxmox guests of the HLBuilder project %q, revision %d.
# Run: tofu init && tofu plan && tofu apply. Guests that already exist on the cluster are adopted by the import blocks.
terraform {
  required_version = ">= 1.6.0"
  required_providers {
    proxmox = {
      source  = "bpg/proxmox"
      version = %q
    }
  }
}

provider "proxmox" {
  endpoint  = var.proxmox_endpoint
  api_token = var.proxmox_api_token
  insecure  = var.proxmox_insecure
}

variable "proxmox_endpoint" {
  type = string
}

variable "proxmox_api_token" {
  type      = string
  sensitive = true
}

variable "proxmox_insecure" {
  type    = bool
  default = false
}

variable "vm_template_id" {
  type        = number
  description = "VM id of a cloud-init template to clone"
}

variable "lxc_template_file_id" {
  type        = string
  description = "Container template, e.g. local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst"
}

variable "datastore_id" {
  type    = string
  default = "local-lvm"
}

variable "bridge" {
  type    = string
  default = "vmbr0"
}

variable "vm_username" {
  type    = string
  default = "admin"
}

variable "ssh_public_keys" {
  type    = list(string)
  default = []
}
`, oneLine(build.Name), build.Revision, provisioningProviderVersion)

	var imports strings.Builder
	for _, g := range guests {
		vmID := g.vm.ID.String()
		details, _ := detailsMap(g.vm.Details)
		nodeName := labels[g.node.ID.String()]
		nodeDetails, _ := detailsMap(g.node.Details)
		if name, _ := nodeDetails[DetailProxmoxNode].(string); strings.TrimSpace(name) != "" {
			nodeName = strings.TrimSpace(name)
		}
		label := labels[vmID]
		resource := tofuResourceName(label)
		cores := int(math.Ceil(g.vm.CPUCores))
		if cores < 1 {
			cores = 1
		}
		memory := g.vm.RAMMB
		if memory <= 0 {
			memory = 512
			if g.vm.Type == "vm" {
				memory = 2048
			}
		}
		diskGB := detailFloat(details, guestDiskKey)
		ipConfig := tofuIPConfig(g.vm, entries[vmID], networks)
		existing := int(detailFloat(details, guestVMIDKey))
		// An adopted guest is never replaced or changed by a plan made from HLBuilder's figures.
		lifecycle := ""
		if existing > 0 {
			lifecycle = "  lifecycle {\n    prevent_destroy = true\n    ignore_changes  = all\n  }\n"
		}

		if g.vm.Type == "vm" {
			fmt.Fprintf(&out, "\nresource \"proxmox_virtual_environment_vm\" %q {\n", resource)
			fmt.Fprintf(&out, "  node_name       = %s\n  vm_id           = %d\n  name            = %s\n  tags            = [\"hlbuilder\"]\n  stop_on_destroy = true\n",
				hclString(nodeName), vmids[vmID], hclString(label))
			if diskGB > 0 {
				fmt.Fprintf(&out, "  # disk: %s GB planned; resize the clone's disk to it after the first apply.\n", formatTofuNumber(diskGB))
			}
			fmt.Fprintf(&out, "  clone { vm_id = var.vm_template_id }\n  agent { enabled = false }\n  cpu { cores = %d }\n  memory { dedicated = %d }\n"+
				"  network_device { bridge = var.bridge }\n  initialization {\n    datastore_id = var.datastore_id\n%s    user_account {\n      username = var.vm_username\n      keys     = var.ssh_public_keys\n    }\n  }\n%s}\n",
				cores, memory, ipConfig, lifecycle)
		} else {
			size := 8
			if diskGB > 0 {
				size = int(math.Ceil(diskGB))
			}
			fmt.Fprintf(&out, "\nresource \"proxmox_virtual_environment_container\" %q {\n", resource)
			fmt.Fprintf(&out, "  node_name    = %s\n  vm_id        = %d\n  tags         = [\"hlbuilder\"]\n  unprivileged = true\n"+
				"  initialization {\n    hostname = %s\n%s    user_account { keys = var.ssh_public_keys }\n  }\n"+
				"  cpu { cores = %d }\n  memory { dedicated = %d }\n  disk {\n    datastore_id = var.datastore_id\n    size         = %d\n  }\n"+
				"  network_interface {\n    name   = \"eth0\"\n    bridge = var.bridge\n  }\n"+
				"  operating_system {\n    template_file_id = var.lxc_template_file_id\n    type             = \"debian\"\n  }\n%s}\n",
				hclString(nodeName), vmids[vmID], hclString(label), ipConfig, cores, memory, size, lifecycle)
		}
		if existing > 0 {
			kind := "proxmox_virtual_environment_container"
			if g.vm.Type == "vm" {
				kind = "proxmox_virtual_environment_vm"
			}
			fmt.Fprintf(&imports, "\nimport {\n  to = %s.%s\n  id = %s\n}\n", kind, resource, hclString(fmt.Sprintf("%s/%d", nodeName, existing)))
		}
	}
	out.WriteString(imports.String())

	endpoint := firstHostIP
	if endpoint == "" {
		endpoint = "192.0.2.10"
	}
	tfvars := fmt.Sprintf(`proxmox_endpoint = "https://%s:8006/"
proxmox_api_token = "root@pam!hlbuilder=<secret>"
proxmox_insecure = true
vm_template_id = 9000
lxc_template_file_id = "local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst"
ssh_public_keys = ["ssh-ed25519 AAAA..."]
`, endpoint)
	readme := `# OpenTofu for the Proxmox guests of this project
This needs OpenTofu or Terraform 1.6 or later, and a Proxmox API token that may create virtual machines and containers.
Copy terraform.tfvars.example to terraform.tfvars and fill in the endpoint, the token and the templates.
Run tofu init, then tofu plan to see what changes, then tofu apply.
Guests that already exist on the cluster are adopted by the import blocks, not created again; their lifecycle blocks keep tofu from changing or destroying them.
Containers (Docker) are deployed with the compose files of the deployment folder, not here.
`
	return []GeneratedFile{
		{Path: "provisioning/proxmox/main.tf", Title: "OpenTofu", Content: out.String()},
		{Path: "provisioning/proxmox/terraform.tfvars.example", Title: "OpenTofu variables", Content: tfvars},
		{Path: "provisioning/proxmox/README.md", Title: "OpenTofu README", Content: readme},
	}
}

// hclString writes a value as an HCL string literal: quotes and backslashes
// escaped, control characters as escapes, and the template openers ${ and %{
// doubled so they stay literal text.
func hclString(value string) string {
	var b strings.Builder
	b.WriteByte('"')
	for i, r := range value {
		switch {
		case r == '"' || r == '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\r':
			b.WriteString(`\r`)
		case r == '\t':
			b.WriteString(`\t`)
		case isLineBreaking(r):
			fmt.Fprintf(&b, `\u%04X`, r)
		case (r == '$' || r == '%') && strings.HasPrefix(value[i+1:], "{"):
			b.WriteRune(r)
			b.WriteRune(r)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

// tofuResourceName turns a DNS label into an OpenTofu resource name.
func tofuResourceName(label string) string {
	name := strings.ReplaceAll(label, "-", "_")
	if name != "" && name[0] >= '0' && name[0] <= '9' {
		name = "g_" + name
	}
	return name
}

// tofuIPConfig writes the ip_config block of a guest from its address mode and
// its network in the address plan (a /24 without gateway when unknown).
func tofuIPConfig(vm models.VirtualMachine, entry AddressEntry, networks map[string]AddressNetwork) string {
	mode := storedAddressMode(vm.Details)
	switch mode {
	case "none":
		return ""
	case "dhcp":
		return "    ip_config {\n      ipv4 { address = \"dhcp\" }\n    }\n"
	}
	ip := entry.IP
	if ip == "" {
		ip = vm.IP
	}
	if !isIPv4(ip) {
		return ""
	}
	prefix, gateway := "24", ""
	if entry.NetworkID != nil {
		if network, ok := networks[*entry.NetworkID]; ok {
			if _, bits, found := strings.Cut(network.Subnet, "/"); found && bits != "" {
				prefix = bits
			}
			gateway = network.Gateway
		}
	}
	if gateway == "" {
		return fmt.Sprintf("    ip_config {\n      ipv4 { address = \"%s/%s\" }\n    }\n", ip, prefix)
	}
	return fmt.Sprintf("    ip_config {\n      ipv4 {\n        address = \"%s/%s\"\n        gateway = %s\n      }\n    }\n", ip, prefix, hclString(gateway))
}

func formatTofuNumber(value float64) string {
	return strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.2f", value), "0"), ".")
}
