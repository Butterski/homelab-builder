package importers

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"net/netip"
	"strconv"
	"strings"
)

// FirewallInterface is one interface of a firewall's config.xml.
type FirewallInterface struct {
	Key, Name, Device, Address      string // Key: lan, wan, opt1...; Name: descr, else upper(Key); Address: IPv4 or ""
	Prefix, VLAN                    int
	DHCPClient, DHCPServer, Enabled bool
}

// StaticMap is one DHCP reservation of a firewall.
type StaticMap struct{ Interface, MAC, IP, Hostname, Description string }

// FirewallConfig is what HLBuilder reads from a config.xml. No password or key
// is kept.
type FirewallConfig struct {
	Flavor, Hostname string
	Interfaces       []FirewallInterface
	StaticMaps       []StaticMap
}

var ErrNotFirewall = errors.New("this is not an OPNsense or pfSense config.xml")

const (
	maxXMLDepth    = 32
	maxXMLElements = 200000
	// maxXMLText caps the character data kept per element; longer text is
	// cut, since no value HLBuilder reads is longer.
	maxXMLText = 1024
)

type xmlNode struct {
	name     string
	text     []byte
	children []*xmlNode
}

func (n *xmlNode) child(name string) *xmlNode {
	if n == nil {
		return nil
	}
	for _, c := range n.children {
		if c.name == name {
			return c
		}
	}
	return nil
}

func (n *xmlNode) all(name string) []*xmlNode {
	if n == nil {
		return nil
	}
	var out []*xmlNode
	for _, c := range n.children {
		if c.name == name {
			out = append(out, c)
		}
	}
	return out
}

// path follows child names; nil when a step is missing.
func (n *xmlNode) path(names ...string) *xmlNode {
	for _, name := range names {
		n = n.child(name)
	}
	return n
}

func (n *xmlNode) value(name string) string {
	if c := n.child(name); c != nil {
		return strings.TrimSpace(string(c.text))
	}
	return ""
}

func readTree(raw []byte) (*xmlNode, error) {
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	var stack []*xmlNode
	var root *xmlNode
	elements := 0
	for {
		token, err := decoder.RawToken()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, ErrNotFirewall
		}
		// Every token counts against the element cap, so a paste of
		// comments or character data cannot run longer than one of elements.
		elements++
		if elements > maxXMLElements {
			return nil, errors.New("the configuration has more than 200000 elements")
		}
		switch t := token.(type) {
		case xml.StartElement:
			if len(stack) >= maxXMLDepth {
				return nil, errors.New("the configuration is nested deeper than 32 levels")
			}
			node := &xmlNode{name: t.Name.Local}
			if len(stack) == 0 {
				if root != nil {
					return nil, ErrNotFirewall
				}
				root = node
			} else {
				parent := stack[len(stack)-1]
				parent.children = append(parent.children, node)
			}
			stack = append(stack, node)
		case xml.EndElement:
			if len(stack) == 0 || stack[len(stack)-1].name != t.Name.Local {
				return nil, ErrNotFirewall
			}
			stack = stack[:len(stack)-1]
		case xml.CharData:
			if len(stack) > 0 {
				node := stack[len(stack)-1]
				if room := maxXMLText - len(node.text); room > 0 {
					node.text = append(node.text, t[:min(room, len(t))]...)
				}
			}
		}
	}
	if root == nil || len(stack) > 0 {
		return nil, ErrNotFirewall
	}
	return root, nil
}

func ipv4(value string) string {
	addr, err := netip.ParseAddr(strings.TrimSpace(value))
	if err != nil || !addr.Is4() {
		return ""
	}
	return addr.String()
}

// ParseFirewall reads an OPNsense (flavor "opnsense") or pfSense ("pfsense")
// config.xml.
func ParseFirewall(raw []byte, flavor string) (*FirewallConfig, error) {
	root, err := readTree(raw)
	if err != nil {
		return nil, err
	}
	if root.name != flavor || (flavor != "opnsense" && flavor != "pfsense") {
		return nil, ErrNotFirewall
	}
	config := &FirewallConfig{Flavor: flavor, Hostname: root.path("system").value("hostname"), Interfaces: []FirewallInterface{}, StaticMaps: []StaticMap{}}

	vlanTags := map[string]int{}
	for _, vlan := range root.path("vlans").all("vlan") {
		if tag, err := strconv.Atoi(vlan.value("tag")); err == nil {
			vlanTags[vlan.value("vlanif")] = tag
		}
	}
	dhcpd := root.child("dhcpd")
	if ifaces := root.child("interfaces"); ifaces != nil {
		for _, node := range ifaces.children {
			if flag(node.value("virtual")) || flag(node.value("internal_dynamic")) {
				continue
			}
			iface := FirewallInterface{Key: node.name, Name: node.value("descr"), Device: node.value("if"), Enabled: node.child("enable") != nil}
			if iface.Name == "" {
				iface.Name = strings.ToUpper(node.name)
			}
			address := node.value("ipaddr")
			if address == "dhcp" {
				iface.DHCPClient = true
			} else if ip := ipv4(address); ip != "" {
				if addr := netip.MustParseAddr(ip); addr.IsLoopback() {
					continue
				}
				iface.Address = ip
				iface.Prefix, _ = strconv.Atoi(node.value("subnet"))
			}
			iface.VLAN = vlanTags[iface.Device]
			iface.DHCPServer = dhcpd.path(node.name, "enable") != nil || (flavor == "opnsense" && opnsenseDHCP(root, iface))
			config.Interfaces = append(config.Interfaces, iface)
		}
	}
	if dhcpd != nil {
		for _, scope := range dhcpd.children {
			for _, m := range scope.all("staticmap") {
				config.StaticMaps = append(config.StaticMaps, StaticMap{
					Interface: scope.name, MAC: m.value("mac"), IP: ipv4(m.value("ipaddr")),
					Hostname: m.value("hostname"), Description: m.value("descr"),
				})
			}
		}
	}
	if flavor == "opnsense" {
		for _, r := range root.path("OPNsense", "Kea", "dhcp4", "reservations").all("reservation") {
			config.StaticMaps = append(config.StaticMaps, StaticMap{
				MAC: r.value("hw_address"), IP: ipv4(r.value("ip_address")),
				Hostname: r.value("hostname"), Description: r.value("description"),
			})
		}
		for _, dnsmasq := range root.all("dnsmasq") {
			for _, h := range dnsmasq.all("hosts") {
				mac := firstValue(h.value("hwaddr"))
				if mac == "" {
					continue
				}
				config.StaticMaps = append(config.StaticMaps, StaticMap{
					MAC: mac, IP: ipv4(firstValue(h.value("ip"))), Hostname: h.value("host"), Description: h.value("descr"),
				})
			}
		}
	}
	return config, nil
}

// flag reads an OPNsense/pfSense boolean element: set unless empty or "0".
func flag(value string) bool {
	return value != "" && value != "0"
}

// opnsenseDHCP reports whether Kea or dnsmasq serves DHCP on an interface: a
// Kea subnet4 that holds the interface's address, or a dnsmasq dhcp range on
// the interface (by name or by a start address inside its network).
func opnsenseDHCP(root *xmlNode, iface FirewallInterface) bool {
	var network netip.Prefix
	if iface.Address != "" && iface.Prefix > 0 && iface.Prefix <= 32 {
		network = netip.PrefixFrom(netip.MustParseAddr(iface.Address), iface.Prefix).Masked()
	}
	if network.IsValid() {
		for _, subnet := range root.path("OPNsense", "Kea", "dhcp4", "subnets").all("subnet4") {
			if prefix, err := netip.ParsePrefix(subnet.value("subnet")); err == nil && prefix.Contains(network.Addr()) {
				return true
			}
		}
	}
	for _, dnsmasq := range root.all("dnsmasq") {
		for _, r := range dnsmasq.all("dhcp_ranges") {
			if r.value("interface") == iface.Key {
				return true
			}
			if start := ipv4(r.value("start_addr")); start != "" && network.IsValid() && network.Contains(netip.MustParseAddr(start)) {
				return true
			}
		}
	}
	return false
}

// firstValue is the first of a comma-separated list.
func firstValue(value string) string {
	first, _, _ := strings.Cut(value, ",")
	return strings.TrimSpace(first)
}
