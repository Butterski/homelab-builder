package services

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestParsePortToken(t *testing.T) {
	for token, want := range map[string]PortToken{
		"any":           {Proto: "any"},
		" ICMP ":        {Proto: "icmp"},
		"tcp/443":       {Proto: "tcp", From: 443, To: 443},
		"udp/1000-2000": {Proto: "udp", From: 1000, To: 2000},
		"tcp/1-65535":   {Proto: "tcp", From: 1, To: 65535},
	} {
		got, err := ParsePortToken(token)
		if err != nil || got != want {
			t.Errorf("ParsePortToken(%q) = %+v, %v; want %+v", token, got, err, want)
		}
	}
	for _, token := range []string{"tcp/0", "tcp/70000", "tcp/9-3", "http/80", "tcp", "tcp/", "udp/a", ""} {
		if _, err := ParsePortToken(token); err == nil {
			t.Errorf("ParsePortToken(%q) should fail", token)
		}
	}
	if got, _ := ParsePortToken("tcp/8000-8100"); got.String() != "tcp/8000-8100" || !got.Covers("tcp", 8050) || got.Covers("udp", 8050) || got.Covers("tcp", 8101) {
		t.Fatalf("range token covers the wrong ports: %+v", got)
	}
	if icmp, _ := ParsePortToken("icmp"); !icmp.Covers("icmp", 0) || icmp.Covers("tcp", 22) {
		t.Fatal("icmp covers only icmp")
	}
}

func TestValidateBuildSettings(t *testing.T) {
	a, b := uuid.NewString(), uuid.NewString()+":eth1"
	allow := func(from, to string, ports ...string) map[string]any {
		return map[string]any{"from": from, "to": to, "action": "allow", "ports": ports}
	}
	traffic := func(rules ...any) map[string]any {
		return map[string]any{"traffic": map[string]any{"rules": rules}}
	}

	valid := []map[string]any{
		nil,
		{"local_domain": "lab.example"},
		{"local_domain": ""},
		{"local_domain": " Home.Arpa "},
		{"unknown": map[string]any{"kept": true}},
		traffic(allow(a, b, "tcp/443", "udp/53"), allow(b, a, "any"), allow("internet", a, "tcp/25565"),
			map[string]any{"from": a, "to": "internet", "action": "block", "ports": []string{"any"}, "comment": "kids"}),
	}
	for _, settings := range valid {
		if err := validateBuildSettings(settings); err != nil {
			t.Errorf("valid settings %v refused: %v", settings, err)
		}
	}

	many := make([]any, 401)
	for i := range many {
		many[i] = allow(uuid.NewString(), b, "any")
	}
	invalid := map[string]map[string]any{
		"bad domain":        {"local_domain": "Bad_Domain"},
		"domain not string": {"local_domain": 5},
		"self pair":         traffic(allow(a, a, "any")),
		"duplicate pair":    traffic(allow(a, b, "tcp/22"), allow(a, b, "tcp/443")),
		"allow to internet": traffic(allow(a, "internet", "any")),
		"block between":     traffic(map[string]any{"from": a, "to": b, "action": "block", "ports": []string{"any"}}),
		"no ports":          traffic(allow(a, b)),
		"any not alone":     traffic(allow(a, b, "any", "tcp/22")),
		"bad port":          traffic(allow(a, b, "tcp/0")),
		"bad zone":          traffic(allow("lan", b, "any")),
		"internet to self":  traffic(allow("internet", "internet", "any")),
		"401 rules":         traffic(many...),
		"not an object":     {"traffic": "open"},
	}
	for name, settings := range invalid {
		err := validateBuildSettings(settings)
		if !errors.Is(err, ErrInvalidTopology) {
			t.Errorf("%s: want ErrInvalidTopology, got %v", name, err)
		}
	}
}

func TestReadNetworkSettings(t *testing.T) {
	if domain, traffic := ReadNetworkSettings(nil); domain != DefaultLocalDomain || traffic != nil {
		t.Fatalf("empty settings: %q %v", domain, traffic)
	}
	domain, traffic := ReadNetworkSettings([]byte(`{"local_domain":"lab.example","traffic":{}}`))
	if domain != "lab.example" || traffic == nil || traffic.Rules == nil {
		t.Fatalf("got %q %+v", domain, traffic)
	}
}
