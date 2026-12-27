package services

import (
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/stacks"
)

var (
	composeBarePattern = regexp.MustCompile(`^[A-Za-z0-9_./-]+$`)
	composeVarPattern  = regexp.MustCompile(`^\$\{[A-Z0-9_]+\}$`)
	composeTemplate    = regexp.MustCompile(`\{\{([^}]*)\}\}`)
	nonAlphanumeric    = regexp.MustCompile(`[^A-Z0-9]`)
	yamlKeywords       = map[string]bool{"true": true, "false": true, "yes": true, "no": true, "on": true, "off": true, "null": true, "~": true}
)

// composeValue writes a value bare when YAML reads it back as the same
// string, and double-quoted otherwise.
func composeValue(value string) string {
	if (composeBarePattern.MatchString(value) || composeVarPattern.MatchString(value)) && !yamlKeywords[strings.ToLower(value)] && !yamlNumber(value) {
		return value
	}
	return gaming.YAMLQuote(value)
}

// yamlNumber reports a value YAML reads as a number ("101", "0x1F", "1_000", "1e3").
func yamlNumber(value string) bool {
	if _, err := strconv.ParseInt(value, 0, 64); err == nil {
		return true
	}
	_, err := strconv.ParseFloat(value, 64)
	return err == nil
}

func composeFlow(values []string) string {
	quoted := make([]string, len(values))
	for i, value := range values {
		quoted[i] = composeValue(value)
	}
	return "[" + strings.Join(quoted, ", ") + "]"
}

func protoSuffix(proto string) string {
	if proto == "udp" {
		return "/udp"
	}
	return ""
}

// secretPrefix is the prefix of a guest's secrets in .env: its key in capitals.
func secretPrefix(key string) string {
	return nonAlphanumeric.ReplaceAllString(strings.ToUpper(key), "_")
}

// composeContext resolves the templates of one guest's values.
type composeContext struct {
	build     *models.Build
	dep       HostDeployment
	guest     DeployedGuest
	labels    map[string]string
	domain    string
	published func() map[string][]PublishedPort
	secrets   *[]string
}

func (c composeContext) fqdn() string { return c.labels[c.guest.GuestID] + "." + c.domain }

// webPort is the port the guest's web page answers on, from the network.
func (c composeContext) webPort() (PublishedPort, int, string) {
	for _, port := range c.guest.Ports {
		if !port.Web {
			continue
		}
		if c.guest.Macvlan {
			return port, port.Container, ""
		}
		if port.Host == 0 {
			return port, 0, "its web port is not published on the host"
		}
		return port, port.Host, ""
	}
	return PublishedPort{}, 0, "the service has no web page"
}

// resolve fills the templates of a value; reason says why one cannot be.
func (c composeContext) resolve(value string) (string, string) {
	reason := ""
	out := composeTemplate.ReplaceAllStringFunc(value, func(match string) string {
		name := match[2 : len(match)-2]
		kind, arg, _ := strings.Cut(name, ":")
		switch {
		case name == "tz":
			return "${TZ}"
		case name == "puid":
			return "${PUID}"
		case name == "pgid":
			return "${PGID}"
		case kind == "secret":
			variable := secretPrefix(c.guest.Key) + "_" + arg
			if c.secrets != nil && !slices.Contains(*c.secrets, variable) {
				*c.secrets = append(*c.secrets, variable)
			}
			return "${" + variable + "}"
		case name == "fqdn":
			return c.fqdn()
		case name == "url" || name == "port:web":
			port, number, why := c.webPort()
			if number == 0 {
				reason = why
				return ""
			}
			if name == "port:web" {
				return strconv.Itoa(number)
			}
			scheme := "http"
			if port.TLS {
				scheme = "https"
			}
			return fmt.Sprintf("%s://%s:%d", scheme, c.fqdn(), number)
		case name == "host_ip":
			// A guest with its own LAN address answers there, not on the host's.
			address := c.dep.IP
			if c.guest.Macvlan && c.dep.Network != nil {
				address = c.guest.IP
			}
			if address == "" {
				reason = "the host has no address yet"
			}
			return address
		case kind == "companion":
			return c.guest.Key + "-" + arg
		case kind == "find":
			address, why := c.find(arg)
			if address == "" {
				reason = why
			}
			return address
		}
		reason = "unknown template " + match
		return ""
	})
	return out, reason
}

// find is the address of the first other guest in the build running service.
func (c composeContext) find(service string) (string, string) {
	for _, node := range nodesByName(c.build.Nodes) {
		for _, vm := range guestsByName(node.VirtualMachines) {
			if vm.ID.String() == c.guest.GuestID {
				continue
			}
			found, ok := guestService(vm)
			if !ok || !strings.EqualFold(found.Name, service) {
				continue
			}
			address, port := vm.IP, 0
			if vm.Type == "container" && !isMacvlanGuest(vm) {
				address = node.IP
				ports := c.published()[vm.ID.String()]
				for _, p := range ports {
					if p.Web && p.Host > 0 {
						port = p.Host
					}
				}
				for _, p := range ports {
					if port == 0 && p.Host > 0 {
						port = p.Host
					}
				}
			} else {
				if web, ok := found.WebPort(); ok {
					port = web.Container
				} else if len(found.Ports) > 0 {
					port = found.Ports[0].Container
				}
			}
			if address == "" || port == 0 {
				return "", vm.Name + " has no address yet"
			}
			return fmt.Sprintf("http://%s:%d", address, port), ""
		}
	}
	return "", "no " + service + " is planned"
}

// composeContainer is one service block of a compose file.
type composeContainer struct {
	Key, Image          string
	NetworkMode, Pid    string
	Command, Entrypoint []string
	DependsOn           []string
	Ports               []PublishedPort
	Volumes             []stacks.Volume
	Env                 []stacks.Env
	CapAdd, SecurityOpt []string
	Sysctls             [][2]string
	ShmSize             string
	Healthcheck         *stacks.Healthcheck
	Macvlan             bool
	IP, MAC             string
	PublishesPorts      bool
}

func (c composeContext) writeContainer(out *strings.Builder, svc composeContainer) {
	fmt.Fprintf(out, "  %s:\n    image: %s\n    container_name: %s\n    restart: unless-stopped\n", svc.Key, svc.Image, svc.Key)
	if svc.NetworkMode != "" {
		fmt.Fprintf(out, "    network_mode: %s\n", svc.NetworkMode)
	}
	if svc.Pid != "" {
		fmt.Fprintf(out, "    pid: %s\n", svc.Pid)
	}
	if command := c.resolveAll(svc.Command); len(command) > 0 {
		fmt.Fprintf(out, "    command: %s\n", composeFlow(command))
	}
	if len(svc.Entrypoint) > 0 {
		fmt.Fprintf(out, "    entrypoint: %s\n", composeFlow(svc.Entrypoint))
	}
	if len(svc.DependsOn) > 0 {
		fmt.Fprintf(out, "    depends_on: %s\n", composeFlow(svc.DependsOn))
	}
	if svc.PublishesPorts {
		var lines, dropped []string
		for _, port := range svc.Ports {
			switch {
			case port.Dropped:
				dropped = append(dropped, fmt.Sprintf("# - \"%d:%d%s\"  left out: %s already publishes it on this host",
					port.Container, port.Container, protoSuffix(port.Proto), oneLine(port.heldBy)))
			case port.Host > 0:
				lines = append(lines, fmt.Sprintf("- \"%d:%d%s\"", port.Host, port.Container, protoSuffix(port.Proto)))
			}
		}
		writeList(out, "ports", lines, dropped)
	}
	if len(svc.Volumes) > 0 {
		out.WriteString("    volumes:\n")
		for _, volume := range svc.Volumes {
			source := volume.Name
			if source == "" {
				source = volume.Bind
			}
			entry := source + ":" + volume.Target
			if volume.ReadOnly {
				entry += ":ro"
			}
			fmt.Fprintf(out, "      - %s\n", entry)
		}
	}
	var envLines, envOmitted []string
	for _, e := range svc.Env {
		value, reason := c.resolve(e.Value)
		if reason != "" {
			envOmitted = append(envOmitted, fmt.Sprintf("# %s left out: %s", e.Key, oneLine(reason)))
			continue
		}
		envLines = append(envLines, fmt.Sprintf("%s: %s", e.Key, composeValue(value)))
	}
	writeList(out, "environment", envLines, envOmitted)
	if len(svc.CapAdd) > 0 {
		out.WriteString("    cap_add:\n")
		for _, capability := range svc.CapAdd {
			fmt.Fprintf(out, "      - %s\n", composeValue(capability))
		}
	}
	if len(svc.SecurityOpt) > 0 {
		out.WriteString("    security_opt:\n")
		for _, option := range svc.SecurityOpt {
			fmt.Fprintf(out, "      - %s\n", composeValue(option))
		}
	}
	if len(svc.Sysctls) > 0 {
		out.WriteString("    sysctls:\n")
		for _, sysctl := range svc.Sysctls {
			fmt.Fprintf(out, "      %s: %s\n", sysctl[0], composeValue(sysctl[1]))
		}
	}
	if svc.ShmSize != "" {
		fmt.Fprintf(out, "    shm_size: %s\n", svc.ShmSize)
	}
	if hc := svc.Healthcheck; hc != nil {
		fmt.Fprintf(out, "    healthcheck:\n      test: %s\n      interval: %s\n      timeout: %s\n      retries: %d\n",
			composeFlow(hc.Test), hc.Interval, hc.Timeout, hc.Retries)
	}
	if svc.Macvlan {
		// The MAC belongs to the LAN interface; at service level it would go
		// to Docker's default bridge.
		if svc.MAC != "" {
			fmt.Fprintf(out, "    networks:\n      default: {}\n      lan: {ipv4_address: %s, mac_address: %s}\n", svc.IP, composeValue(svc.MAC))
		} else {
			fmt.Fprintf(out, "    networks:\n      default: {}\n      lan: {ipv4_address: %s}\n", svc.IP)
		}
	}
}

// writeList writes a block of a service; comments stand alone when the
// block has no entry, so it never ends up empty.
func writeList(out *strings.Builder, field string, lines, comments []string) {
	if len(lines) == 0 {
		for _, comment := range comments {
			fmt.Fprintf(out, "    %s\n", comment)
		}
		return
	}
	fmt.Fprintf(out, "    %s:\n", field)
	for _, line := range lines {
		fmt.Fprintf(out, "      %s\n", line)
	}
	for _, comment := range comments {
		fmt.Fprintf(out, "      %s\n", comment)
	}
}

func (c composeContext) resolveAll(values []string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if resolved, reason := c.resolve(value); reason == "" {
			out = append(out, resolved)
		}
	}
	return out
}

// renderHostCompose writes the docker-compose.yml and .env.example of one host.
func renderHostCompose(build *models.Build, dep HostDeployment, labels map[string]string, domain, timezone string) (compose, env string) {
	var out strings.Builder
	address := dep.IP
	if address == "" {
		address = "no address"
	}
	var published map[string][]PublishedPort
	publishedPorts := func() map[string][]PublishedPort {
		if published == nil {
			published = publishedPortsByGuest(PlanDeployments(build, nil))
		}
		return published
	}

	fmt.Fprintf(&out, "# %s (%s): containers of the HLBuilder project \"%s\", revision %d.\n", oneLine(dep.Host), address, oneLine(build.Name), build.Revision)
	fmt.Fprintf(&out, "# Copy this folder to /opt/hlbuilder/%s on the host, fill in .env, then run: docker compose up -d\n", dep.Folder)
	macvlan := false
	for _, guest := range dep.Guests {
		if guest.Macvlan && dep.Network == nil {
			fmt.Fprintf(&out, "# %s: own address skipped: the address plan could not be calculated\n", oneLine(guest.Name))
		}
		macvlan = macvlan || (guest.Macvlan && dep.Network != nil)
	}
	fmt.Fprintf(&out, "name: %s\n", composeValue(dep.Folder))
	if len(dep.Guests) == 0 {
		out.WriteString("# Nothing runs on this host: none of its containers is in the service library.\nservices: {}\n")
	} else {
		out.WriteString("services:\n")
	}

	volumes := map[string]bool{}
	type secretGroup struct {
		guest     string
		variables []string
	}
	var groups []secretGroup
	for _, guest := range dep.Guests {
		service := guest.Service
		group := secretGroup{guest: guest.Name}
		ctx := composeContext{build: build, dep: dep, guest: guest, labels: labels, domain: domain, published: publishedPorts, secrets: &group.variables}
		fmt.Fprintf(&out, "  # %s (%s)\n", oneLine(guest.Name), service.Name)
		for _, note := range service.Notes {
			fmt.Fprintf(&out, "  # %s\n", note)
		}
		var depends []string
		for _, companion := range service.Companions {
			if companion.Before {
				depends = append(depends, guest.Key+"-"+companion.Name)
			}
		}
		sort.Strings(depends)
		ownNetwork := guest.Macvlan && dep.Network != nil
		networkMode := service.NetworkMode
		if ownNetwork {
			// network_mode and networks exclude each other; the LAN address wins.
			networkMode = ""
		}
		serviceVolumes := guestVolumes(guest, service.Volumes)
		ctx.writeContainer(&out, composeContainer{
			Key: guest.Key, Image: service.Image, NetworkMode: networkMode, Pid: service.Pid,
			Command: service.Command, DependsOn: depends, Ports: guest.Ports, PublishesPorts: !guest.Macvlan && service.NetworkMode != "host",
			Volumes: serviceVolumes, Env: service.Env, CapAdd: service.CapAdd, SecurityOpt: service.SecurityOpt,
			Sysctls: service.Sysctls, ShmSize: service.ShmSize, Healthcheck: service.Healthcheck,
			Macvlan: ownNetwork, IP: guest.IP, MAC: guest.MAC,
		})
		for _, companion := range service.Companions {
			companionVolumes := guestVolumes(guest, companion.Volumes)
			ctx.writeContainer(&out, composeContainer{
				Key: guest.Key + "-" + companion.Name, Image: companion.Image, Command: companion.Command, Entrypoint: companion.Entrypoint,
				Volumes: companionVolumes, Env: companion.Env, ShmSize: companion.ShmSize, Healthcheck: companion.Healthcheck,
			})
			for _, volume := range companionVolumes {
				if volume.Name != "" {
					volumes[volume.Name] = true
				}
			}
		}
		for _, volume := range serviceVolumes {
			if volume.Name != "" {
				volumes[volume.Name] = true
			}
		}
		if len(group.variables) > 0 {
			groups = append(groups, group)
		}
	}
	if len(volumes) > 0 {
		names := make([]string, 0, len(volumes))
		for name := range volumes {
			names = append(names, name)
		}
		sort.Strings(names)
		out.WriteString("volumes:\n")
		for _, name := range names {
			fmt.Fprintf(&out, "  %s:\n", name)
		}
	}
	if macvlan {
		fmt.Fprintf(&out, "networks:\n  lan:\n    driver: macvlan\n    driver_opts:\n      parent: ${LAN_INTERFACE}\n"+
			"    ipam:\n      config:\n        - subnet: %s\n          gateway: %s\n", dep.Network.Subnet, dep.Network.Gateway)
	}

	var envOut strings.Builder
	fmt.Fprintf(&envOut, "# .env for %s (%s). Copy it to .env beside docker-compose.yml.\n", oneLine(dep.Host), address)
	envOut.WriteString("# Give every empty value a long random string, for example: openssl rand -hex 24\n")
	fmt.Fprintf(&envOut, "TZ=%s\nPUID=1000\nPGID=1000\n", timezone)
	if macvlan {
		envOut.WriteString("# The host's LAN interface, the parent of the containers with an address of their own\nLAN_INTERFACE=eth0\n")
	}
	seen := map[string]bool{}
	for _, group := range groups {
		fmt.Fprintf(&envOut, "# %s\n", oneLine(group.guest))
		for _, variable := range group.variables {
			if !seen[variable] {
				seen[variable] = true
				fmt.Fprintf(&envOut, "%s=\n", variable)
			}
		}
	}
	return out.String(), envOut.String()
}
