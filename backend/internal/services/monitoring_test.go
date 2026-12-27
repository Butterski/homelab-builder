package services

import (
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func monitoringBuild(extra ...models.VirtualMachine) *models.Build {
	router := testHost("Router", "router", "192.168.1.1")
	guests := append([]models.VirtualMachine{
		testGuest("Jellyfin", "container", nil),
		testGuest("Grafana", "container", nil),
		testGuest("Pi-hole", "container", nil),
	}, extra...)
	nas := testHost("NAS", "nas", "192.168.1.100", guests...)
	return &models.Build{Name: "Lab", Revision: 2, Nodes: []models.Node{router, nas}}
}

func monitoringFile(t *testing.T, bundle *ConfigBundle, path string) string {
	t.Helper()
	for _, file := range bundle.Monitoring {
		if file.Path == path {
			return file.Content
		}
	}
	t.Fatalf("no %s in %+v", path, bundle.Monitoring)
	return ""
}

func TestMonitoringFiles(t *testing.T) {
	bundle := configBundle(monitoringBuild(), nil)

	prometheus := monitoringFile(t, bundle, "monitoring/prometheus.yml")
	for _, want := range []string{
		"  - job_name: node\n    static_configs:\n      - targets: [\"192.168.1.100:9100\"]\n        labels:\n          host: nas\n",
		"  - job_name: grafana\n    metrics_path: /metrics\n    static_configs:\n      - targets: [\"192.168.1.100:3000\"]\n",
	} {
		if !strings.Contains(prometheus, want) {
			t.Errorf("prometheus.yml lacks %q:\n%s", want, prometheus)
		}
	}

	gatus := monitoringFile(t, bundle, "monitoring/gatus.yaml")
	for _, want := range []string{
		"url: \"http://192.168.1.100:8096/health\"",
		"group: dns\n    url: 192.168.1.100\n",
		"query-name: router.home.arpa",
		"url: \"icmp://192.168.1.1\"",
	} {
		if !strings.Contains(gatus, want) {
			t.Errorf("gatus.yaml lacks %q:\n%s", want, gatus)
		}
	}

	homepage := monitoringFile(t, bundle, "dashboard/services.yaml")
	if !strings.Contains(homepage, "- Media:\n    - Jellyfin:\n        icon: jellyfin.png\n        href: \"http://jellyfin.home.arpa:8096/\"\n") {
		t.Errorf("services.yaml lacks Jellyfin in Media:\n%s", homepage)
	}
	if !strings.Contains(homepage, "- Network:") || !strings.Contains(homepage, "ping: 192.168.1.1") {
		t.Errorf("services.yaml lacks the router:\n%s", homepage)
	}
	if len(bundle.Deployment) != 1 || len(bundle.Deployment[0].Extra) != 0 {
		t.Fatalf("a host without Prometheus gets no extra file: %+v", bundle.Deployment)
	}
}

func TestMonitoringFiles_ExtraFileInStackFolder(t *testing.T) {
	bundle := configBundle(monitoringBuild(testGuest("Prometheus", "container", nil)), nil)
	extra := bundle.Deployment[0].Extra
	if len(extra) != 1 || extra[0].Path != "prometheus.yml" || extra[0].Content != monitoringFile(t, bundle, "monitoring/prometheus.yml") {
		t.Fatalf("extra = %+v", extra)
	}

	bundle = configBundle(monitoringBuild(testGuest("Prometheus", "container", nil), testGuest("Prometheus", "container", nil)), nil)
	dep := bundle.Deployment[0]
	if len(dep.Extra) != 2 || dep.Extra[0].Path != "prometheus.yml" || dep.Extra[1].Path != "prometheus-2/prometheus.yml" {
		t.Fatalf("second Prometheus extra = %+v", dep.Extra)
	}
	if !strings.Contains(dep.Compose, "./prometheus-2/prometheus.yml:/etc/prometheus/prometheus.yml:ro") {
		t.Fatalf("compose does not mount the second file there:\n%s", dep.Compose)
	}
}

func TestPublishedPortFor(t *testing.T) {
	published := map[string][]PublishedPort{"g": {{Proto: "tcp", Container: 80, Host: 8080}, {Proto: "tcp", Container: 53, Host: 0, Dropped: true}}}
	if got := publishedPortFor("g", 80, published, true); got != 8080 {
		t.Errorf("published port = %d", got)
	}
	if got := publishedPortFor("g", 53, published, true); got != 0 {
		t.Errorf("dropped port = %d", got)
	}
	if got := publishedPortFor("g", 80, published, false); got != 80 {
		t.Errorf("own address port = %d", got)
	}
}

func TestMonitoringFiles_UniqueGatusNamesAndOneNetworkGroup(t *testing.T) {
	build := monitoringBuild()
	other := testHost("Server", "server", "192.168.1.101", testGuest("jellyfin", "container", nil))
	build.Nodes = append(build.Nodes, other, testHost("NAS", "server", "192.168.1.102"))
	bundle := configBundle(build, nil)

	gatus := monitoringFile(t, bundle, "monitoring/gatus.yaml")
	for _, want := range []string{`name: "Jellyfin (NAS)"`, `name: "jellyfin (Server)"`, `name: "NAS (192.168.1.100)"`, `name: "NAS (192.168.1.102)"`} {
		if !strings.Contains(gatus, want) {
			t.Errorf("gatus.yaml lacks %q:\n%s", want, gatus)
		}
	}
	endpoints := []gatusEndpoint{{name: "A", host: "h"}, {name: "a", host: "h"}}
	uniqueGatusNames(endpoints)
	if endpoints[0].name != "A (h)" || endpoints[1].name != "a (h)-2" {
		t.Errorf("same name and host: %+v", endpoints)
	}

	bundle = configBundle(monitoringBuild(testGuest("Nginx Proxy Manager", "container", nil)), nil)
	homepage := monitoringFile(t, bundle, "dashboard/services.yaml")
	if strings.Count(homepage, "- Network:") != 1 || !strings.Contains(homepage, "ping: 192.168.1.1") || !strings.Contains(homepage, "Nginx Proxy Manager") {
		t.Errorf("services.yaml must have one Network group with the router and the proxy:\n%s", homepage)
	}
}
