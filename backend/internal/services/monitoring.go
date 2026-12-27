package services

import (
	"fmt"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/gaming"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/stacks"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
)

// Paths of the monitoring files, and the copies services keep in their stack folder.
const (
	prometheusPath = "monitoring/prometheus.yml"
	gatusPath      = "monitoring/gatus.yaml"
	homepagePath   = "dashboard/services.yaml"
)

var stackExtraSources = map[string]string{
	"prometheus.yml":         prometheusPath,
	"homepage/services.yaml": homepagePath,
	"gatus/config.yaml":      gatusPath,
}

var nodeExporterTypes = map[string]bool{"server": true, "server_v2": true, "nas": true, "pc": true, "minipc": true, "sbc": true, "vps": true}

var homepageCategoryOrder = []string{"media", "networking", "monitoring", "storage", "management", "home_automation"}

var homepageCategoryLabels = map[string]string{
	"media": "Media", "networking": "Network", "monitoring": "Monitoring",
	"storage": "Storage", "management": "Management", "home_automation": "Home automation",
}

// monitoredGuest is a guest with a registry service and the address monitors reach it on.
type monitoredGuest struct {
	vm          models.VirtualMachine
	node        models.Node
	service     *stacks.Service
	address     string
	isHostPorts bool
}

// publishedPortFor returns the port a monitor reaches for container port p of a guest: the published host port of a
// non-macvlan container (0 when internal or dropped), else p.
func publishedPortFor(guestID string, p int, published map[string][]PublishedPort, isHostPorts bool) int {
	if !isHostPorts {
		return p
	}
	for _, port := range published[guestID] {
		if port.Container == p && port.Proto == "tcp" {
			return port.Host
		}
	}
	return 0
}

func monitoredGuests(build *models.Build, published map[string][]PublishedPort) []monitoredGuest {
	var guests []monitoredGuest
	for _, node := range nodesByName(build.Nodes) {
		for _, vm := range guestsByName(node.VirtualMachines) {
			service, known := guestService(vm)
			if !known || isGameGuest(vm) {
				continue
			}
			_, deployed := published[vm.ID.String()]
			guest := monitoredGuest{vm: vm, node: node, service: service, address: vm.IP}
			if vm.Type == "container" && deployed && !isMacvlanGuest(vm) {
				guest.isHostPorts, guest.address = true, node.IP
			}
			if guest.address != "" {
				guests = append(guests, guest)
			}
		}
	}
	return guests
}

func (g monitoredGuest) port(container int, published map[string][]PublishedPort) int {
	return publishedPortFor(g.vm.ID.String(), container, published, g.isHostPorts)
}

func monitoringFiles(build *models.Build, deployments []HostDeployment, endpoints []ServiceEndpoint, labels map[string]string, domain string) []GeneratedFile {
	published := publishedPortsByGuest(deployments)
	guests := monitoredGuests(build, published)
	return []GeneratedFile{
		{Path: prometheusPath, Title: "Prometheus", Content: prometheusConfig(build, guests, published, labels)},
		{Path: gatusPath, Title: "Gatus", Content: gatusConfig(build, guests, published, labels, domain)},
		{Path: homepagePath, Title: "Homepage", Content: homepageServices(build, endpoints)},
	}
}

// stackExtraFiles copies the monitoring files a host's services read into its stack folder.
func stackExtraFiles(dep HostDeployment, monitoring []GeneratedFile) []GeneratedFile {
	extra := []GeneratedFile{}
	seen := map[string]bool{}
	for _, guest := range dep.Guests {
		for _, path := range guest.Service.ExtraFiles {
			source, known := stackExtraSources[path]
			if !known {
				continue
			}
			// A later instance of the service mounts its binds under "./<key>/"
			// (guestVolumes), so its copy goes there too.
			target := path
			if guest.SharesService {
				target = guest.Key + "/" + path
			}
			if seen[target] {
				continue
			}
			for _, file := range monitoring {
				if file.Path == source {
					seen[target] = true
					extra = append(extra, GeneratedFile{Path: target, Title: file.Title, Content: file.Content})
				}
			}
		}
	}
	return extra
}

func prometheusConfig(build *models.Build, guests []monitoredGuest, published map[string][]PublishedPort, labels map[string]string) string {
	var out strings.Builder
	fmt.Fprintf(&out, "# Prometheus targets of the HLBuilder project %s, revision %d.\n", gaming.YAMLQuote(oneLine(build.Name)), build.Revision)
	out.WriteString("# Install node_exporter (port 9100) on every machine of the job \"node\".\n")
	out.WriteString("global:\n  scrape_interval: 30s\n")

	var jobs strings.Builder
	var nodeTargets strings.Builder
	for _, node := range nodesByName(build.Nodes) {
		if nodeExporterTypes[node.Type] && isIPv4(node.IP) {
			writeNodeTarget(&nodeTargets, node.IP, labels[node.ID.String()], node.Type)
		}
	}
	for _, node := range nodesByName(build.Nodes) {
		for _, vm := range guestsByName(node.VirtualMachines) {
			if (vm.Type == "vm" || vm.Type == "lxc") && vm.IP != "" {
				writeNodeTarget(&nodeTargets, vm.IP, labels[vm.ID.String()], vm.Type)
			}
		}
	}
	if nodeTargets.Len() > 0 {
		jobs.WriteString("  - job_name: node\n    static_configs:\n")
		jobs.WriteString(nodeTargets.String())
	}
	for _, guest := range guests {
		service := guest.service
		if service.MetricsPath == "" {
			continue
		}
		container := service.MetricsPort
		if container == 0 {
			web, ok := service.WebPort()
			if !ok {
				continue
			}
			container = web.Container
		}
		port := guest.port(container, published)
		if port == 0 {
			continue
		}
		label := labels[guest.vm.ID.String()]
		path, query, _ := strings.Cut(service.MetricsPath, "?")
		fmt.Fprintf(&jobs, "  - job_name: %s\n    metrics_path: %s\n", composeValue(label), composeValue(path))
		if query != "" {
			values, _ := url.ParseQuery(query)
			keys := make([]string, 0, len(values))
			for key := range values {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			jobs.WriteString("    params:\n")
			for _, key := range keys {
				fmt.Fprintf(&jobs, "      %s: %s\n", composeValue(key), composeFlow(values[key]))
			}
		}
		fmt.Fprintf(&jobs, "    static_configs:\n      - targets: [%s]\n        labels:\n          host: %s\n          service: %s\n",
			gaming.YAMLQuote(hostPort(guest.address, port)), composeValue(labels[guest.node.ID.String()]), composeValue(label))
	}
	if jobs.Len() == 0 {
		out.WriteString("scrape_configs: []\n")
	} else {
		out.WriteString("scrape_configs:\n")
		out.WriteString(jobs.String())
	}
	return out.String()
}

func writeNodeTarget(out *strings.Builder, ip, label, role string) {
	fmt.Fprintf(out, "      - targets: [%s]\n        labels:\n          host: %s\n          role: %s\n",
		gaming.YAMLQuote(net.JoinHostPort(ip, "9100")), composeValue(label), composeValue(role))
}

type gatusEndpoint struct {
	name, url, condition string
	host                 string // what tells two endpoints of one name apart
	extra                []string
}

// uniqueGatusNames makes the names of one group unique, ignoring case: a name
// used twice gets " (<host>)", and one still taken then gets -2, -3.
func uniqueGatusNames(endpoints []gatusEndpoint) {
	count := map[string]int{}
	for _, endpoint := range endpoints {
		count[strings.ToLower(endpoint.name)]++
	}
	taken := map[string]bool{}
	for i := range endpoints {
		name := endpoints[i].name
		if count[strings.ToLower(name)] > 1 && endpoints[i].host != "" {
			name += " (" + endpoints[i].host + ")"
		}
		unique := name
		for n := 2; taken[strings.ToLower(unique)]; n++ {
			unique = name + "-" + strconv.Itoa(n)
		}
		taken[strings.ToLower(unique)] = true
		endpoints[i].name = unique
	}
}

func gatusConfig(build *models.Build, guests []monitoredGuest, published map[string][]PublishedPort, labels map[string]string, domain string) string {
	var devices, services, dns []gatusEndpoint
	for _, node := range build.Nodes {
		if !isIPv4(node.IP) || wiring.IsPowerSource(node.Type) || node.Type == "internet" {
			continue
		}
		devices = append(devices, gatusEndpoint{name: node.Name, host: node.IP, url: "icmp://" + node.IP, condition: "[CONNECTED] == true"})
	}
	queryName := firstNodeLabel(build, labels)
	for _, guest := range guests {
		if check := guest.service.Check; check != nil {
			if port := guest.port(check.Port, published); port != 0 {
				endpoint := gatusEndpoint{name: guest.vm.Name, host: guest.node.Name}
				hostPort := hostPort(guest.address, port)
				if check.Kind == "tcp" {
					endpoint.url, endpoint.condition = "tcp://"+hostPort, "[CONNECTED] == true"
				} else {
					path := check.Path
					if path == "" {
						path = "/"
					}
					scheme := "http"
					if web, ok := guest.service.WebPort(); ok && web.TLS && web.Container == check.Port {
						scheme = "https"
						endpoint.extra = []string{"    client:", "      insecure: true"}
					}
					endpoint.url, endpoint.condition = scheme+"://"+hostPort+path, "[STATUS] == 200"
				}
				services = append(services, endpoint)
			}
		}
		if guest.service.DNSServer && queryName != "" {
			dns = append(dns, gatusEndpoint{name: guest.vm.Name, host: guest.node.Name, url: guest.address, condition: "[DNS_RCODE] == NOERROR", extra: []string{
				"    dns:",
				"      query-name: " + composeValue(queryName+"."+domain),
				"      query-type: A",
			}})
		}
	}

	var out strings.Builder
	fmt.Fprintf(&out, "# Gatus checks of the HLBuilder project %s, revision %d.\n", gaming.YAMLQuote(oneLine(build.Name)), build.Revision)
	if len(devices)+len(services)+len(dns) == 0 {
		out.WriteString("endpoints: []\n")
		return out.String()
	}
	out.WriteString("endpoints:\n")
	for _, group := range []struct {
		name      string
		endpoints []gatusEndpoint
	}{{"devices", devices}, {"services", services}, {"dns", dns}} {
		sort.SliceStable(group.endpoints, func(i, j int) bool { return group.endpoints[i].name < group.endpoints[j].name })
		uniqueGatusNames(group.endpoints)
		for _, endpoint := range group.endpoints {
			fmt.Fprintf(&out, "  - name: %s\n    group: %s\n    url: %s\n    interval: 60s\n    conditions:\n      - %s\n",
				composeValue(endpoint.name), group.name, composeValue(endpoint.url), gaming.YAMLQuote(endpoint.condition))
			for _, line := range endpoint.extra {
				out.WriteString(line + "\n")
			}
		}
	}
	return out.String()
}

// firstNodeLabel is the label of the build's first node with an IPv4, in label order.
func firstNodeLabel(build *models.Build, labels map[string]string) string {
	nodes := append([]models.Node(nil), build.Nodes...)
	sort.SliceStable(nodes, func(i, j int) bool {
		if !nodes[i].CreatedAt.Equal(nodes[j].CreatedAt) {
			return nodes[i].CreatedAt.Before(nodes[j].CreatedAt)
		}
		return nodes[i].ID.String() < nodes[j].ID.String()
	})
	for _, node := range nodes {
		if isIPv4(node.IP) {
			return labels[node.ID.String()]
		}
	}
	return ""
}

func homepageServices(build *models.Build, endpoints []ServiceEndpoint) string {
	hostNames := map[string]string{}
	for _, node := range build.Nodes {
		hostNames[node.ID.String()] = node.Name
	}
	nameCount := map[string]int{}
	for _, endpoint := range endpoints {
		nameCount[endpoint.Name]++
	}
	groups := map[string][]string{}
	for _, endpoint := range endpoints {
		scheme := "http"
		if endpoint.TLS {
			scheme = "https"
		}
		host := hostNames[endpoint.HostID]
		name := endpoint.Name
		if nameCount[name] > 1 {
			name += " on " + host
		}
		entry := fmt.Sprintf("    - %s:\n        icon: %s\n        href: %s\n        description: %s\n        siteMonitor: %s\n",
			composeValue(name), composeValue(endpoint.Service.HomepageIcon),
			gaming.YAMLQuote(scheme+"://"+hostPort(endpoint.FQDN, endpoint.Port)+"/"),
			gaming.YAMLQuote("on "+host),
			gaming.YAMLQuote(scheme+"://"+hostPort(endpoint.Address, endpoint.Port)+"/"))
		groups[endpoint.Service.Category] = append(groups[endpoint.Service.Category], entry)
	}
	// Routers and firewalls join the group of the networking services: one Network group.
	for _, node := range nodesByName(build.Nodes) {
		if (node.Type == "router" || node.Type == "firewall") && isIPv4(node.IP) {
			groups["networking"] = append(groups["networking"], fmt.Sprintf("    - %s:\n        icon: mdi-router-network\n        href: %s\n        ping: %s\n",
				composeValue(node.Name), gaming.YAMLQuote("http://"+node.IP+"/"), node.IP))
		}
	}

	order := append([]string(nil), homepageCategoryOrder...)
	var others []string
	for category := range groups {
		if homepageCategoryLabels[category] == "" {
			others = append(others, category)
		}
	}
	sort.Strings(others)
	order = append(order, others...)

	var out strings.Builder
	fmt.Fprintf(&out, "# Homepage services of the HLBuilder project %s, revision %d.\n", gaming.YAMLQuote(oneLine(build.Name)), build.Revision)
	written := false
	for _, category := range order {
		entries := groups[category]
		if len(entries) == 0 {
			continue
		}
		written = true
		fmt.Fprintf(&out, "- %s:\n", composeValue(homepageGroupLabel(category)))
		for _, entry := range entries {
			out.WriteString(entry)
		}
	}
	if !written {
		out.WriteString("[]\n")
	}
	return out.String()
}

func homepageGroupLabel(category string) string {
	if label := homepageCategoryLabels[category]; label != "" {
		return label
	}
	words := strings.Fields(strings.ReplaceAll(category, "_", " "))
	for i, word := range words {
		words[i] = strings.ToUpper(word[:1]) + word[1:]
	}
	return strings.Join(words, " ")
}

func hostPort(host string, port int) string { return net.JoinHostPort(host, strconv.Itoa(port)) }
