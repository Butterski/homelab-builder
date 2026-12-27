package services

import (
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func renderFirstHost(build *models.Build, plan *AddressPlan) (string, string) {
	labels := buildLabels(build)
	deployments := PlanDeployments(build, plan, labels)
	return renderHostCompose(build, deployments[0], labels, publishedPortsByGuest(deployments), "home.arpa", "Europe/Berlin")
}

func TestRenderHostCompose_JellyfinAndNextcloud(t *testing.T) {
	build := &models.Build{Name: "Lab", Revision: 3, Nodes: []models.Node{
		testHost("NAS", "nas", "192.168.1.100", testGuest("Jellyfin", "container", nil), testGuest("Nextcloud", "container", nil)),
	}}
	compose, env := renderFirstHost(build, nil)
	wantCompose := `# NAS (192.168.1.100): containers of the HLBuilder project "Lab", revision 3.
# Copy this folder to /opt/hlbuilder/nas on the host, fill in .env, then run: docker compose up -d
name: nas
services:
  # Jellyfin (Jellyfin)
  jellyfin:
    image: jellyfin/jellyfin:12.4
    container_name: jellyfin
    restart: unless-stopped
    ports:
      - "8096:8096"
      - "7359:7359/udp"
    volumes:
      - jellyfin_config:/config
      - jellyfin_cache:/cache
      - ./media:/media:ro
    environment:
      JELLYFIN_PublishedServerUrl: "http://jellyfin.home.arpa:8096"
  # Nextcloud (Nextcloud)
  nextcloud:
    image: nextcloud:35.0.4-apache
    container_name: nextcloud
    restart: unless-stopped
    depends_on: [nextcloud-db, nextcloud-redis]
    ports:
      - "8080:80"
    volumes:
      - nextcloud_html:/var/www/html
    environment:
      MYSQL_HOST: nextcloud-db
      MYSQL_DATABASE: nextcloud
      MYSQL_USER: nextcloud
      MYSQL_PASSWORD: ${NEXTCLOUD_DB_PASSWORD}
      REDIS_HOST: nextcloud-redis
      NEXTCLOUD_TRUSTED_DOMAINS: "nextcloud.home.arpa 192.168.1.100"
  nextcloud-db:
    image: mariadb:12.3.4
    container_name: nextcloud-db
    restart: unless-stopped
    command: ["--transaction-isolation=READ-COMMITTED"]
    volumes:
      - nextcloud_db:/var/lib/mysql
    environment:
      MYSQL_ROOT_PASSWORD: ${NEXTCLOUD_DB_ROOT_PASSWORD}
      MYSQL_PASSWORD: ${NEXTCLOUD_DB_PASSWORD}
      MYSQL_DATABASE: nextcloud
      MYSQL_USER: nextcloud
      MARIADB_AUTO_UPGRADE: "1"
  nextcloud-redis:
    image: redis:8.12.2-alpine
    container_name: nextcloud-redis
    restart: unless-stopped
  nextcloud-cron:
    image: nextcloud:35.0.4-apache
    container_name: nextcloud-cron
    restart: unless-stopped
    entrypoint: [/cron.sh]
    volumes:
      - nextcloud_html:/var/www/html
volumes:
  jellyfin_cache:
  jellyfin_config:
  nextcloud_db:
  nextcloud_html:
`
	if compose != wantCompose {
		t.Errorf("compose:\n%s\nwant:\n%s", compose, wantCompose)
	}
	wantEnv := `# .env for NAS (192.168.1.100). Copy it to .env beside docker-compose.yml.
# Give every empty value a long random string, for example: openssl rand -hex 24
TZ=Europe/Berlin
PUID=1000
PGID=1000
# Nextcloud
NEXTCLOUD_DB_PASSWORD=
NEXTCLOUD_DB_ROOT_PASSWORD=
`
	if env != wantEnv {
		t.Errorf(".env:\n%s\nwant:\n%s", env, wantEnv)
	}
}

func TestRenderHostCompose_DroppedPortAndHostNetwork(t *testing.T) {
	build := &models.Build{Name: "Lab", Nodes: []models.Node{testHost("NAS", "nas", "",
		testGuest("AdGuard Home", "container", nil), testGuest("Home Assistant", "container", nil), testGuest("Pi-hole", "container", nil),
	)}}
	compose, _ := renderFirstHost(build, nil)
	for _, want := range []string{
		"      # - \"53:53/udp\"  left out: AdGuard Home already publishes it on this host\n",
		"  home-assistant:\n    image: ghcr.io/home-assistant/home-assistant:2026.12.3\n    container_name: home-assistant\n" +
			"    restart: unless-stopped\n    network_mode: host\n    volumes:\n",
		"# NAS (no address)",
	} {
		if !strings.Contains(compose, want) {
			t.Errorf("compose lacks %q:\n%s", want, compose)
		}
	}
	// AdGuard Home comes first by name, so Pi-hole's port 53 is the one left out.
	section := compose[strings.Index(compose, "  home-assistant:"):strings.Index(compose, "  # Pi-hole")]
	if strings.Contains(section, "ports:") {
		t.Fatalf("a host-network service publishes no ports:\n%s", section)
	}
}

func TestRenderHostCompose_Macvlan(t *testing.T) {
	guest := testGuest("Jellyfin", "container", map[string]any{"container_network": "macvlan"})
	guest.IP, guest.MacAddress = "192.168.1.60", "02:42:c0:a8:01:3c"
	host := testHost("NAS", "nas", "192.168.1.100", guest)
	network := "net-1"
	plan := &AddressPlan{
		Networks: []AddressNetwork{{ID: network, Subnet: "192.168.1.0/24", Gateway: "192.168.1.1"}},
		Entries:  []AddressEntry{{ID: host.ID.String(), Kind: "node", NetworkID: &network, IP: host.IP}},
	}
	build := &models.Build{Name: "Lab", Nodes: []models.Node{host}}
	compose, env := renderFirstHost(build, plan)
	for _, want := range []string{
		"    networks:\n      default: {}\n      lan: {ipv4_address: 192.168.1.60, mac_address: \"02:42:c0:a8:01:3c\"}\n",
		"networks:\n  lan:\n    driver: macvlan\n    driver_opts:\n      parent: ${LAN_INTERFACE}\n    ipam:\n      config:\n" +
			"        - subnet: 192.168.1.0/24\n          gateway: 192.168.1.1\n",
		`JELLYFIN_PublishedServerUrl: "http://jellyfin.home.arpa:8096"`,
	} {
		if !strings.Contains(compose, want) {
			t.Errorf("compose lacks %q:\n%s", want, compose)
		}
	}
	if strings.Contains(compose, "ports:") {
		t.Fatalf("a macvlan guest publishes no ports:\n%s", compose)
	}
	if !strings.Contains(env, "LAN_INTERFACE=eth0\n") {
		t.Fatalf(".env lacks the LAN interface:\n%s", env)
	}

	// Without an address plan the own address is skipped, with a note.
	compose, _ = renderFirstHost(build, nil)
	if strings.Contains(compose, "driver: macvlan") || !strings.Contains(compose, "# Jellyfin: own address skipped: the address plan could not be calculated\n") {
		t.Fatalf("compose without a plan:\n%s", compose)
	}
}

func TestRenderHostCompose_UnresolvedTemplate(t *testing.T) {
	build := &models.Build{Name: "Lab", Nodes: []models.Node{testHost("NAS", "nas", "", testGuest("Open WebUI", "container", nil))}}
	compose, env := renderFirstHost(build, nil)
	if !strings.Contains(compose, "      # OLLAMA_BASE_URL left out: no Ollama is planned\n") || !strings.Contains(env, "OPEN_WEBUI_SECRET_KEY=\n") {
		t.Fatalf("compose:\n%s\nenv:\n%s", compose, env)
	}
}
