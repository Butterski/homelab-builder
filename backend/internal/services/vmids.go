package services

import (
	"sort"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// firstPlannedVMID is where Proxmox ids of guests without one start.
const firstPlannedVMID = 200

// plannedVMIDs gives every vm/lxc guest on a Proxmox host (the proxmox_hosts rule of 1.6) its Proxmox id:
// details.proxmox_vmid when set, else the next free id from 200, in order of host label then guest label.
func plannedVMIDs(build *models.Build, labels map[string]string) map[string]int {
	type guest struct {
		id, hostLabel, label string
	}
	ids := map[string]int{}
	used := map[int]bool{}
	var pending []guest
	for _, node := range build.Nodes {
		if !isProxmoxHost(node) {
			continue
		}
		for _, vm := range node.VirtualMachines {
			if vm.Type != "vm" && vm.Type != "lxc" {
				continue
			}
			details, _ := detailsMap(vm.Details)
			if vmid := int(detailFloat(details, guestVMIDKey)); vmid > 0 {
				ids[vm.ID.String()] = vmid
				used[vmid] = true
				continue
			}
			pending = append(pending, guest{id: vm.ID.String(), hostLabel: labels[node.ID.String()], label: labels[vm.ID.String()]})
		}
	}
	sort.SliceStable(pending, func(i, j int) bool {
		if pending[i].hostLabel != pending[j].hostLabel {
			return pending[i].hostLabel < pending[j].hostLabel
		}
		if pending[i].label != pending[j].label {
			return pending[i].label < pending[j].label
		}
		return pending[i].id < pending[j].id
	})
	next := firstPlannedVMID
	for _, g := range pending {
		for used[next] {
			next++
		}
		ids[g.id] = next
		used[next] = true
	}
	return ids
}
