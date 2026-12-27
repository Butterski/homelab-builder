package services

import (
	"sort"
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
	set := newNameSet(len(names))
	for i, name := range names {
		fallback := ""
		if i < len(fallbacks) {
			fallback = fallbacks[i]
		}
		labels[i] = set.claim(DNSLabel(name, fallback))
	}
	return labels
}

// nameSet hands out names that are unique within it: base when it is free,
// else base-N with the smallest free N from 2. It remembers per base the
// lowest suffix that may still be free, so k uses of one base cost O(k), not
// O(k²); claimed names stay claimed, so every suffix below it is taken.
type nameSet struct {
	taken map[string]bool
	next  map[string]int
}

func newNameSet(size int) *nameSet {
	return &nameSet{taken: make(map[string]bool, size), next: map[string]int{}}
}

func (s *nameSet) claim(base string) string {
	name := base
	if s.taken[name] {
		n := max(s.next[base], 2)
		for name = base + "-" + strconv.Itoa(n); s.taken[name]; name = base + "-" + strconv.Itoa(n) {
			n++
		}
		s.next[base] = n + 1
	}
	s.taken[name] = true
	return name
}

// networkHost is one entry of the address plan with what the network files
// need to know about it.
type networkHost struct {
	ID, Kind, Name, Label, Type, IP, MAC, Mode, NetworkID string
	IPv6                                                  string // the static IPv6 address; empty without one
	Container                                             bool
	HostID                                                string
}

// buildLabels gives every node, guest and host interface of a build its DNS label: DNSLabel of its name,
// unique across the build with -2, -3 in this order: nodes by (created_at, id), each followed by its
// guests by (created_at, id).
func buildLabels(build *models.Build) map[string]string {
	nodes := append([]models.Node(nil), build.Nodes...)
	sort.SliceStable(nodes, func(i, j int) bool {
		if !nodes[i].CreatedAt.Equal(nodes[j].CreatedAt) {
			return nodes[i].CreatedAt.Before(nodes[j].CreatedAt)
		}
		return nodes[i].ID.String() < nodes[j].ID.String()
	})
	var ids, names, fallbacks []string
	for _, node := range nodes {
		ids, names, fallbacks = append(ids, node.ID.String()), append(names, node.Name), append(fallbacks, node.Type)
		vms := append([]models.VirtualMachine(nil), node.VirtualMachines...)
		sort.SliceStable(vms, func(i, j int) bool {
			if !vms[i].CreatedAt.Equal(vms[j].CreatedAt) {
				return vms[i].CreatedAt.Before(vms[j].CreatedAt)
			}
			return vms[i].ID.String() < vms[j].ID.String()
		})
		for _, vm := range vms {
			ids, names, fallbacks = append(ids, vm.ID.String()), append(names, vm.Name), append(fallbacks, vm.Type)
		}
	}
	labels := make(map[string]string, len(ids))
	for i, label := range uniqueLabels(names, fallbacks) {
		labels[ids[i]] = label
	}
	for _, node := range nodes {
		if !multiNICNodeTypes[node.Type] {
			continue
		}
		nid := node.ID.String()
		details := readNodeDetails(node)
		for _, handle := range secondaryHandles(node.Type, details) {
			labels[nid+":"+handle] = interfaceLabel(labels[nid], handle)
		}
	}
	return labels
}

// collectHosts lists the entries of an address plan in their order, with
// MAC addresses from the build and the DNS label of buildLabels. A guest the
// address manager placed in no network takes its host's. Container marks a
// container that answers on its host's address (every one but macvlan).
func collectHosts(plan *AddressPlan, build *models.Build, labels map[string]string) []networkHost {
	macByID := map[string]string{}
	containers := map[string]bool{}
	for _, node := range build.Nodes {
		macByID[node.ID.String()] = node.MacAddress
		if multiNICNodeTypes[node.Type] {
			details := readNodeDetails(node)
			for _, handle := range secondaryHandles(node.Type, details) {
				macByID[node.ID.String()+":"+handle] = hostIfaceOf(details, handle).MAC
			}
		}
		for _, vm := range node.VirtualMachines {
			macByID[vm.ID.String()] = vm.MacAddress
			containers[vm.ID.String()] = vm.Type == "container" && !isMacvlanGuest(vm)
		}
	}
	networkOf := map[string]string{}
	for _, entry := range plan.Entries {
		if entry.Kind == "node" && entry.NetworkID != nil {
			networkOf[entry.ID] = *entry.NetworkID
		}
	}
	hosts := make([]networkHost, 0, len(plan.Entries))
	for _, entry := range plan.Entries {
		host := networkHost{
			ID: entry.ID, Kind: entry.Kind, Name: entry.Name, Type: entry.Type, IP: entry.IP, IPv6: entry.IPv6,
			MAC: strings.TrimSpace(macByID[entry.ID]), Mode: entry.Mode, HostID: entry.HostID,
			Container: containers[entry.ID], Label: labels[entry.ID],
		}
		if host.Label == "" {
			host.Label = DNSLabel(entry.Name, entry.Type)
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
