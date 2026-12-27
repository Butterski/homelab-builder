package services

import (
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/stacks"
)

// ServiceEndpoint is where the web page of a planned service answers.
type ServiceEndpoint struct {
	GuestID, HostID, Name, Label, FQDN string
	Address                            string // IP the endpoint answers on
	Port                               int    // port on that address
	TLS                                bool
	Service                            *stacks.Service
}

// serviceEndpoints lists the web endpoint of every guest with a registry service and a web port, by host then guest order:
// a non-macvlan container answers on its host's IP and published web host port (skipped when dropped or the host has no IP);
// any other guest on its own IP (skipped when empty) and the container web port.
func serviceEndpoints(build *models.Build, deployments []HostDeployment, labels map[string]string, domain string) []ServiceEndpoint {
	published := publishedPortsByGuest(deployments)
	endpoints := []ServiceEndpoint{}
	for _, node := range nodesByName(build.Nodes) {
		for _, vm := range guestsByName(node.VirtualMachines) {
			service, known := guestService(vm)
			if !known || isGameGuest(vm) {
				continue
			}
			web, hasWeb := service.WebPort()
			if !hasWeb {
				continue
			}
			endpoint := ServiceEndpoint{
				GuestID: vm.ID.String(), HostID: node.ID.String(), Name: vm.Name, Label: labels[vm.ID.String()],
				TLS: web.TLS, Service: service, Address: vm.IP, Port: web.Container,
			}
			endpoint.FQDN = endpoint.Label + "." + domain
			if ports, deployed := published[endpoint.GuestID]; deployed && !isMacvlanGuest(vm) {
				endpoint.Address, endpoint.Port = node.IP, 0
				for _, port := range ports {
					if port.Web {
						endpoint.Port = port.Host
					}
				}
			}
			if endpoint.Address == "" || endpoint.Port == 0 {
				continue
			}
			endpoints = append(endpoints, endpoint)
		}
	}
	return endpoints
}
