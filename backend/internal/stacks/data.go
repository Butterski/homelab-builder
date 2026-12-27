package stacks

import (
	"strconv"
	"strings"
)

// Image tags were checked against Docker Hub and the projects' official
// compose files on 2026-12-27.
var services = []Service{
	{
		Name: "Plex", Category: "media", Image: "plexinc/pms-docker:1.43.6.11212-fa660d0cd", HomepageIcon: "plex.png", Stateful: true,
		Ports:   ports("32400 tcp web fixed"),
		Volumes: vols("plex_config:/config", "plex_transcode:/transcode", "./media:/data"),
		Env:     env("TZ={{tz}}", "PLEX_CLAIM={{secret:CLAIM}}", "ADVERTISE_IP=http://{{host_ip}}:32400/"),
		Check:   httpCheck(32400, "/identity"),
		Notes:   []string{"Set PLEX_CLAIM from https://plex.tv/claim right before the first start; a claim is valid for 4 minutes."},
	},
	{
		Name: "Jellyfin", Category: "media", Image: "jellyfin/jellyfin:12.4", HomepageIcon: "jellyfin.png", Stateful: true,
		Ports:   ports("8096 tcp web", "7359 udp discovery"),
		Volumes: vols("jellyfin_config:/config", "jellyfin_cache:/cache", "./media:/media:ro"),
		Env:     env("JELLYFIN_PublishedServerUrl={{url}}"),
		Check:   httpCheck(8096, "/health"),
	},
	{
		Name: "Sonarr", Category: "media", Image: "lscr.io/linuxserver/sonarr:4.0.20", HomepageIcon: "sonarr.png", Stateful: true,
		Ports:   ports("8989 tcp web"),
		Volumes: vols("sonarr_config:/config", "./media/tv:/tv", "./downloads:/downloads"),
		Env:     env("PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}"),
		Check:   httpCheck(8989, "/ping"),
	},
	{
		Name: "Radarr", Category: "media", Image: "lscr.io/linuxserver/radarr:7.1.2", HomepageIcon: "radarr.png", Stateful: true,
		Ports:   ports("7878 tcp web"),
		Volumes: vols("radarr_config:/config", "./media/movies:/movies", "./downloads:/downloads"),
		Env:     env("PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}"),
		Check:   httpCheck(7878, "/ping"),
	},
	{
		Name: "Prowlarr", Category: "media", Image: "lscr.io/linuxserver/prowlarr:3.2.1", HomepageIcon: "prowlarr.png", Stateful: true,
		Ports:   ports("9696 tcp web"),
		Volumes: vols("prowlarr_config:/config"),
		Env:     env("PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}"),
		Check:   httpCheck(9696, "/ping"),
	},
	{
		Name: "qBittorrent", Category: "media", Image: "lscr.io/linuxserver/qbittorrent:5.3.2", HomepageIcon: "qbittorrent.png", Stateful: true,
		Ports:   ports("8080 tcp web fixed", "6881 tcp torrent fixed", "6881 udp torrent fixed"),
		Volumes: vols("qbittorrent_config:/config", "./downloads:/downloads"),
		Env:     env("PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}", "WEBUI_PORT=8080", "TORRENTING_PORT=6881"),
		Check:   httpCheck(8080, "/"),
		Notes:   []string{"The first admin password is printed in the container log."},
	},
	{
		Name: "Portainer", Category: "management", Image: "portainer/portainer-ce:2.45.6", HomepageIcon: "portainer.png", Stateful: true,
		Ports:   ports("9443 tcp web tls"),
		Volumes: vols("/var/run/docker.sock:/var/run/docker.sock", "portainer_data:/data"),
		Check:   httpCheck(9443, "/api/system/status"),
		Notes:   []string{"Create the admin user within 5 minutes of the first start, or restart the container."},
	},
	{
		Name: "Nginx Proxy Manager", Aliases: []string{"NPM"}, Category: "networking", Image: "jc21/nginx-proxy-manager:2.17.1",
		HomepageIcon: "nginx-proxy-manager.png", Stateful: true, ReverseProxy: true,
		Ports:       ports("80 tcp http fixed", "443 tcp https fixed", "81 tcp web"),
		Volumes:     vols("npm_data:/data", "npm_letsencrypt:/etc/letsencrypt"),
		Env:         env("TZ={{tz}}"),
		Healthcheck: &Healthcheck{Test: []string{"CMD", "/usr/bin/check-health"}, Interval: "30s", Timeout: "5s", Retries: 3},
		Check:       httpCheck(81, "/api/"),
	},
	{
		Name: "Traefik", Category: "networking", Image: "traefik:v3.8.3", HomepageIcon: "traefik.png", Stateful: true, ReverseProxy: true,
		Ports: ports("80 tcp http fixed", "443 tcp https fixed", "8080 tcp web"),
		Command: strings.Fields("--providers.docker=true --providers.docker.exposedbydefault=false --entrypoints.web.address=:80 " +
			"--entrypoints.websecure.address=:443 --api.dashboard=true --api.insecure=true --ping=true --metrics.prometheus=true"),
		Volumes:     vols("/var/run/docker.sock:/var/run/docker.sock:ro", "traefik_letsencrypt:/letsencrypt"),
		Check:       httpCheck(8080, "/ping"),
		MetricsPath: "/metrics", MetricsPort: 8080,
		Notes: []string{"The dashboard on port 8080 has no login: keep that port off the Internet."},
	},
	{
		Name: "Grafana", Category: "monitoring", Image: "grafana/grafana:13.4.1", HomepageIcon: "grafana.png", Stateful: true,
		Ports:       ports("3000 tcp web"),
		Volumes:     vols("grafana_data:/var/lib/grafana"),
		Env:         env("GF_SECURITY_ADMIN_PASSWORD={{secret:ADMIN_PASSWORD}}", "GF_SERVER_ROOT_URL={{url}}"),
		Check:       httpCheck(3000, "/api/health"),
		MetricsPath: "/metrics",
	},
	{
		Name: "Prometheus", Category: "monitoring", Image: "prom/prometheus:v3.17.0", HomepageIcon: "prometheus.png", Stateful: true,
		Ports:       ports("9090 tcp web"),
		Command:     []string{"--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus"},
		Volumes:     vols("prometheus_data:/prometheus", "./prometheus.yml:/etc/prometheus/prometheus.yml:ro"),
		Check:       httpCheck(9090, "/-/healthy"),
		MetricsPath: "/metrics",
		ExtraFiles:  []string{"prometheus.yml"},
	},
	{
		Name: "Home Assistant", Aliases: []string{"HomeAssistant"}, ImageRepos: []string{"homeassistant/home-assistant"},
		Category: "home_automation", Image: "ghcr.io/home-assistant/home-assistant:2026.12.3", HomepageIcon: "home-assistant.png", Stateful: true,
		NetworkMode: "host",
		Ports:       ports("8123 tcp web fixed"),
		Volumes:     vols("./homeassistant:/config", "/run/dbus:/run/dbus:ro"),
		Env:         env("TZ={{tz}}"),
		Check:       httpCheck(8123, "/"),
	},
	{
		Name: "Nextcloud", Category: "storage", Image: "nextcloud:35.0.4-apache", HomepageIcon: "nextcloud.png", Stateful: true,
		Ports:   ports("80→8080 tcp web"),
		Volumes: vols("nextcloud_html:/var/www/html"),
		Env: env("MYSQL_HOST={{companion:db}}", "MYSQL_DATABASE=nextcloud", "MYSQL_USER=nextcloud", "MYSQL_PASSWORD={{secret:DB_PASSWORD}}",
			"REDIS_HOST={{companion:redis}}", "NEXTCLOUD_TRUSTED_DOMAINS={{fqdn}} {{host_ip}}"),
		Companions: []Companion{
			{
				Name: "db", Image: "mariadb:12.3.4", Before: true, Command: []string{"--transaction-isolation=READ-COMMITTED"},
				Env: env("MYSQL_ROOT_PASSWORD={{secret:DB_ROOT_PASSWORD}}", "MYSQL_PASSWORD={{secret:DB_PASSWORD}}", "MYSQL_DATABASE=nextcloud",
					"MYSQL_USER=nextcloud", "MARIADB_AUTO_UPGRADE=1"),
				Volumes: vols("nextcloud_db:/var/lib/mysql"),
			},
			{Name: "redis", Image: "redis:8.12.2-alpine", Before: true},
			{Name: "cron", Image: "nextcloud:35.0.4-apache", Entrypoint: []string{"/cron.sh"}, Volumes: vols("nextcloud_html:/var/www/html")},
		},
		Check: httpCheck(80, "/status.php"),
	},
	{
		Name: "Vaultwarden", Category: "management", Image: "vaultwarden/server:1.38.0", HomepageIcon: "vaultwarden.png", Stateful: true,
		Ports:   ports("80→8000 tcp web"),
		Volumes: vols("vaultwarden_data:/data"),
		Env:     env("DOMAIN={{url}}"),
		Check:   httpCheck(80, "/alive"),
		Notes:   []string{"The web vault works only over HTTPS: put it behind the reverse proxy and set DOMAIN to that https address."},
	},
	{
		Name: "Gitea", ImageRepos: []string{"gitea/gitea"}, Category: "management", Image: "docker.gitea.com/gitea:28.5.0", HomepageIcon: "gitea.png", Stateful: true,
		Ports:   ports("3000 tcp web", "22→2222 tcp ssh"),
		Volumes: vols("gitea_data:/data"),
		Env:     env("USER_UID=1000", "USER_GID=1000", "GITEA__security__SECRET_KEY={{secret:SECRET_KEY}}", "GITEA__server__ROOT_URL={{url}}"),
		Check:   httpCheck(3000, "/api/healthz"),
	},
	{
		Name: "Pi-hole", Aliases: []string{"Pihole"}, Category: "networking", Image: "pihole/pihole:2026.12.0", HomepageIcon: "pi-hole.png",
		Stateful: true, DNSServer: true,
		Ports:   ports("53 tcp dns fixed", "53 udp dns fixed", "80 tcp web"),
		Volumes: vols("pihole_etc:/etc/pihole"),
		Env:     env("TZ={{tz}}", "FTLCONF_webserver_api_password={{secret:WEB_PASSWORD}}", "FTLCONF_dns_listeningMode=ALL"),
		Check:   httpCheck(80, "/admin/"),
		Notes:   []string{"Port 53 must be free on the host; on Ubuntu, turn off the DNS stub of systemd-resolved first."},
	},
	{
		Name: "AdGuard Home", Aliases: []string{"AdGuard"}, Category: "networking", Image: "adguard/adguardhome:v1.0.3", HomepageIcon: "adguard-home.png",
		Stateful: true, DNSServer: true,
		Ports:   ports("53 tcp dns fixed", "53 udp dns fixed", "3000 tcp web"),
		Volumes: vols("adguard_work:/opt/adguardhome/work", "adguard_conf:/opt/adguardhome/conf"),
		Check:   httpCheck(3000, "/"),
		Notes:   []string{"Keep the admin interface on port 3000 in the setup wizard; port 53 must be free on the host."},
	},
	{
		Name: "Uptime Kuma", Category: "monitoring", Image: "louislam/uptime-kuma:2.5.13", HomepageIcon: "uptime-kuma.png", Stateful: true,
		Ports:   ports("3001 tcp web"),
		Volumes: vols("uptime_kuma_data:/app/data"),
		Check:   httpCheck(3001, "/"),
	},
	{
		Name: "Immich", Category: "media", Image: "ghcr.io/immich-app/immich-server:v4.0.1", HomepageIcon: "immich.png", Stateful: true,
		Ports:   ports("2283 tcp web"),
		Volumes: vols("./library:/data", "immich_cache:/cache", "/etc/localtime:/etc/localtime:ro"),
		Env: env("DB_HOSTNAME={{companion:database}}", "REDIS_HOSTNAME={{companion:redis}}", "DB_USERNAME=postgres",
			"DB_PASSWORD={{secret:DB_PASSWORD}}", "DB_DATABASE_NAME=immich", "IMMICH_MACHINE_LEARNING_URL=http://{{companion:machine-learning}}:3003"),
		Companions: []Companion{
			{Name: "machine-learning", Image: "ghcr.io/immich-app/immich-machine-learning:v4.0.1", Volumes: vols("immich_model_cache:/cache")},
			{Name: "redis", Image: "redis:8.12.2-alpine", Before: true},
			{
				Name: "database", Image: "ghcr.io/immich-app/postgres:19-vectorchord1.5.0", Before: true,
				Env: env("POSTGRES_PASSWORD={{secret:DB_PASSWORD}}", "POSTGRES_USER=postgres", "POSTGRES_DB=immich",
					"POSTGRES_INITDB_ARGS=--data-checksums"),
				Volumes: vols("immich_pgdata:/var/lib/postgresql/data"), ShmSize: "128mb",
			},
		},
		Check: httpCheck(2283, "/api/server/ping"),
		Notes: []string{"The database must not live on a network share."},
	},
	{
		Name: "Paperless-ngx", Aliases: []string{"Paperless"}, Category: "management", Image: "ghcr.io/paperless-ngx/paperless-ngx:3.6.3",
		HomepageIcon: "paperless-ngx.png", Stateful: true,
		Ports: ports("8000 tcp web"),
		Volumes: vols("paperless_data:/usr/src/paperless/data", "paperless_media:/usr/src/paperless/media",
			"./export:/usr/src/paperless/export", "./consume:/usr/src/paperless/consume"),
		Env: env("PAPERLESS_SECRET_KEY={{secret:SECRET_KEY}}", "PAPERLESS_REDIS=redis://{{companion:broker}}:6379", "PAPERLESS_DBENGINE=sqlite",
			"PAPERLESS_URL={{url}}", "PAPERLESS_TIME_ZONE={{tz}}", "PAPERLESS_ADMIN_USER=admin", "PAPERLESS_ADMIN_PASSWORD={{secret:ADMIN_PASSWORD}}"),
		Companions: []Companion{{Name: "broker", Image: "redis:8.12.2-alpine", Before: true, Volumes: vols("paperless_redis:/data")}},
		Check:      httpCheck(8000, "/"),
	},
	{
		Name: "Authentik", Category: "management", Image: "ghcr.io/goauthentik/server:2026.11.1", HomepageIcon: "authentik.png", Stateful: true,
		Command: []string{"server"},
		Ports:   ports("9000 tcp web", "9443 tcp https internal"),
		Volumes: vols("./authentik/data:/data", "./authentik/templates:/templates"),
		Env:     authentikEnv,
		ShmSize: "512mb",
		Companions: []Companion{
			{
				Name: "worker", Image: "ghcr.io/goauthentik/server:2026.11.1", Command: []string{"worker"}, Env: authentikEnv,
				Volumes: vols("./authentik/data:/data", "./authentik/templates:/templates", "./authentik/certs:/certs"), ShmSize: "512mb",
			},
			{
				Name: "postgresql", Image: "postgres:16.16-alpine", Before: true,
				Env:     env("POSTGRES_DB=authentik", "POSTGRES_USER=authentik", "POSTGRES_PASSWORD={{secret:DB_PASSWORD}}"),
				Volumes: vols("authentik_db:/var/lib/postgresql/data"),
			},
		},
		Check: httpCheck(9000, "/-/health/live/"),
		Notes: []string{"Open /if/flow/initial-setup/ to set the password of akadmin."},
	},
	{
		Name: "BookStack", Category: "management", Image: "lscr.io/linuxserver/bookstack:26.12.1", HomepageIcon: "bookstack.png", Stateful: true,
		Ports:   ports("80→6875 tcp web"),
		Volumes: vols("bookstack_config:/config"),
		Env: env("PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}", "APP_URL={{url}}", "APP_KEY={{secret:APP_KEY}}", "DB_HOST={{companion:db}}",
			"DB_PORT=3306", "DB_USERNAME=bookstack", "DB_PASSWORD={{secret:DB_PASSWORD}}", "DB_DATABASE=bookstack"),
		Companions: []Companion{{
			Name: "db", Image: "lscr.io/linuxserver/mariadb:11.8.10", Before: true,
			Env: env("MYSQL_ROOT_PASSWORD={{secret:DB_ROOT_PASSWORD}}", "MYSQL_DATABASE=bookstack", "MYSQL_USER=bookstack",
				"MYSQL_PASSWORD={{secret:DB_PASSWORD}}", "PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}"),
			Volumes: vols("bookstack_db:/config"),
		}},
		Check: httpCheck(80, "/status"),
		Notes: []string{
			"APP_KEY must be a Laravel key: docker run -it --rm --entrypoint /bin/bash lscr.io/linuxserver/bookstack:26.12.1 appkey",
			"The first login is admin@admin.com / password; change it at once.",
		},
	},
	{
		Name: "Frigate", Category: "home_automation", Image: "ghcr.io/blakeblackshear/frigate:0.18.4", HomepageIcon: "frigate.png", Stateful: true,
		Ports:   ports("8971 tcp web tls", "8554 tcp rtsp", "8555 tcp webrtc", "8555 udp webrtc"),
		Volumes: vols("./frigate/config:/config", "./frigate/media:/media/frigate", "/etc/localtime:/etc/localtime:ro"),
		Env:     env("FRIGATE_RTSP_PASSWORD={{secret:RTSP_PASSWORD}}"),
		ShmSize: "512mb",
		Check:   httpCheck(8971, "/"),
		Notes:   []string{"Add your cameras to frigate/config/config.yml; the admin password is printed in the log at the first start."},
	},
	{
		Name: "Homepage", Category: "management", Image: "ghcr.io/gethomepage/homepage:v2.11.0", HomepageIcon: "homepage.png",
		Ports:      ports("3000 tcp web"),
		Volumes:    vols("./homepage:/app/config"),
		Env:        env("HOMEPAGE_ALLOWED_HOSTS={{fqdn}}:{{port:web}},{{host_ip}}:{{port:web}}"),
		Check:      httpCheck(3000, "/api/healthcheck"),
		ExtraFiles: []string{"homepage/services.yaml"},
	},
	{
		Name: "Loki", Category: "monitoring", Image: "grafana/loki:3.7.11", HomepageIcon: "loki.png",
		Ports:       ports("3100 tcp api"),
		Command:     []string{"-config.file=/etc/loki/local-config.yaml"},
		Volumes:     vols("loki_data:/loki"),
		Check:       httpCheck(3100, "/ready"),
		MetricsPath: "/metrics", MetricsPort: 3100,
	},
	{
		Name: "Mealie", Category: "management", Image: "ghcr.io/mealie-recipes/mealie:v3.33.0", HomepageIcon: "mealie.png", Stateful: true,
		Ports:   ports("9000→9925 tcp web"),
		Volumes: vols("mealie_data:/app/data/"),
		Env:     env("BASE_URL={{url}}", "ALLOW_SIGNUP=false", "PUID={{puid}}", "PGID={{pgid}}", "TZ={{tz}}"),
		Check:   httpCheck(9000, "/api/app/about"),
	},
	{
		Name: "MinIO", ImageRepos: []string{"minio/minio"}, Category: "storage", Image: "pgsty/silo:RELEASE.2026-12-26T00-00-00Z",
		HomepageIcon: "minio.png", Stateful: true,
		Ports:   ports("9000 tcp api", "9001 tcp web"),
		Command: []string{"server", "/data", "--console-address", ":9001"},
		Volumes: vols("minio_data:/data"),
		Env:     env("MINIO_ROOT_USER=admin", "MINIO_ROOT_PASSWORD={{secret:ROOT_PASSWORD}}"),
		Check:   httpCheck(9000, "/minio/health/live"),
		Notes:   []string{"MinIO no longer publishes a community image; this is Silo, a community fork that keeps MinIO's commands."},
	},
	{
		Name: "Mosquitto", Category: "home_automation", Image: "eclipse-mosquitto:2.1.4-alpine", HomepageIcon: "mosquitto.png", Stateful: true,
		Ports:   ports("1883 tcp mqtt fixed", "9883 tcp web"),
		Volumes: vols("./mosquitto/config:/mosquitto/config", "mosquitto_data:/mosquitto/data", "mosquitto_log:/mosquitto/log"),
		Check:   &Check{Kind: "tcp", Port: 1883},
		Notes:   []string{"The default configuration lets anyone connect: add a password_file to mosquitto/config/mosquitto.conf."},
	},
	{
		Name: "Netdata", Category: "monitoring", Image: "netdata/netdata:v2.13.1", HomepageIcon: "netdata.png",
		NetworkMode: "host", Pid: "host",
		Ports: ports("19999 tcp web fixed"),
		Volumes: vols("netdata_config:/etc/netdata", "netdata_lib:/var/lib/netdata", "netdata_cache:/var/cache/netdata", "/:/host/root:ro",
			"/etc/passwd:/host/etc/passwd:ro", "/etc/group:/host/etc/group:ro", "/etc/localtime:/etc/localtime:ro", "/proc:/host/proc:ro",
			"/sys:/host/sys:ro", "/etc/os-release:/host/etc/os-release:ro", "/var/log:/host/var/log:ro", "/var/run/docker.sock:/var/run/docker.sock:ro"),
		CapAdd:      []string{"SYS_PTRACE", "SYS_ADMIN"},
		SecurityOpt: []string{"apparmor:unconfined"},
		Check:       httpCheck(19999, "/api/v1/info"),
		MetricsPath: "/api/v1/allmetrics?format=prometheus",
	},
	{
		Name: "Node-RED", Category: "home_automation", Image: "nodered/node-red:5.0.12", HomepageIcon: "node-red.png", Stateful: true,
		Ports:   ports("1880 tcp web"),
		Volumes: vols("nodered_data:/data"),
		Env:     env("TZ={{tz}}"),
		Check:   httpCheck(1880, "/"),
		Notes:   []string{"The editor has no login until adminAuth is set in /data/settings.js."},
	},
	{
		Name: "Ollama", Category: "management", Image: "ollama/ollama:0.40.26", HomepageIcon: "ollama.png",
		Ports:       ports("11434 tcp api"),
		Volumes:     vols("ollama_models:/root/.ollama"),
		Check:       &Check{Kind: "tcp", Port: 11434},
		MetricsPath: "/metrics", MetricsPort: 11434,
	},
	{
		Name: "Open WebUI", Category: "management", Image: "ghcr.io/open-webui/open-webui:v0.14.3", HomepageIcon: "open-webui.png", Stateful: true,
		Ports:   ports("8080→3000 tcp web"),
		Volumes: vols("open_webui_data:/app/backend/data"),
		Env:     env("WEBUI_SECRET_KEY={{secret:SECRET_KEY}}", "OLLAMA_BASE_URL={{find:Ollama}}"),
		Check:   httpCheck(8080, "/health"),
	},
	{
		Name: "Syncthing", Category: "storage", Image: "syncthing/syncthing:2.2.0", HomepageIcon: "syncthing.png", Stateful: true,
		NetworkMode: "host",
		Ports:       ports("8384 tcp web fixed", "22000 tcp sync fixed", "22000 udp sync fixed", "21027 udp discovery fixed"),
		Volumes:     vols("syncthing_data:/var/syncthing"),
		Env:         env("PUID={{puid}}", "PGID={{pgid}}"),
		Check:       httpCheck(8384, "/rest/noauth/health"),
		Notes:       []string{"Set a password for the web interface on the first visit; syncing is not a backup."},
	},
	{
		Name: "WireGuard Easy", Aliases: []string{"wg-easy"}, Category: "networking", Image: "ghcr.io/wg-easy/wg-easy:15.5.0",
		HomepageIcon: "wireguard.png", Stateful: true,
		Ports:   ports("51820 udp vpn fixed", "51821 tcp web"),
		Volumes: vols("wg_easy:/etc/wireguard", "/lib/modules:/lib/modules:ro"),
		Env:     env("INSECURE=true"),
		CapAdd:  []string{"NET_ADMIN", "SYS_MODULE"},
		Sysctls: [][2]string{{"net.ipv4.ip_forward", "1"}, {"net.ipv4.conf.all.src_valid_mark", "1"}},
		Check:   httpCheck(51821, "/"),
		Notes:   []string{"Forward UDP 51820 on the router to this host. INSECURE=true serves the web interface over plain HTTP, for your LAN only."},
	},
	{
		Name: "Gatus", ImageRepos: []string{"twin/gatus"}, Category: "monitoring", Image: "twinproduction/gatus:v5.38.0", HomepageIcon: "gatus.png",
		Ports:      ports("8080→8085 tcp web"),
		Volumes:    vols("./gatus:/config"),
		Check:      httpCheck(8080, "/"),
		ExtraFiles: []string{"gatus/config.yaml"},
	},
}

var authentikEnv = env("AUTHENTIK_SECRET_KEY={{secret:SECRET_KEY}}", "AUTHENTIK_POSTGRESQL__HOST={{companion:postgresql}}",
	"AUTHENTIK_POSTGRESQL__NAME=authentik", "AUTHENTIK_POSTGRESQL__USER=authentik", "AUTHENTIK_POSTGRESQL__PASSWORD={{secret:DB_PASSWORD}}")

func httpCheck(port int, path string) *Check { return &Check{Kind: "http", Port: port, Path: path} }

// ports reads "container[→host] proto purpose [tls|fixed|internal]...".
func ports(specs ...string) []Port {
	out := make([]Port, 0, len(specs))
	for _, spec := range specs {
		fields := strings.Fields(spec)
		if len(fields) < 3 {
			panic("stacks: bad port " + spec)
		}
		inside, outside, mapped := strings.Cut(fields[0], "→")
		// The purpose "web" is the browser UI.
		port := Port{Container: atoi(inside), Proto: fields[1], Purpose: fields[2], Web: fields[2] == "web"}
		port.Host = port.Container
		if mapped {
			port.Host = atoi(outside)
		}
		for _, flag := range fields[3:] {
			switch flag {
			case "tls":
				port.TLS = true
			case "fixed":
				port.Fixed = true
			case "internal":
				port.Internal = true
			default:
				panic("stacks: bad port flag " + spec)
			}
		}
		out = append(out, port)
	}
	return out
}

// vols reads "name:/target[:ro]", "./bind:/target[:ro]" or "/abs:/target[:ro]".
func vols(specs ...string) []Volume {
	out := make([]Volume, 0, len(specs))
	for _, spec := range specs {
		source, rest, ok := strings.Cut(spec, ":")
		if !ok {
			panic("stacks: bad volume " + spec)
		}
		volume := Volume{Target: rest}
		if target, found := strings.CutSuffix(rest, ":ro"); found {
			volume.Target, volume.ReadOnly = target, true
		}
		if strings.HasPrefix(source, "/") || strings.HasPrefix(source, ".") {
			volume.Bind = source
		} else {
			volume.Name = source
		}
		out = append(out, volume)
	}
	return out
}

func env(specs ...string) []Env {
	out := make([]Env, 0, len(specs))
	for _, spec := range specs {
		key, value, _ := strings.Cut(spec, "=")
		out = append(out, Env{Key: key, Value: value})
	}
	return out
}

func atoi(value string) int {
	n, err := strconv.Atoi(value)
	if err != nil {
		panic("stacks: bad number " + value)
	}
	return n
}
