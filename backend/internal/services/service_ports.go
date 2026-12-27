package services

import (
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// guestPorts are the ports a guest listens on: a game server's ports; for a
// container that publishes on its host, the host ports its compose file
// publishes; otherwise the ports of its service in the registry. A guest none
// of them knows listens on nothing.
func guestPorts(vm models.VirtualMachine, published map[string][]PublishedPort) []PortToken {
	details, _ := detailsMap(vm.Details)
	if instance := guestGame(details); instance != nil {
		ports, _ := gamePorts(instance)
		return ports
	}
	if vm.Type == "container" && !isMacvlanGuest(vm) {
		if ports, deployed := published[vm.ID.String()]; deployed {
			tokens := []PortToken{}
			for _, port := range ports {
				if port.Host > 0 {
					tokens = append(tokens, PortToken{Proto: port.Proto, From: port.Host, To: port.Host})
				}
			}
			return tokens
		}
	}
	service, known := guestService(vm)
	if !known {
		return nil
	}
	tokens := make([]PortToken, 0, len(service.Ports))
	for _, port := range service.Ports {
		if !port.Internal {
			tokens = append(tokens, PortToken{Proto: port.Proto, From: port.Container, To: port.Container})
		}
	}
	return tokens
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
