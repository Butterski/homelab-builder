package services

import (
	"fmt"
	"log"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type ConfigService struct {
	db *gorm.DB
}

func NewConfigService(db *gorm.DB) *ConfigService {
	return &ConfigService{db: db}
}

// hostsPackages reports whether a host runs its guests as packages on its own
// system rather than in containers: a router's WireGuard or ad blocker is not
// part of any compose file.
func hostsPackages(node models.Node) bool {
	return node.Type == "router"
}

// DeploymentFile is the compose stack of one host.
type DeploymentFile struct {
	HostID   string   `json:"host_id"`
	Host     string   `json:"host"`
	Folder   string   `json:"folder"`
	Compose  string   `json:"compose"`
	Env      string   `json:"env"`
	Services int      `json:"services"`
	Warnings []string `json:"warnings"`
	Skipped  []string `json:"skipped"`
	// Extra holds the files the host's services read, relative to the stack folder.
	Extra []GeneratedFile `json:"extra"`
}

// GeneratedFile is one generated file at its path in the export.
type GeneratedFile struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Content string `json:"content"`
}

// ConfigBundle wraps all generated files into a single JSON response.
type ConfigBundle struct {
	Deployment       []DeploymentFile    `json:"deployment"`
	AnsibleInventory string              `json:"ansible_inventory"`
	AnsiblePlaybook  string              `json:"ansible_playbook"`
	Nginx            string              `json:"nginx"`
	Traefik          string              `json:"traefik"`
	GameCompose      []GameComposeFile   `json:"game_compose"`
	Network          []NetworkConfigFile `json:"network"`
	Monitoring       []GeneratedFile     `json:"monitoring"`
	Backups          []GeneratedFile     `json:"backups"`
	Provisioning     []GeneratedFile     `json:"provisioning"`

	traffic *TrafficReport // the traffic report the network files were made from; nil without a plan
}

// GenerateAll generates all configurations for a build the user owns.
func (s *ConfigService) GenerateAll(buildID uuid.UUID, userID uuid.UUID) (*ConfigBundle, error) {
	var build models.Build
	if err := preloadGraph(s.db, false).First(&build, "id = ?", buildID).Error; err != nil {
		return nil, err
	}
	if build.UserID != userID {
		return nil, fmt.Errorf("unauthorized to access this build config")
	}
	return configBundle(&build, s.addressPlan(build.ID)), nil
}

// addressPlan is the build's address plan, or nil when hlbIPAM cannot give one.
func (s *ConfigService) addressPlan(buildID uuid.UUID) *AddressPlan {
	plan, err := NewIPService(s.db).AddressPlan(buildID)
	if err != nil {
		log.Printf("address plan unavailable: %v", err)
		return nil
	}
	return plan
}

func configBundle(build *models.Build, plan *AddressPlan) *ConfigBundle {
	decodeDetails(build.Nodes)
	labels := buildLabels(build)
	domain, _ := ReadNetworkSettings(build.Settings)
	timezone := ReadDeploySettings(build.Settings)
	deployments := PlanDeployments(build, plan, labels)
	published := publishedPortsByGuest(deployments)
	endpoints := serviceEndpoints(build, deployments, labels, domain)

	bundle := &ConfigBundle{
		Deployment:       make([]DeploymentFile, 0, len(deployments)),
		AnsibleInventory: ansibleInventory(build, deployments, labels),
		AnsiblePlaybook:  ansiblePlaybook(deployments, labels),
		Nginx:            nginxConfig(endpoints),
		Traefik:          traefikLabels(build, deployments, labels, domain),
		GameCompose:      GameComposeFiles(build),
		Network:          []NetworkConfigFile{},
		Monitoring:       monitoringFiles(build, deployments, endpoints, labels, domain),
		Backups:          backupFiles(build, deployments, labels, plan),
		Provisioning:     provisioningFiles(build, plan, labels),
	}
	for _, dep := range deployments {
		compose, env := renderHostCompose(build, dep, labels, published, domain, timezone)
		bundle.Deployment = append(bundle.Deployment, DeploymentFile{
			HostID: dep.HostID, Host: dep.Host, Folder: dep.Folder, Compose: compose, Env: env,
			Services: len(dep.Guests), Warnings: dep.Warnings, Skipped: dep.Skipped,
			Extra: stackExtraFiles(dep, bundle.Monitoring),
		})
	}
	if plan != nil {
		bundle.traffic = trafficReport(build, plan, published)
		bundle.Network = renderNetworkConfigs(build, plan, labels, bundle.traffic)
	}
	return bundle
}

// nginxConfig renders an Nginx reverse proxy for the web services of a build.
func nginxConfig(endpoints []ServiceEndpoint) string {
	if len(endpoints) == 0 {
		return "# No web service with a known port is planned yet.\n"
	}
	var out strings.Builder
	out.WriteString("# Reverse proxy for the web services of the build. Each name must resolve to this proxy (see the network files); " +
		"add certificates with certbot, or use Nginx Proxy Manager or Traefik instead.\n")
	for _, endpoint := range endpoints {
		scheme, verify := "http", ""
		if endpoint.TLS {
			scheme, verify = "https", "        proxy_ssl_verify off;\n"
		}
		fmt.Fprintf(&out, `
server {
    listen 80;
    server_name %s;
    location / {
        proxy_pass %s://%s:%d;
%s        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
`, endpoint.FQDN, scheme, endpoint.Address, endpoint.Port, verify)
	}
	return out.String()
}

// traefikLabels renders the Traefik labels of each host's web containers.
func traefikLabels(build *models.Build, deployments []HostDeployment, labels map[string]string, domain string) string {
	var out strings.Builder
	out.WriteString("# Labels for containers on the host that runs Traefik; Traefik only sees containers on its own Docker host.\n")
	written := false
	for _, dep := range deployments {
		hostWritten := false
		for _, guest := range dep.Guests {
			web, ok := guest.Service.WebPort()
			if guest.Macvlan || !ok {
				continue
			}
			if !hostWritten {
				fmt.Fprintf(&out, "\n# %s\n", oneLine(dep.Host))
				hostWritten = true
			}
			key := guest.Key
			fmt.Fprintf(&out, "%s:\n  labels:\n    - traefik.enable=true\n    - \"traefik.http.routers.%s.rule=Host(`%s.%s`)\"\n"+
				"    - traefik.http.routers.%s.entrypoints=web\n    - traefik.http.services.%s.loadbalancer.server.port=%d\n",
				key, key, labels[guest.GuestID], domain, key, key, web.Container)
			if web.TLS {
				fmt.Fprintf(&out, "    - traefik.http.services.%s.loadbalancer.server.scheme=https\n", key)
			}
		}
		written = written || hostWritten
	}
	if !written {
		out.WriteString("# No container with a web page is planned yet.\n")
	}
	return out.String()
}

var inventoryServerTypes = map[string]bool{"server": true, "server_v2": true, "nas": true, "pc": true, "minipc": true, "sbc": true, "vps": true}

// isProxmoxHost reports whether a node runs Proxmox: imported from a
// cluster, or planned as a hypervisor.
func isProxmoxHost(node models.Node) bool {
	details := readNodeDetails(node)
	if name, _ := details["proxmox_node"].(string); strings.TrimSpace(name) != "" {
		return true
	}
	if profile, _ := details["server_profile"].(string); profile == "hypervisor" {
		return true
	}
	enabled, _ := details["hypervisor_enabled"].(bool)
	return enabled
}

// ansibleInventory renders an Ansible inventory of the machines of a build.
func ansibleInventory(build *models.Build, deployments []HostDeployment, labels map[string]string) string {
	type group struct {
		name    string
		members []string
	}
	groups := []group{{name: "proxmox_hosts"}, {name: "docker_hosts"}, {name: "servers"}, {name: "vms"}, {name: "lxc"}}
	line := func(id, ip string) string { return labels[id] + " ansible_host=" + ip }
	nodes := nodesByName(build.Nodes)
	for _, node := range nodes {
		if !isIPv4(node.IP) {
			continue
		}
		if isProxmoxHost(node) {
			groups[0].members = append(groups[0].members, line(node.ID.String(), node.IP))
		} else if inventoryServerTypes[node.Type] {
			groups[2].members = append(groups[2].members, line(node.ID.String(), node.IP))
		}
	}
	for _, dep := range deployments {
		if len(dep.Guests) > 0 && isIPv4(dep.IP) {
			groups[1].members = append(groups[1].members, line(dep.HostID, dep.IP))
		}
	}
	for _, node := range nodes {
		if hostsPackages(node) {
			continue
		}
		for _, vm := range guestsByName(node.VirtualMachines) {
			if !isIPv4(vm.IP) {
				continue
			}
			switch vm.Type {
			case "vm":
				groups[3].members = append(groups[3].members, line(vm.ID.String(), vm.IP))
			case "lxc":
				groups[4].members = append(groups[4].members, line(vm.ID.String(), vm.IP))
			}
		}
	}
	var out strings.Builder
	out.WriteString("# Ansible inventory of the machines of the build. Containers run on the docker_hosts.\n")
	empty := true
	for _, g := range groups {
		if len(g.members) == 0 {
			continue
		}
		empty = false
		fmt.Fprintf(&out, "\n[%s]\n%s\n", g.name, strings.Join(g.members, "\n"))
		if g.name == "proxmox_hosts" {
			out.WriteString("\n[proxmox_hosts:vars]\nansible_user=root\n")
		}
	}
	if empty {
		out.WriteString("# No machine has an address yet.\n")
	}
	return out.String()
}

// ansiblePlaybook installs Docker on the container hosts, copies each host's
// stack folder and starts it.
func ansiblePlaybook(deployments []HostDeployment, labels map[string]string) string {
	var out strings.Builder
	out.WriteString("# Ansible playbook of the build: installs Docker, then copies and starts the containers of each host.\n")
	out.WriteString("# Fill in each deployment/<host>/.env first, then run: ansible-playbook -i ansible-inventory.ini playbook.yml\n")
	// A host whose containers are all unknown has nothing to start.
	running := make([]HostDeployment, 0, len(deployments))
	for _, dep := range deployments {
		if len(dep.Guests) > 0 {
			running = append(running, dep)
		}
	}
	if len(running) == 0 {
		out.WriteString("# No host runs containers yet.\n[]\n")
		return out.String()
	}
	// docker-compose-plugin is only in Docker's own apt repository.
	out.WriteString(`- name: Install Docker
  hosts: docker_hosts
  become: true
  tasks:
    - name: Create the keyring folder
      ansible.builtin.file:
        path: /etc/apt/keyrings
        state: directory
        mode: "0755"
    - name: Add Docker's signing key
      ansible.builtin.get_url:
        url: "https://download.docker.com/linux/{{ ansible_distribution | lower }}/gpg"
        dest: /etc/apt/keyrings/docker.asc
        mode: "0644"
    - name: Add Docker's apt repository
      ansible.builtin.apt_repository:
        repo: "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/{{ ansible_distribution | lower }} {{ ansible_distribution_release }} stable"
        filename: docker
        state: present
    - name: Install Docker
      ansible.builtin.apt:
        name:
          - docker-ce
          - docker-ce-cli
          - containerd.io
          - docker-compose-plugin
        state: present
        update_cache: true
    - name: Start Docker
      ansible.builtin.service:
        name: docker
        state: started
        enabled: true
`)
	for _, dep := range running {
		fmt.Fprintf(&out, `- name: %s
  hosts: %s
  become: true
  tasks:
    - name: Copy the stack folder
      ansible.builtin.copy:
        src: ../deployment/%s/
        dest: /opt/hlbuilder/%s/
    - name: Start the containers
      community.docker.docker_compose_v2:
        project_src: /opt/hlbuilder/%s
        state: present
`, composeValue("Containers on "+oneLine(dep.Host)), labels[dep.HostID], dep.Folder, dep.Folder, dep.Folder)
	}
	return out.String()
}
