package services

import (
	"errors"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func TestNames_ControlCharactersRefused(t *testing.T) {
	for _, input := range []SyncGraphInput{
		{Name: "Lab\nname: evil"},
		{Name: "Lab", Nodes: []NodeDTO{{ID: "n", Type: "nas", Name: "NAS\r"}}},
		{Name: "Lab", Nodes: []NodeDTO{{ID: "n", Type: "nas", Name: "NAS", VMs: []VMDTO{{ID: "g", Name: "Media\n  backdoor:"}}}}},
		{Name: "Lab", Nodes: []NodeDTO{{ID: "n", Type: "nas", Name: "NAS", InternalComponents: []ComponentDTO{{ID: "c", Type: "disk", Name: "Disk\x00"}}}}},
	} {
		if err := validateGraphNames(input); !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), "control character") {
			t.Errorf("%+v: got %v", input, err)
		}
	}
	if err := validateGraphNames(SyncGraphInput{Name: "Lab · 2", Nodes: []NodeDTO{{Name: "Zażółć"}}}); err != nil {
		t.Fatalf("plain names are accepted: %v", err)
	}

	f := newOpsFixture()
	opErr := applyError(t, f.base, ApplyOptions{}, TopologyOp{Op: "update_node", Node: f.server, Name: strPtr("PVE\n  backdoor:")})
	if !strings.Contains(opErr.Message, "control character") {
		t.Fatalf("change-set name: %+v", opErr)
	}
}

func TestRenderHostCompose_NamesNeverStartALine(t *testing.T) {
	guest := testGuest("Media\n  backdoor:\n    image: evil", "container", map[string]any{"catalog_service_name": "Jellyfin"})
	host := testHost("NAS\nservices:", "nas", "192.168.1.100", guest)
	build := &models.Build{Name: "Lab\nname: x", Nodes: []models.Node{host}}
	compose, env := renderFirstHost(build, nil)
	for _, text := range []string{compose, env} {
		for _, line := range strings.Split(text, "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "backdoor:") || strings.HasPrefix(trimmed, "image: evil") || line == "services:" && strings.Count(text, "\nservices:") > 1 {
				t.Fatalf("a name started a line:\n%s", text)
			}
		}
	}
	if !strings.Contains(compose, "  # Media   backdoor:     image: evil (Jellyfin)\n") {
		t.Fatalf("the guest comment is flattened:\n%s", compose)
	}
}

func TestRenderHostCompose_SecondInstanceOwnsItsData(t *testing.T) {
	host := testHost("NAS", "nas", "192.168.1.100",
		testGuest("Nextcloud", "container", nil),
		testGuest("Nextcloud", "container", nil))
	build := &models.Build{Name: "Lab", Nodes: []models.Node{host}}
	deployments := PlanDeployments(build, nil, buildLabels(build))
	compose, _ := renderHostCompose(build, deployments[0], buildLabels(build), publishedPortsByGuest(deployments), "home.arpa", "Etc/UTC")
	for _, want := range []string{
		"      - nextcloud_db:/var/lib/mysql\n",
		"      - nextcloud-2_nextcloud_db:/var/lib/mysql\n",
		"      - nextcloud-2_nextcloud_html:/var/www/html\n",
		"volumes:\n  nextcloud-2_nextcloud_db:\n  nextcloud-2_nextcloud_html:\n  nextcloud_db:\n  nextcloud_html:\n",
	} {
		if !strings.Contains(compose, want) {
			t.Errorf("compose lacks %q:\n%s", want, compose)
		}
	}
	second := deployments[0].Guests[1]
	paths := strings.Join(containerBackupPaths(second.GuestID, deployments), " ")
	if !strings.Contains(paths, "/var/lib/docker/volumes/nas_nextcloud-2_nextcloud_db/_data") ||
		strings.Contains(paths, "/var/lib/docker/volumes/nas_nextcloud_db/_data") {
		t.Fatalf("backup paths of the second instance: %s", paths)
	}

	binds := testHost("NAS", "nas", "192.168.1.100", testGuest("Immich", "container", nil), testGuest("Immich", "container", nil))
	build = &models.Build{Name: "Lab", Nodes: []models.Node{binds}}
	compose, _ = renderFirstHost(build, nil)
	if !strings.Contains(compose, "      - ./library:/data\n") || !strings.Contains(compose, "      - ./immich-2/library:/data\n") {
		t.Fatalf("stack-folder binds of the second instance:\n%s", compose)
	}
}

func TestRenderHostCompose_MacvlanHostNetworkService(t *testing.T) {
	ha := testGuest("Home Assistant", "container", map[string]any{"container_network": "macvlan"})
	ha.IP, ha.MacAddress = "192.168.1.60", "02:42:c0:a8:01:3c"
	plex := testGuest("Plex", "container", map[string]any{"container_network": "macvlan"})
	plex.IP = "192.168.1.61"
	host := testHost("101", "nas", "192.168.1.100", ha, plex)
	network := "net-1"
	plan := &AddressPlan{
		Networks: []AddressNetwork{{ID: network, Subnet: "192.168.1.0/24", Gateway: "192.168.1.1"}},
		Entries:  []AddressEntry{{ID: host.ID.String(), Kind: "node", NetworkID: &network, IP: host.IP}},
	}
	build := &models.Build{Name: "Lab", Nodes: []models.Node{host}}
	compose, _ := renderFirstHost(build, plan)
	if strings.Contains(compose, "network_mode") {
		t.Fatalf("a macvlan guest gets no network_mode:\n%s", compose)
	}
	for _, want := range []string{
		"name: \"101\"\n",
		"      lan: {ipv4_address: 192.168.1.60, mac_address: \"02:42:c0:a8:01:3c\"}\n",
		"ADVERTISE_IP: \"http://192.168.1.61:32400/\"",
	} {
		if !strings.Contains(compose, want) {
			t.Errorf("compose lacks %q:\n%s", want, compose)
		}
	}
	if strings.Contains(compose, "    mac_address:") {
		t.Fatalf("the MAC belongs to the lan network:\n%s", compose)
	}
}

func TestConfigBundle_HostWithNothingToStart(t *testing.T) {
	empty := testHost("Box", "server", "192.168.1.20", testGuest("My App", "container", nil))
	nas := testHost("NAS", "nas", "192.168.1.100", testGuest("Jellyfin", "container", nil))
	build := &models.Build{Name: "Lab", Nodes: []models.Node{empty, nas}}
	bundle := configBundle(build, nil)
	if len(bundle.Deployment) != 2 {
		t.Fatalf("both hosts stay listed: %+v", bundle.Deployment)
	}
	box := bundle.Deployment[0]
	if box.Host != "Box" || box.Services != 0 || len(box.Skipped) != 1 || !strings.Contains(box.Compose, "# Nothing runs on this host") {
		t.Fatalf("empty host: %+v", box)
	}
	if strings.Contains(bundle.AnsiblePlaybook, "Containers on Box") || !strings.Contains(bundle.AnsiblePlaybook, "Containers on NAS") {
		t.Fatalf("playbook:\n%s", bundle.AnsiblePlaybook)
	}
	if docker, _, _ := strings.Cut(strings.SplitN(bundle.AnsibleInventory, "[docker_hosts]", 2)[1], "\n\n"); strings.Contains(docker, "box") {
		t.Fatalf("inventory lists a host with nothing to run:\n%s", bundle.AnsibleInventory)
	}
	for _, want := range []string{
		"https://download.docker.com/linux/{{ ansible_distribution | lower }}/gpg",
		"{{ ansible_distribution_release }} stable",
		"- docker-ce\n", "- containerd.io\n", "- docker-compose-plugin\n",
	} {
		if !strings.Contains(bundle.AnsiblePlaybook, want) {
			t.Errorf("playbook lacks %q", want)
		}
	}
	if strings.Contains(bundle.AnsiblePlaybook, "docker.io\n") {
		t.Fatalf("Debian's docker.io does not go with docker-compose-plugin")
	}
}

func TestTraffic_VPNOverlapComparesNetworks(t *testing.T) {
	build, routerA, routerB := twoSites("Home", "Cabin")
	build.Edges = append(build.Edges, wanEdge(routerA, routerB, "vpn"))
	plan := &AddressPlan{Networks: []AddressNetwork{
		{ID: routerA.ID.String(), NodeID: routerA.ID.String(), Kind: "router", Name: "Router A", Subnet: "192.168.0.0/16"},
		{ID: routerB.ID.String(), NodeID: routerB.ID.String(), Kind: "router", Name: "Router B", Subnet: "192.168.1.0/24"},
	}}
	var messages []string
	for _, issue := range TrafficReportFor(&build, plan).Issues {
		if issue.Code == "vpn_subnet_overlap" {
			messages = append(messages, issue.Message)
		}
	}
	if len(messages) != 1 || messages[0] != "Home uses 192.168.0.0/16 and Cabin uses 192.168.1.0/24, which overlap; traffic over the VPN between them cannot be routed." {
		t.Fatalf("overlap issues: %v", messages)
	}
}

func TestApplyOps_UpdateVMTypeDropsMacvlan(t *testing.T) {
	f := newOpsFixture()
	f.base.Nodes[2].VMs = []VMDTO{{ID: "g1", Name: "App", Type: "container", Details: map[string]any{"container_network": "macvlan"}}}
	result := mustApply(t, f.base, TopologyOp{Op: "update_vm", VM: "g1", Type: "vm"})
	vm := result.Input.Nodes[2].VMs[0]
	if vm.Type != "vm" || vm.Details["container_network"] != nil {
		t.Fatalf("guest after update_vm: %+v", vm)
	}
	if err := validateAddressSettings(result.Input.Nodes); err != nil {
		t.Fatalf("the result saves: %v", err)
	}
}

func TestApplyOps_InternetIsNotALoop(t *testing.T) {
	f := newOpsFixture()
	result := mustApply(t, f.base,
		TopologyOp{Op: "add_node", Ref: "internet", Type: "internet"},
		TopologyOp{Op: "add_node", Ref: "modemA", Type: "modem"},
		TopologyOp{Op: "add_node", Ref: "modemB", Type: "modem"},
		TopologyOp{Op: "connect", Source: "modemA", Target: f.router},
		TopologyOp{Op: "connect", Source: "internet", Target: "modemA"},
		TopologyOp{Op: "connect", Source: "internet", Target: "modemB"},
	)
	mustApply(t, result.Input, TopologyOp{Op: "connect", Source: result.Refs["modemB"], Target: f.router, SourceHandle: "eth0", TargetHandle: "eth1"})
}

func TestValidateEdgeEndpoints_InternetNotInARack(t *testing.T) {
	rack := "rack"
	nodes := []NodeDTO{
		{ID: rack, Type: "rack", Name: "Rack", Details: map[string]any{}},
		{ID: "net", Type: "internet", Name: "Internet", ParentID: &rack, Details: map[string]any{}},
	}
	if err := validateEdgeEndpoints(nodes, nil); err == nil || !strings.Contains(err.Error(), "internet nodes cannot be mounted in a rack") {
		t.Fatalf("got %v", err)
	}
}

func TestOneLine(t *testing.T) {
	if got := oneLine("a\nb\r\tc\u2028d"); got != "a b  c d" {
		t.Fatalf("oneLine = %q", got)
	}
}

// A router with a dotted mask: the plan's networks are masked CIDRs, so the
// OpenTofu address carries the prefix length.
func TestProvisioning_DottedMaskGivesPrefix(t *testing.T) {
	tx := testTx(t)
	builds := NewBuildService(tx)
	ipam := newIPAMStub(t, tx)
	userID := newTestUser(t, tx).ID
	created, err := builds.Create(userID, SyncGraphInput{Name: "Tofu"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	saved, err := builds.UpdateAndCalculate(created.ID, userID, SyncGraphInput{
		Name: "Tofu", Revision: created.Revision,
		Nodes: []NodeDTO{
			{ID: "router", Type: "router", Name: "Router", IP: "192.168.1.1", Details: map[string]any{"subnet_mask": "255.255.255.0"}},
			{ID: "pve", Type: "server", Name: "PVE", IP: "192.168.1.10", Details: map[string]any{"proxmox_node": "pve", "address_mode": "static"}, VMs: []VMDTO{
				{ID: "web", Type: "vm", Name: "web01", IP: "192.168.1.50", Details: map[string]any{"address_mode": "static", "static_ip": "192.168.1.50"}},
			}},
		},
		Edges: []EdgeDTO{{Source: "router", SourceHandle: "eth0", Target: "pve", TargetHandle: TargetHandle}},
	}, ipam)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	plan, err := ipam.AddressPlan(saved.ID)
	if err != nil {
		t.Fatalf("plan: %v", err)
	}
	build, err := builds.GetByID(saved.ID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	files := provisioningFiles(build, plan, buildLabels(build))
	if len(files) == 0 || !strings.Contains(files[0].Content, `address = "192.168.1.50/24"`) || !strings.Contains(files[0].Content, `gateway = "192.168.1.1"`) {
		t.Fatalf("main.tf:\n%+v", files)
	}
}
