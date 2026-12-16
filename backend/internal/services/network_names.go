package services

import (
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// DNSLabel turns a device name into one DNS label: lowercase letters, digits
// and hyphens, at most 63 characters. A name with nothing usable takes fallback.
func DNSLabel(name, fallback string) string {
	var out strings.Builder
	dash := false
	for _, r := range strings.ToLower(name) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			out.WriteRune(r)
			dash = false
			continue
		}
		if !dash {
			out.WriteByte('-')
			dash = true
		}
	}
	label := strings.Trim(out.String(), "-")
	if len(label) > 63 {
		label = strings.TrimRight(label[:63], "-")
	}
	if label == "" && fallback != "" {
		return DNSLabel(fallback, "")
	}
	if label == "" {
		return "host"
	}
	return label
}

// uniqueLabels gives every name a DNS label of its own: the second use of a
// label gets -2, the third -3, in input order.
func uniqueLabels(names, fallbacks []string) []string {
	labels := make([]string, len(names))
	taken := make(map[string]bool, len(names))
	for i, name := range names {
		fallback := ""
		if i < len(fallbacks) {
			fallback = fallbacks[i]
		}
		base := DNSLabel(name, fallback)
		label := base
		for n := 2; taken[label]; n++ {
			label = base + "-" + strconv.Itoa(n)
		}
		taken[label] = true
		labels[i] = label
	}
	return labels
}

// networkHost is one entry of the address plan with what the network files
// need to know about it.
type networkHost struct {
	ID, Kind, Name, Label, Type, IP, MAC, Mode, NetworkID string
	Container                                             bool
	HostID                                                string
}

// collectHosts lists the entries of an address plan in their order, with
// MAC addresses from the build and a unique DNS label each. A guest the
// address manager placed in no network takes its host's.
func collectHosts(plan *AddressPlan, build *models.Build) []networkHost {
	macByID := map[string]string{}
	containers := map[string]bool{}
	for _, node := range build.Nodes {
		macByID[node.ID.String()] = node.MacAddress
		for _, vm := range node.VirtualMachines {
			macByID[vm.ID.String()] = vm.MacAddress
			containers[vm.ID.String()] = vm.Type == "container"
		}
	}
	networkOf := map[string]string{}
	for _, entry := range plan.Entries {
		if entry.Kind == "node" && entry.NetworkID != nil {
			networkOf[entry.ID] = *entry.NetworkID
		}
	}
	hosts := make([]networkHost, 0, len(plan.Entries))
	names := make([]string, 0, len(plan.Entries))
	fallbacks := make([]string, 0, len(plan.Entries))
	for _, entry := range plan.Entries {
		host := networkHost{
			ID: entry.ID, Kind: entry.Kind, Name: entry.Name, Type: entry.Type, IP: entry.IP,
			MAC: strings.TrimSpace(macByID[entry.ID]), Mode: entry.Mode, HostID: entry.HostID,
			Container: containers[entry.ID],
		}
		if host.Mode == "" {
			host.Mode = addressModeAuto
		}
		if entry.NetworkID != nil {
			host.NetworkID = *entry.NetworkID
		} else if entry.Kind == "guest" {
			host.NetworkID = networkOf[entry.HostID]
		}
		hosts = append(hosts, host)
		names = append(names, entry.Name)
		fallbacks = append(fallbacks, entry.Type)
	}
	for i, label := range uniqueLabels(names, fallbacks) {
		hosts[i].Label = label
	}
	return hosts
}

func networkByID(plan *AddressPlan) map[string]AddressNetwork {
	out := make(map[string]AddressNetwork, len(plan.Networks))
	for _, network := range plan.Networks {
		out[network.ID] = network
	}
	return out
}
