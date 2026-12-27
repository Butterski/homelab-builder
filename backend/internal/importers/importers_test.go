package importers

import (
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestParseNmapKeepsHostsThatAreUp(t *testing.T) {
	hosts, err := ParseNmap(fixture(t, "scan.xml"))
	if err != nil {
		t.Fatal(err)
	}
	want := ScannedHost{IP: "192.168.1.20", MAC: "B8:27:EB:12:34:56", Vendor: "Raspberry Pi Foundation", Hostname: "raspberrypi.lan"}
	if len(hosts) != 1 || hosts[0] != want {
		t.Fatalf("hosts = %+v", hosts)
	}
}

func TestParseNmapRefusesOtherXML(t *testing.T) {
	if _, err := ParseNmap(fixture(t, "pfsense.xml")); !errors.Is(err, ErrNotNmap) {
		t.Fatalf("err = %v", err)
	}
	if _, err := ParseNmap([]byte("hello")); !errors.Is(err, ErrNotNmap) {
		t.Fatalf("err = %v", err)
	}
	if _, err := ParseNmap([]byte(`<nmaprun><host><status state="down"/><address addr="10.0.0.1" addrtype="ipv4"/></host></nmaprun>`)); err == nil || err.Error() != "the scan found no host that is up" {
		t.Fatalf("err = %v", err)
	}
}

func TestParseCompose(t *testing.T) {
	services, err := ParseCompose(fixture(t, "compose.yml"))
	if err != nil {
		t.Fatal(err)
	}
	want := []ComposeService{{"db", "postgres:16.4-alpine"}, {"media", "jellyfin/jellyfin:10.8"}, {"web", "nginx:1.27"}}
	if len(services) != 3 {
		t.Fatalf("services = %+v", services)
	}
	for i := range want {
		if services[i] != want[i] {
			t.Fatalf("services = %+v", services)
		}
	}
	if _, err := ParseCompose([]byte("just: text")); !errors.Is(err, ErrNotCompose) {
		t.Fatalf("err = %v", err)
	}
}

func TestParseOPNsense(t *testing.T) {
	config, err := ParseFirewall(fixture(t, "opnsense.xml"), "opnsense")
	if err != nil {
		t.Fatal(err)
	}
	if config.Hostname != "edge" || len(config.Interfaces) != 5 {
		t.Fatalf("config = %+v", config)
	}
	byKey := map[string]FirewallInterface{}
	for _, iface := range config.Interfaces {
		byKey[iface.Key] = iface
	}
	if wan := byKey["wan"]; !wan.DHCPClient || wan.Name != "WAN" || !wan.Enabled {
		t.Fatalf("wan = %+v", wan)
	}
	if lan := byKey["lan"]; lan.Address != "192.168.1.1" || lan.Prefix != 24 || !lan.DHCPServer || lan.VLAN != 0 {
		t.Fatalf("lan = %+v", lan)
	}
	if opt := byKey["opt1"]; opt.VLAN != 20 || opt.Name != "IoT DMZ" || opt.DHCPServer {
		t.Fatalf("opt1 = %+v", opt)
	}
	if !byKey["opt2"].DHCPServer || !byKey["opt3"].DHCPServer {
		t.Fatalf("Kea/dnsmasq DHCP not read: %+v %+v", byKey["opt2"], byKey["opt3"])
	}
	for _, key := range []string{"lo0", "lo1", "openvpn"} {
		if _, ok := byKey[key]; ok {
			t.Fatalf("%s should be skipped", key)
		}
	}
	if len(config.StaticMaps) != 2 || config.StaticMaps[0].IP != "192.168.1.10" || config.StaticMaps[0].Hostname != "nas" || config.StaticMaps[1].Description != "Printer" {
		t.Fatalf("maps = %+v", config.StaticMaps)
	}
}

func TestParsePfSenseEmptyEnable(t *testing.T) {
	config, err := ParseFirewall(fixture(t, "pfsense.xml"), "pfsense")
	if err != nil {
		t.Fatal(err)
	}
	if !config.Interfaces[0].Enabled || config.Interfaces[1].Enabled || config.Interfaces[0].Address != "203.0.113.2" {
		t.Fatalf("interfaces = %+v", config.Interfaces)
	}
}

func TestParseFirewallWrongRoot(t *testing.T) {
	if _, err := ParseFirewall(fixture(t, "pfsense.xml"), "opnsense"); !errors.Is(err, ErrNotFirewall) {
		t.Fatalf("err = %v", err)
	}
	if _, err := ParseFirewall(fixture(t, "scan.xml"), "pfsense"); !errors.Is(err, ErrNotFirewall) {
		t.Fatalf("err = %v", err)
	}
}

func TestGuessType(t *testing.T) {
	cases := []struct{ vendor, host, nodeType, category string }{
		{"Raspberry Pi Trading", "", "sbc", ""},
		{"Synology Incorporated", "", "nas", ""},
		{"Ubiquiti Inc", "usw-lite", "switch", ""},
		{"Ubiquiti Inc", "u6-lite", "access_point", ""},
		{"Hikvision", "", "device", "camera"},
		{"", "shelly-plug", "device", "smart_plug"},
		{"Unknown", "box", "device", "other"},
		{"Murata Manufacturing Co.", "", "device", "other"},
		{"", "monitoring", "device", "other"},
		{"Ring LLC", "", "device", "doorbell"},
		{"", "ring-doorbell", "device", "doorbell"},
		{"", "raspberrypi", "sbc", ""},
		{"", "shellyplus1pm-x", "device", "smart_plug"},
		{"", "synologynas", "nas", ""},
		{"", "EPSONA1B2C3", "device", "printer"},
		{"", "ringo", "device", "other"},
	}
	for _, c := range cases {
		nodeType, category := GuessType(c.vendor, c.host)
		if nodeType != c.nodeType || category != c.category {
			t.Errorf("GuessType(%q, %q) = %s, %s", c.vendor, c.host, nodeType, category)
		}
	}
}

func TestParseFirewallHostileInputIsFast(t *testing.T) {
	inputs := map[string]string{
		"text":     "<opnsense><a>" + strings.Repeat("x&amp;", 300000) + "</a></opnsense>",
		"comments": "<opnsense>" + strings.Repeat("<!---->x", 225000) + "</opnsense>",
		"chunks":   "<opnsense><a>" + strings.Repeat("x<![CDATA[y]]>", 130000) + "</a></opnsense>",
	}
	for name, input := range inputs {
		if len(input) < 1_700_000 || len(input) > 2_000_000 {
			t.Fatalf("%s: %d bytes", name, len(input))
		}
		start := time.Now()
		_, _ = ParseFirewall([]byte(input), "opnsense")
		if elapsed := time.Since(start); elapsed > 2*time.Second {
			t.Fatalf("%s took %s", name, elapsed)
		}
	}
	if _, err := ParseFirewall([]byte("<opnsense>"+strings.Repeat("<!---->", 200001)+"</opnsense>"), "opnsense"); err == nil || !strings.Contains(err.Error(), "more than 200000") {
		t.Fatalf("comments are not counted: %v", err)
	}
}
