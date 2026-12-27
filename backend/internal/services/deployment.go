package services

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/stacks"
)

// PublishedPort is one registry port of a deployed container and where the
// host publishes it.
type PublishedPort struct {
	Purpose   string `json:"purpose"`
	Proto     string `json:"proto"`
	Container int    `json:"container"`
	Host      int    `json:"host"` // 0 when not published (macvlan, internal, dropped)
	Web       bool   `json:"web"`
	TLS       bool   `json:"tls"`
	Remapped  bool   `json:"remapped"` // host port differs from the registry default
	Dropped   bool   `json:"dropped"`  // a Fixed port another service already holds

	heldBy string // the guest that holds a dropped port
}

// DeployedGuest is one container of a host's compose file.
type DeployedGuest struct {
	GuestID, Name, Key string // Key: compose service key, unique in the host's file
	Service            *stacks.Service
	Ports              []PublishedPort
	Macvlan            bool
	IP                 string // planned address; used only when Macvlan
	MAC                string
	// SharesService: an earlier guest of the host runs the same service, so
	// this one's volumes and stack-folder binds carry its key (guestVolumes).
	SharesService bool
}

// guestVolumes gives the volumes of a guest as its compose file mounts them:
// a guest that shares its service with an earlier one on the host gets its
// named volumes as "<key>_<name>" and its stack-folder binds under "./<key>/",
// so two instances never share data. The backup paths use the same names.
func guestVolumes(guest DeployedGuest, volumes []stacks.Volume) []stacks.Volume {
	if !guest.SharesService {
		return volumes
	}
	out := make([]stacks.Volume, len(volumes))
	for i, volume := range volumes {
		switch {
		case volume.Name != "":
			volume.Name = guest.Key + "_" + volume.Name
		case strings.HasPrefix(volume.Bind, "./"):
			volume.Bind = "./" + guest.Key + "/" + strings.TrimPrefix(volume.Bind, "./")
		}
		out[i] = volume
	}
	return out
}

// HostDeployment is the compose file of one host.
type HostDeployment struct {
	HostID, Host, Label, Folder, IP string
	Guests                          []DeployedGuest
	Skipped                         []string // one sentence per container guest left out
	Warnings                        []string
	Network                         *AddressNetwork // the host's network in the address plan; nil when unknown
}

// guestService finds the registry entry of a guest: by its name, then by details.catalog_service_name.
func guestService(vm models.VirtualMachine) (*stacks.Service, bool) {
	if service, ok := stacks.Lookup(vm.Name); ok {
		return service, true
	}
	details, _ := detailsMap(vm.Details)
	name, _ := details["catalog_service_name"].(string)
	return stacks.Lookup(name)
}

// isMacvlanGuest reports whether a container takes an address of its own on
// the LAN instead of publishing ports on its host.
func isMacvlanGuest(vm models.VirtualMachine) bool {
	if vm.Type != "container" || strings.TrimSpace(vm.IP) == "" {
		return false
	}
	details, _ := detailsMap(vm.Details)
	if network, _ := details["container_network"].(string); network != "macvlan" {
		return false
	}
	return holdsAddress(addressModeOf(details))
}

// holdsAddress reports whether an address mode gives the device a planned address.
func holdsAddress(mode string) bool {
	return mode == addressModeAuto || mode == addressModeStatic
}

// deploysContainers reports whether a host gets a compose file: it runs at
// least one container that is not a game server, and it is not a router.
func deploysContainers(node models.Node) bool {
	if hostsPackages(node) {
		return false
	}
	for _, vm := range node.VirtualMachines {
		if vm.Type == "container" && !isGameGuest(vm) {
			return true
		}
	}
	return false
}

func sortedByName[T any](items []T, name func(T) string, id func(T) string) []T {
	out := append([]T(nil), items...)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if name(a) != name(b) {
			return name(a) < name(b)
		}
		return id(a) < id(b)
	})
	return out
}

func nodesByName(nodes []models.Node) []models.Node {
	return sortedByName(nodes, func(n models.Node) string { return n.Name }, func(n models.Node) string { return n.ID.String() })
}

func guestsByName(vms []models.VirtualMachine) []models.VirtualMachine {
	return sortedByName(vms, func(v models.VirtualMachine) string { return v.Name }, func(v models.VirtualMachine) string { return v.ID.String() })
}

// PlanDeployments lays out the compose file of every host that runs
// containers: which guests go in, under which key, and on which host ports.
func PlanDeployments(build *models.Build, plan *AddressPlan) []HostDeployment {
	labels := buildLabels(build)
	networks := map[string]AddressNetwork{}
	hostNetwork := map[string]string{}
	if plan != nil {
		networks = networkByID(plan)
		for _, entry := range plan.Entries {
			if entry.Kind == "node" && entry.NetworkID != nil {
				hostNetwork[entry.ID] = *entry.NetworkID
			}
		}
	}
	deployments := []HostDeployment{}
	folders := map[string]bool{}
	for _, node := range nodesByName(build.Nodes) {
		if !deploysContainers(node) {
			continue
		}
		hostID := node.ID.String()
		base := sanitizeExportName(node.Name)
		folder := base
		for n := 2; folders[folder]; n++ {
			folder = base + "-" + strconv.Itoa(n)
		}
		folders[folder] = true
		dep := HostDeployment{
			HostID: hostID, Host: node.Name, Label: labels[hostID], Folder: folder, IP: node.IP,
			Guests: []DeployedGuest{}, Skipped: []string{}, Warnings: []string{},
		}
		if network, ok := networks[hostNetwork[hostID]]; ok {
			dep.Network = &network
		}
		keys := map[string]bool{}
		servicesSeen := map[string]bool{}
		for _, vm := range guestsByName(node.VirtualMachines) {
			if vm.Type != "container" || isGameGuest(vm) {
				continue
			}
			service, known := guestService(vm)
			if !known {
				dep.Skipped = append(dep.Skipped, fmt.Sprintf("%s: not in the service library, so its image and ports are unknown", vm.Name))
				continue
			}
			keyBase := DNSLabel(vm.Name, "app")
			key := keyBase
			for n := 2; keys[key]; n++ {
				key = keyBase + "-" + strconv.Itoa(n)
			}
			keys[key] = true
			guest := DeployedGuest{
				GuestID: vm.ID.String(), Name: vm.Name, Key: key, Service: service,
				Macvlan: isMacvlanGuest(vm), MAC: strings.TrimSpace(vm.MacAddress),
				SharesService: servicesSeen[service.Name],
			}
			servicesSeen[service.Name] = true
			if guest.Macvlan {
				guest.IP = vm.IP
			}
			guest.Ports = make([]PublishedPort, len(service.Ports))
			for i, port := range service.Ports {
				guest.Ports[i] = PublishedPort{Purpose: port.Purpose, Proto: port.Proto, Container: port.Container, Web: port.Web, TLS: port.TLS}
			}
			dep.Guests = append(dep.Guests, guest)
		}
		assignHostPorts(node, &dep)
		deployments = append(deployments, dep)
	}
	return deployments
}

// assignHostPorts gives the ports of a host's containers their host ports:
// game servers first, then fixed and host-network ports, then the rest,
// moved up to the first free port when their default is taken.
func assignHostPorts(node models.Node, dep *HostDeployment) {
	used := map[string]string{} // proto/port → guest name
	slot := func(proto string, port int) string { return proto + "/" + strconv.Itoa(port) }
	for _, vm := range node.VirtualMachines {
		if vm.Type != "container" && vm.Type != "lxc" {
			continue
		}
		details, _ := detailsMap(vm.Details)
		instance := guestGame(details)
		if instance == nil {
			continue
		}
		if profile, ok := gaming.ProfileBySlug(instance.Profile); ok {
			for _, port := range gaming.ResolvePorts(profile, instance.PortOffset) {
				used[slot(strings.ToLower(port.Proto), port.Port)] = vm.Name
			}
		}
	}
	for g := range dep.Guests {
		guest := &dep.Guests[g]
		if guest.Macvlan {
			continue
		}
		hostNetwork := guest.Service.NetworkMode == "host"
		for i, port := range guest.Service.Ports {
			if port.Internal || (!port.Fixed && !hostNetwork) {
				continue
			}
			key := slot(port.Proto, port.Host)
			if holder, taken := used[key]; taken {
				guest.Ports[i].Dropped, guest.Ports[i].heldBy = true, holder
				dep.Warnings = append(dep.Warnings, fmt.Sprintf("%s cannot publish %s: %s already uses it on this host", guest.Name, key, holder))
				continue
			}
			used[key] = guest.Name
			guest.Ports[i].Host = port.Host
		}
	}
	for g := range dep.Guests {
		guest := &dep.Guests[g]
		if guest.Macvlan || guest.Service.NetworkMode == "host" {
			continue
		}
		for i, port := range guest.Service.Ports {
			if port.Internal || port.Fixed {
				continue
			}
			host := port.Host
			for host < 65535 && used[slot(port.Proto, host)] != "" {
				host++
			}
			used[slot(port.Proto, host)] = guest.Name
			guest.Ports[i].Host = host
			guest.Ports[i].Remapped = host != port.Host
		}
	}
}

// publishedPortsByGuest maps every deployed container to its ports.
func publishedPortsByGuest(deployments []HostDeployment) map[string][]PublishedPort {
	out := map[string][]PublishedPort{}
	for _, dep := range deployments {
		for _, guest := range dep.Guests {
			out[guest.GuestID] = guest.Ports
		}
	}
	return out
}
