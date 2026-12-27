// Package stacks is the service registry: the container image, ports,
// volumes, environment and companions of every service in the library.
package stacks

import (
	"sort"
	"strings"
)

type Port struct {
	Container int    // port inside the container; for a VM/LXC running the service natively, the port it listens on
	Host      int    // host port published by default
	Proto     string // "tcp" | "udp"
	Purpose   string // "web", "dns", "mqtt", "api", "ssh", "sync", "discovery", "vpn", "rtsp", "webrtc", "torrent", "http", "https"
	Web       bool   // the browser UI; at most one per service
	TLS       bool   // the web port speaks HTTPS
	Fixed     bool   // clients expect this exact host port: never remapped
	Internal  bool   // not published on the host
}

type Volume struct {
	Name     string // named volume ("jellyfin_config"); empty for a bind
	Bind     string // bind source: "./config" (relative to the stack folder) or an absolute host path
	Target   string
	ReadOnly bool
}

type Env struct{ Key, Value string } // Value may hold {{...}} templates

type Healthcheck struct {
	Test     []string
	Interval string
	Timeout  string
	Retries  int
}

// Check is what monitors probe.
type Check struct {
	Kind string // "http" | "tcp"
	Port int    // container port
	Path string // http only, "/" when empty
}

type Companion struct {
	Name, Image string // Name is local to the service: "db", "redis", "cron"
	Before      bool   // the main service waits for it (depends_on)
	Command     []string
	Entrypoint  []string
	Env         []Env
	Volumes     []Volume
	ShmSize     string
	Healthcheck *Healthcheck
}

type Service struct {
	Name         string   // exactly the catalog name
	Aliases      []string // other names a guest may carry
	ImageRepos   []string // repositories that identify it in an imported compose file
	Category     string
	Image        string // repository:exact-version
	Command      []string
	Ports        []Port
	Volumes      []Volume
	Env          []Env
	Companions   []Companion
	CapAdd       []string
	SecurityOpt  []string
	Sysctls      [][2]string // ordered
	ShmSize      string
	NetworkMode  string // "" | "host"
	Pid          string // "" | "host"
	Healthcheck  *Healthcheck
	Check        *Check // nil: monitors use ICMP on the address only
	MetricsPath  string // Prometheus path; "" = none
	MetricsPort  int    // container port of MetricsPath; 0 = the web port
	Stateful     bool
	DNSServer    bool
	ReverseProxy bool
	HomepageIcon string
	Notes        []string
	ExtraFiles   []string // files HLBuilder writes into the stack folder
}

// WebPort is the browser port of a service, if it has one.
func (s *Service) WebPort() (Port, bool) {
	for _, port := range s.Ports {
		if port.Web {
			return port, true
		}
	}
	return Port{}, false
}

var (
	byName  = map[string]int{}
	byRepo  = map[string]int{}
	ordered []Service
)

func init() {
	ordered = append([]Service(nil), services...)
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].Name < ordered[j].Name })
	for i := range ordered {
		service := &ordered[i]
		byName[strings.ToLower(service.Name)] = i
		for _, alias := range service.Aliases {
			byName[strings.ToLower(alias)] = i
		}
		byRepo[repository(service.Image)] = i
		for _, repo := range service.ImageRepos {
			byRepo[repository(repo)] = i
		}
	}
}

// Lookup finds a service by its name or an alias, trimmed and case-insensitive.
func Lookup(name string) (*Service, bool) {
	i, ok := byName[strings.ToLower(strings.TrimSpace(name))]
	if !ok {
		return nil, false
	}
	return &ordered[i], true
}

// ByImage finds the service an image reference runs, whatever its registry,
// tag or digest.
func ByImage(image string) (*Service, bool) {
	i, ok := byRepo[repository(image)]
	if !ok {
		return nil, false
	}
	return &ordered[i], true
}

// All lists every service, sorted by name.
func All() []Service {
	return append([]Service(nil), ordered...)
}

// repository reduces an image reference to its repository path: no digest,
// tag, registry host or library/ prefix; lower case.
func repository(image string) string {
	ref := strings.ToLower(expandDefaults(strings.TrimSpace(image)))
	if at := strings.Index(ref, "@"); at >= 0 {
		ref = ref[:at]
	}
	if colon := strings.LastIndex(ref, ":"); colon > strings.LastIndex(ref, "/") {
		ref = ref[:colon]
	}
	if first, rest, found := strings.Cut(ref, "/"); found && (strings.ContainsAny(first, ".:") || first == "localhost") {
		ref = rest
	}
	return strings.TrimPrefix(ref, "library/")
}

// expandDefaults replaces each ${VAR:-default} and ${VAR-default} with its
// default and drops a bare ${VAR}, as Compose does with the variable unset.
func expandDefaults(ref string) string {
	var out strings.Builder
	for {
		start := strings.Index(ref, "${")
		if start < 0 {
			break
		}
		end := strings.Index(ref[start:], "}")
		if end < 0 {
			break
		}
		out.WriteString(ref[:start])
		inner := ref[start+2 : start+end]
		if i := strings.Index(inner, "-"); i >= 0 {
			out.WriteString(inner[i+1:])
		}
		ref = ref[start+end+1:]
	}
	out.WriteString(ref)
	return out.String()
}
