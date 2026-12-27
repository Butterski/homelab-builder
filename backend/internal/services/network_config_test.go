package services

import (
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

type networkFixture struct {
	*proposalFixture
	nasIP string
}

// newNetworkFixture saves a router with DHCP, a NAS with a MAC address cabled
// to it, and a Pi-hole guest on the NAS with a static address and no MAC.
func newNetworkFixture(t *testing.T, settings func(router string) map[string]any) *networkFixture {
	t.Helper()
	f := newProposalFixture(t)
	input, err := BuildToSyncInput(f.build)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	if settings != nil {
		input.Settings = settings(f.router)
	}
	nas := uuid.NewString()
	input.Nodes = append(input.Nodes, NodeDTO{
		ID: nas, Type: "nas", Name: "Backup NAS", MacAddress: "aa:bb:cc:dd:ee:01", Details: map[string]any{},
		VMs: []VMDTO{{ID: uuid.NewString(), Name: "Pi-hole", Type: "lxc", Details: map[string]any{"address_mode": "static", "static_ip": "192.168.1.53"}}},
	})
	input.Edges = append(input.Edges, EdgeDTO{Source: f.sw, SourceHandle: "eth1", Target: nas, TargetHandle: TargetHandle, Type: "ethernet"})
	if f.build, err = f.builds.UpdateAndCalculate(f.build.ID, f.userID, input, f.ip); err != nil {
		t.Fatalf("save: %v", err)
	}
	return &networkFixture{proposalFixture: f, nasIP: nodeByName(t, f.build, "Backup NAS").IP}
}

func (f *networkFixture) files(t *testing.T) map[string]string {
	t.Helper()
	plan, err := f.ip.AddressPlan(f.build.ID)
	if err != nil {
		t.Fatalf("address plan: %v", err)
	}
	files := map[string]string{}
	build := f.reload(t)
	for _, file := range renderNetworkConfigs(build, plan, buildLabels(build), TrafficReportFor(build, plan)) {
		files[file.Target] = file.Content
	}
	return files
}

func TestDNSLabel(t *testing.T) {
	for name, want := range map[string]string{
		"Backup NAS #1":         "backup-nas-1",
		"  Pi-hole  ":           "pi-hole",
		"Żółw":                  "w",
		"###":                   "nas",
		strings.Repeat("a", 70): strings.Repeat("a", 63),
	} {
		if got := DNSLabel(name, "nas"); got != want {
			t.Errorf("DNSLabel(%q) = %q, want %q", name, got, want)
		}
	}
	got := uniqueLabels([]string{"NAS", "nas", "NAS!", "Other"}, nil)
	if strings.Join(got, ",") != "nas,nas-2,nas-3,other" {
		t.Fatalf("unique labels: %v", got)
	}
}

func TestNetworkConfigs_RecordsAndReservations(t *testing.T) {
	f := newNetworkFixture(t, nil)
	if f.nasIP == "" {
		t.Fatal("the NAS needs an address")
	}
	files := f.files(t)

	if !strings.Contains(files["hosts"], f.nasIP+"\tbackup-nas.home.arpa backup-nas\n") {
		t.Fatalf("hosts file:\n%s", files["hosts"])
	}
	if !strings.Contains(files["hosts"], "192.168.1.53\tpi-hole.home.arpa pi-hole\n") {
		t.Fatalf("the guest has a record:\n%s", files["hosts"])
	}
	if !strings.Contains(files["openwrt"], "uci set dhcp.@host[-1].mac='aa:bb:cc:dd:ee:01'") ||
		!strings.Contains(files["openwrt"], "uci set dhcp.@dnsmasq[0].domain='home.arpa'") {
		t.Fatalf("openwrt:\n%s", files["openwrt"])
	}
	if strings.Contains(files["openwrt"], "firewall") {
		t.Fatalf("no traffic rules, no firewall section:\n%s", files["openwrt"])
	}

	pihole := files["pihole"]
	dhcp := pihole[strings.Index(pihole, "[dhcp]"):]
	if !strings.Contains(dhcp, `"aa:bb:cc:dd:ee:01,`+f.nasIP+`,backup-nas"`) {
		t.Fatalf("the NAS is reserved:\n%s", pihole)
	}
	reservations := dhcp[:strings.Index(dhcp, "]\n")]
	if strings.Contains(reservations, "pi-hole") {
		t.Fatalf("a guest without a MAC is not reserved:\n%s", pihole)
	}
	if !strings.Contains(pihole, `"192.168.1.53 pi-hole.home.arpa pi-hole"`) || !strings.Contains(pihole, "No MAC address yet") {
		t.Fatalf("the guest is in DNS and listed as missing a MAC:\n%s", pihole)
	}
	if !strings.Contains(files["mikrotik"], "add name=backup-nas.home.arpa address="+f.nasIP) {
		t.Fatalf("mikrotik:\n%s", files["mikrotik"])
	}
	for _, target := range []string{"adguard", "opnsense", "pfsense"} {
		if !strings.Contains(files[target], "backup-nas") {
			t.Fatalf("%s lacks the NAS:\n%s", target, files[target])
		}
	}
}

// A container answers on its host's address: its name points there and it
// gets no reservation of its own. An LXC guest keeps its own address.
func TestNetworkConfigs_ContainerAnswersOnItsHost(t *testing.T) {
	f := newNetworkFixture(t, nil)
	input, err := BuildToSyncInput(f.build)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	for i := range input.Nodes {
		if input.Nodes[i].Name == "Backup NAS" {
			input.Nodes[i].VMs = append(input.Nodes[i].VMs, VMDTO{ID: uuid.NewString(), Name: "Jellyfin", Type: "container", MacAddress: "aa:bb:cc:dd:ee:09", Details: map[string]any{}})
		}
	}
	if f.build, err = f.builds.UpdateAndCalculate(f.build.ID, f.userID, input, f.ip); err != nil {
		t.Fatalf("save: %v", err)
	}
	files := f.files(t)
	if !strings.Contains(files["hosts"], f.nasIP+"\tjellyfin.home.arpa jellyfin\n") {
		t.Fatalf("the container's name points at its host:\n%s", files["hosts"])
	}
	if !strings.Contains(files["hosts"], "192.168.1.53\tpi-hole.home.arpa pi-hole\n") {
		t.Fatalf("the LXC guest keeps its own address:\n%s", files["hosts"])
	}
	if strings.Contains(files["openwrt"], "aa:bb:cc:dd:ee:09") {
		t.Fatalf("a container gets no DHCP reservation:\n%s", files["openwrt"])
	}
}

func TestNetworkConfigs_LocalDomain(t *testing.T) {
	f := newNetworkFixture(t, func(string) map[string]any { return map[string]any{"local_domain": "lab.example"} })
	for target, content := range f.files(t) {
		if strings.Contains(content, "home.arpa") {
			t.Fatalf("%s still uses the default domain:\n%s", target, content)
		}
	}
	if files := f.files(t); !strings.Contains(files["hosts"], "backup-nas.lab.example") {
		t.Fatalf("hosts:\n%s", files["hosts"])
	}
}

func TestNetworkConfigs_TrafficRules(t *testing.T) {
	f := newNetworkFixture(t, func(router string) map[string]any {
		return map[string]any{"traffic": map[string]any{"rules": []any{
			map[string]any{"from": "internet", "to": router, "action": "allow", "ports": []string{"tcp/443", "tcp/8000-8100", "udp/51820"}},
			map[string]any{"from": router, "to": "internet", "action": "block", "ports": []string{"any"}},
		}}}
	})
	files := f.files(t)
	mikrotik := files["mikrotik"]
	for _, line := range []string{
		"add list=hlb-router-lan address=192.168.1.0/24",
		"add chain=forward in-interface-list=WAN dst-address-list=hlb-router-lan protocol=tcp dst-port=443,8000-8100 action=accept",
		"add chain=forward in-interface-list=WAN dst-address-list=hlb-router-lan protocol=udp dst-port=51820 action=accept",
		"add chain=forward src-address-list=hlb-router-lan dst-address-list=!hlb-internal action=drop",
		"dst-address-list=hlb-internal action=drop comment=\"hlbuilder: zones are separated unless allowed\"",
	} {
		if !strings.Contains(mikrotik, line) {
			t.Fatalf("mikrotik lacks %q:\n%s", line, mikrotik)
		}
	}
	openwrt := files["openwrt"]
	for _, line := range []string{"uci set firewall.@rule[-1].dest_port='443 8000-8100'", "uci set firewall.@rule[-1].src='wan'", "uci set firewall.@rule[-1].dest='wan'", "uci commit firewall"} {
		if !strings.Contains(openwrt, line) {
			t.Fatalf("openwrt lacks %q:\n%s", line, openwrt)
		}
	}
	if !strings.Contains(files["opnsense"], "| Pass | TCP | any | hlb_router_lan | 443, 8000-8100 |") {
		t.Fatalf("opnsense:\n%s", files["opnsense"])
	}
}

func TestNetworkConfigs_IPv6(t *testing.T) {
	f := newNetworkFixture(t, func(router string) map[string]any {
		return map[string]any{
			"ipv6": map[string]any{"enabled": true, "prefix": "fd00:1:2::/48"},
			"traffic": map[string]any{"rules": []any{
				map[string]any{"from": "internet", "to": router, "action": "allow", "ports": []string{"tcp/443"}},
			}},
		}
	})
	plan, err := f.ip.AddressPlan(f.build.ID)
	if err != nil {
		t.Fatalf("address plan: %v", err)
	}
	var nasV6, routerV6 string
	for _, entry := range plan.Entries {
		switch entry.Name {
		case "Backup NAS":
			nasV6 = entry.IPv6
		case "Router":
			routerV6 = entry.IPv6
		}
	}
	if nasV6 == "" || !strings.HasSuffix(nasV6, "::"+f.nasIP[strings.LastIndex(f.nasIP, ".")+1:]) {
		t.Fatalf("the NAS at %s has IPv6 %q", f.nasIP, nasV6)
	}
	if router := nodeByName(t, f.reload(t), "Router"); routerV6 == "" || !strings.HasSuffix(routerV6, "::1") || storedIPv6(router) != routerV6 {
		t.Fatalf("the router's IPv6 %q, stored %s", routerV6, router.Details)
	}
	files := f.files(t)
	if !strings.Contains(files["hosts"], nasV6+"\tbackup-nas.home.arpa backup-nas\n") {
		t.Fatalf("hosts:\n%s", files["hosts"])
	}
	mikrotik := files["mikrotik"]
	for _, line := range []string{"type=AAAA address=" + nasV6, "/ipv6 firewall filter", "/ipv6 firewall address-list"} {
		if !strings.Contains(mikrotik, line) {
			t.Fatalf("mikrotik lacks %q:\n%s", line, mikrotik)
		}
	}
	if !strings.Contains(files["openwrt"], "uci set firewall.@rule[-1].family='ipv6'") || !strings.Contains(files["pihole"], "DHCPv6 reservations are not generated") {
		t.Fatalf("openwrt:\n%s", files["openwrt"])
	}
}

func storedIPv6(node models.Node) string {
	details, _ := detailsMap(node.Details)
	address, _ := details["ipv6"].(string)
	return address
}
