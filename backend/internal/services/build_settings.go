package services

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the runtime image has no zoneinfo
	"unicode/utf8"
)

// DefaultLocalDomain is the DNS domain of a build that names none.
const DefaultLocalDomain = "home.arpa"

const (
	maxTrafficRules        = 400
	maxTrafficRulePorts    = 32
	maxTrafficCommentRunes = 120
	maxLocalDomainLength   = 253

	// TrafficInternet is the zone id of everything outside the build.
	TrafficInternet = "internet"
	TrafficAllow    = "allow"
	TrafficBlock    = "block"
)

// TrafficRule says whether one zone may reach another, and on which ports.
type TrafficRule struct {
	From    string   `json:"from"`
	To      string   `json:"to"`
	Action  string   `json:"action"`
	Ports   []string `json:"ports"`
	Comment string   `json:"comment,omitempty"`
}

// TrafficSettings is settings.traffic of a build.
type TrafficSettings struct {
	Rules []TrafficRule `json:"rules"`
}

var (
	domainLabelPattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)
	trafficZonePattern = regexp.MustCompile(`^(internet|[0-9a-f-]{36}(:[a-z0-9-]{1,16})?)$`)
)

// ReadNetworkSettings reads the local domain and the traffic rules of stored
// build settings. The domain is DefaultLocalDomain when none is set; traffic
// is nil when the build has no traffic rules at all.
func ReadNetworkSettings(raw json.RawMessage) (string, *TrafficSettings) {
	var settings struct {
		LocalDomain string           `json:"local_domain"`
		Traffic     *TrafficSettings `json:"traffic"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &settings)
	}
	domain := strings.ToLower(strings.TrimSpace(settings.LocalDomain))
	if domain == "" {
		domain = DefaultLocalDomain
	}
	if settings.Traffic != nil && settings.Traffic.Rules == nil {
		settings.Traffic.Rules = []TrafficRule{}
	}
	return domain, settings.Traffic
}

// DefaultTimezone is the time zone of a build that names none.
const DefaultTimezone = "Etc/UTC"

// ReadDeploySettings reads the time zone the deployment files use.
func ReadDeploySettings(raw json.RawMessage) (timezone string) {
	var settings struct {
		Timezone string `json:"timezone"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &settings)
	}
	if timezone = strings.TrimSpace(settings.Timezone); timezone == "" {
		return DefaultTimezone
	}
	return timezone
}

// validateBuildSettings checks the keys of build settings that have a meaning
// on the server. Other keys are the client's and pass untouched.
func validateBuildSettings(settings map[string]any) error {
	if settings == nil {
		return nil
	}
	if raw, ok := settings["local_domain"]; ok {
		domain, isString := raw.(string)
		if !isString || !validLocalDomain(strings.ToLower(strings.TrimSpace(domain))) {
			return fmt.Errorf("%w: settings.local_domain is not a valid domain", ErrInvalidTopology)
		}
	}
	if raw, ok := settings["timezone"]; ok {
		timezone, isString := raw.(string)
		if !isString || !validTimezone(timezone) {
			return fmt.Errorf("%w: settings.timezone is not a known time zone", ErrInvalidTopology)
		}
	}
	if raw, ok := settings["ipv6"]; ok {
		if err := validateIPv6Settings(raw); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
	}
	if raw, ok := settings["traffic"]; ok {
		encoded, err := json.Marshal(raw)
		if err != nil {
			return fmt.Errorf("%w: settings.traffic is not valid", ErrInvalidTopology)
		}
		var traffic TrafficSettings
		if err := json.Unmarshal(encoded, &traffic); err != nil {
			return fmt.Errorf("%w: settings.traffic must be an object with a list of rules", ErrInvalidTopology)
		}
		if err := validateTrafficRules(traffic.Rules); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
	}
	if raw, ok := settings["backups"]; ok {
		if err := validateBackupSettings(raw); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
	}
	return nil
}

func validTimezone(timezone string) bool {
	if timezone == "" {
		return true // unset: Etc/UTC
	}
	if timezone != strings.TrimSpace(timezone) || strings.EqualFold(timezone, "local") {
		return false
	}
	_, err := time.LoadLocation(timezone)
	return err == nil
}

func validLocalDomain(domain string) bool {
	if domain == "" {
		return true
	}
	if len(domain) > maxLocalDomainLength {
		return false
	}
	for _, label := range strings.Split(domain, ".") {
		if !domainLabelPattern.MatchString(label) {
			return false
		}
	}
	return true
}

func validateTrafficRules(rules []TrafficRule) error {
	if len(rules) > maxTrafficRules {
		return fmt.Errorf("settings.traffic holds %d rules; at most %d are allowed", len(rules), maxTrafficRules)
	}
	seen := make(map[string]bool, len(rules))
	for i, rule := range rules {
		fail := func(reason string) error { return fmt.Errorf("settings.traffic.rules[%d]: %s", i, reason) }
		if !trafficZonePattern.MatchString(rule.From) || !trafficZonePattern.MatchString(rule.To) {
			return fail("from and to must name a network or the internet")
		}
		if rule.From == rule.To {
			return fail("a network cannot have a rule to itself")
		}
		pair := rule.From + "\x00" + rule.To
		if seen[pair] {
			return fail("there is already a rule for this pair of networks")
		}
		seen[pair] = true
		if strings.ContainsRune(rule.Comment, 0) || utf8.RuneCountInString(rule.Comment) > maxTrafficCommentRunes {
			return fail(fmt.Sprintf("the comment must be at most %d characters", maxTrafficCommentRunes))
		}
		if rule.To == TrafficInternet {
			if rule.Action != TrafficBlock || len(rule.Ports) != 1 || strings.ToLower(strings.TrimSpace(rule.Ports[0])) != "any" {
				return fail(`a rule to the internet blocks everything: action "block" with ports ["any"]`)
			}
			continue
		}
		if rule.Action != TrafficAllow {
			return fail(`action must be "allow"; traffic between networks is blocked unless allowed`)
		}
		if len(rule.Ports) < 1 || len(rule.Ports) > maxTrafficRulePorts {
			return fail(fmt.Sprintf("an allow rule needs 1 to %d ports", maxTrafficRulePorts))
		}
		for _, token := range rule.Ports {
			parsed, err := ParsePortToken(token)
			if err != nil {
				return fail(err.Error())
			}
			if parsed.Proto == "any" && len(rule.Ports) > 1 {
				return fail(`"any" must stand alone`)
			}
		}
	}
	return nil
}

// PortToken is one entry of a traffic rule: any, icmp, or a TCP or UDP port
// or range. From and To are 0 for any and icmp.
type PortToken struct {
	Proto    string
	From, To int
}

// ParsePortToken reads "any", "icmp", "tcp/443", "udp/1000-2000".
func ParsePortToken(token string) (PortToken, error) {
	token = strings.ToLower(strings.TrimSpace(token))
	switch token {
	case "any", "icmp":
		return PortToken{Proto: token}, nil
	}
	proto, ports, found := strings.Cut(token, "/")
	if !found || (proto != "tcp" && proto != "udp") {
		return PortToken{}, fmt.Errorf("%q is not a port: use any, icmp, tcp/443, udp/53 or tcp/8000-8100", token)
	}
	first, last, isRange := strings.Cut(ports, "-")
	from, err := strconv.Atoi(first)
	if err != nil || from < 1 || from > 65535 {
		return PortToken{}, fmt.Errorf("%q: a port is a number from 1 to 65535", token)
	}
	to := from
	if isRange {
		to, err = strconv.Atoi(last)
		if err != nil || to < 1 || to > 65535 {
			return PortToken{}, fmt.Errorf("%q: a port is a number from 1 to 65535", token)
		}
		if to < from {
			return PortToken{}, fmt.Errorf("%q: a range starts at the lower port", token)
		}
	}
	return PortToken{Proto: proto, From: from, To: to}, nil
}

// Covers reports whether the token lets proto/port through.
func (t PortToken) Covers(proto string, port int) bool {
	switch t.Proto {
	case "any":
		return true
	case "icmp":
		return proto == "icmp"
	}
	return t.Proto == proto && port >= t.From && port <= t.To
}

func (t PortToken) String() string {
	switch {
	case t.Proto == "any" || t.Proto == "icmp":
		return t.Proto
	case t.From == t.To:
		return fmt.Sprintf("%s/%d", t.Proto, t.From)
	}
	return fmt.Sprintf("%s/%d-%d", t.Proto, t.From, t.To)
}

// parsePortTokens reads tokens that passed validation; unreadable ones are skipped.
func parsePortTokens(tokens []string) []PortToken {
	parsed := make([]PortToken, 0, len(tokens))
	for _, token := range tokens {
		if t, err := ParsePortToken(token); err == nil {
			parsed = append(parsed, t)
		}
	}
	return parsed
}
