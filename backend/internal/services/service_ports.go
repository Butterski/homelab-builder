package services

import (
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// guestPorts are the ports a guest listens on, as far as the game registry and
// the service library know. A guest they do not know listens on nothing.
func guestPorts(vm models.VirtualMachine) []PortToken {
	details, _ := detailsMap(vm.Details)
	if instance := guestGame(details); instance != nil {
		ports, _ := gamePorts(instance)
		return ports
	}
	cfg, known := getServiceConfig(vm.Name)
	if !known {
		name, _ := details["catalog_service_name"].(string)
		if cfg, known = getServiceConfig(name); !known {
			return nil
		}
	}
	ports := make([]PortToken, 0, len(cfg.Ports))
	for _, mapping := range cfg.Ports {
		if token, ok := hostPort(mapping); ok {
			ports = append(ports, token)
		}
	}
	return ports
}

// gameForwardPorts are the ports of a game guest that players outside the LAN
// need; nil for any other guest.
func gameForwardPorts(vm models.VirtualMachine) []PortToken {
	details, _ := detailsMap(vm.Details)
	instance := guestGame(details)
	if instance == nil {
		return nil
	}
	_, forward := gamePorts(instance)
	return forward
}

// gamePorts resolves the ports of a game instance: all of them, and those
// marked for forwarding.
func gamePorts(instance *gaming.Instance) (all, forward []PortToken) {
	profile, ok := gaming.ProfileBySlug(instance.Profile)
	if !ok {
		return nil, nil
	}
	for _, port := range gaming.ResolvePorts(profile, instance.PortOffset) {
		token := PortToken{Proto: strings.ToLower(port.Proto), From: port.Port, To: port.Port}
		all = append(all, token)
		if port.Forward {
			forward = append(forward, token)
		}
	}
	return all, forward
}

// hostPort reads the host side of a compose mapping "host:container[/proto]".
func hostPort(mapping string) (PortToken, bool) {
	ports, proto, found := strings.Cut(mapping, "/")
	if !found {
		proto = "tcp"
	}
	host, _, _ := strings.Cut(ports, ":")
	port, err := strconv.Atoi(strings.TrimSpace(host))
	if err != nil || port < 1 || port > 65535 {
		return PortToken{}, false
	}
	return PortToken{Proto: strings.ToLower(proto), From: port, To: port}, true
}
