package importers

import (
	"regexp"
	"strings"
)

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

var uswPattern = regexp.MustCompile(`(^|[^a-z])usw`)

var vendorPatterns = func() map[string]*regexp.Regexp {
	out := map[string]*regexp.Regexp{}
	for _, rule := range vendorRules {
		for _, s := range rule.substrings {
			out[s] = wordPattern(s)
		}
	}
	return out
}()

// wordPattern matches a name as whole words: not inside a longer run of
// letters, so "ring" matches "Ring LLC" and "ring-doorbell" but not
// "Murata Manufacturing" or "monitoring". Digits may follow ("pi4").
func wordPattern(name string) *regexp.Regexp {
	return regexp.MustCompile(`(^|[^a-z])` + regexp.QuoteMeta(name) + `($|[^a-z])`)
}

// GuessType picks a node type (and a device category) from the MAC vendor, then the hostname; case-insensitive whole words.
func GuessType(vendor, hostname string) (nodeType, category string) {
	host := strings.ToLower(hostname)
	for _, text := range []string{strings.ToLower(vendor), host} {
		if text == "" {
			continue
		}
		for _, rule := range vendorRules {
			for _, s := range rule.substrings {
				if vendorPatterns[s].MatchString(text) {
					if rule.nodeType == "access_point" && uswPattern.MatchString(host) {
						return "switch", ""
					}
					return rule.nodeType, rule.kind
				}
			}
		}
	}
	return "device", "other"
}
