package importers

import "strings"

type vendorRule struct {
	substrings     []string
	nodeType, kind string
}

var vendorRules = []vendorRule{
	{[]string{"raspberry"}, "sbc", ""},
	{[]string{"synology", "qnap", "truenas", "asustor", "ugreen"}, "nas", ""},
	{[]string{"proxmox"}, "server", ""},
	{[]string{"ubiquiti", "ubnt", "unifi"}, "access_point", ""},
	{[]string{"mikrotik", "netgear", "tp-link", "zyxel"}, "switch", ""},
	{[]string{"hikvision", "dahua", "reolink", "axis communications", "amcrest"}, "device", "camera"},
	{[]string{"ring", "eufy"}, "device", "doorbell"},
	{[]string{"sonos", "google", "amazon"}, "device", "speaker"},
	{[]string{"espressif", "tuya", "shelly"}, "device", "smart_plug"},
	{[]string{"apple", "samsung electronics", "xiaomi", "oneplus"}, "device", "phone"},
	{[]string{"lg electronics", "roku"}, "device", "tv"},
	{[]string{"brother", "hp inc", "hewlett", "epson", "canon"}, "device", "printer"},
	{[]string{"nintendo", "sony interactive", "microsoft"}, "console", ""},
}

// GuessType picks a node type (and a device category) from the MAC vendor, then the hostname; case-insensitive substrings.
func GuessType(vendor, hostname string) (nodeType, category string) {
	host := strings.ToLower(hostname)
	for _, text := range []string{strings.ToLower(vendor), host} {
		if text == "" {
			continue
		}
		for _, rule := range vendorRules {
			for _, s := range rule.substrings {
				if strings.Contains(text, s) {
					if rule.nodeType == "access_point" && strings.Contains(host, "usw") {
						return "switch", ""
					}
					return rule.nodeType, rule.kind
				}
			}
		}
	}
	return "device", "other"
}
