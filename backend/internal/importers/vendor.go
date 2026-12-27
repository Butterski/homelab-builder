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

// wordPattern matches a name at a word start: not after a letter, so
// "raspberrypi", "synologynas" and "EPSONA1B2C3" match. A short name
// (4 letters or fewer, such as "ring") must also end the word, so it does not
// match inside "Murata Manufacturing" or "monitoring". Digits may follow ("pi4").
func wordPattern(name string) *regexp.Regexp {
	pattern := `(^|[^a-z])` + regexp.QuoteMeta(name)
	if len(name) <= 4 {
		pattern += `($|[^a-z])`
	}
	return regexp.MustCompile(pattern)
}

// GuessType picks a node type (and a device category) from the MAC vendor, then the hostname; case-insensitive, at a word start.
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
