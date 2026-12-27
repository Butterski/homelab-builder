package stacks

import (
	"regexp"
	"strings"
	"testing"
)

// An exact version: a dotted number, or MinIO-style dated release.
var exactTag = regexp.MustCompile(`\d+\.\d+|^RELEASE\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$`)

var template = regexp.MustCompile(`\{\{([^}]*)\}\}`)

func tagOf(image string) string {
	slash := strings.LastIndex(image, "/")
	if colon := strings.LastIndex(image, ":"); colon > slash {
		return image[colon+1:]
	}
	return ""
}

func TestImagesArePinnedToExactVersions(t *testing.T) {
	for _, service := range All() {
		images := []string{service.Image}
		for _, companion := range service.Companions {
			images = append(images, companion.Image)
		}
		for _, image := range images {
			if tag := tagOf(image); !exactTag.MatchString(tag) {
				t.Errorf("%s: image %q has no exact version tag", service.Name, image)
			}
		}
	}
	for _, tag := range []string{"latest", "stable", "release", "main", "16-alpine"} {
		if exactTag.MatchString(tag) {
			t.Errorf("tag %q passes as exact", tag)
		}
	}
}

func TestServiceShape(t *testing.T) {
	if got := len(All()); got != 35 {
		t.Fatalf("registry holds %d services, want 35", got)
	}
	known := map[string]bool{"tz": true, "puid": true, "pgid": true, "fqdn": true, "url": true, "port:web": true, "host_ip": true}
	for _, service := range All() {
		web := 0
		for _, port := range service.Ports {
			if port.Web {
				web++
			}
		}
		if web > 1 {
			t.Errorf("%s has %d web ports", service.Name, web)
		}
		companions := map[string]bool{}
		for _, companion := range service.Companions {
			if companions[companion.Name] {
				t.Errorf("%s: companion %s twice", service.Name, companion.Name)
			}
			companions[companion.Name] = true
		}
		values := []string{}
		for _, e := range service.Env {
			values = append(values, e.Value)
		}
		values = append(values, service.Command...)
		for _, companion := range service.Companions {
			for _, e := range companion.Env {
				values = append(values, e.Value)
			}
			values = append(values, companion.Command...)
		}
		for _, value := range values {
			for _, match := range template.FindAllStringSubmatch(value, -1) {
				name := match[1]
				kind, arg, _ := strings.Cut(name, ":")
				ok := known[name]
				switch kind {
				case "secret":
					ok = regexp.MustCompile(`^[A-Z0-9_]+$`).MatchString(arg)
				case "companion":
					ok = companions[arg]
				case "find":
					_, ok = Lookup(arg)
				}
				if !ok {
					t.Errorf("%s: unknown template {{%s}}", service.Name, name)
				}
			}
		}
	}
}

func TestLookup(t *testing.T) {
	if s, ok := Lookup("  jellyFIN "); !ok || s.Name != "Jellyfin" {
		t.Fatalf("Lookup is not case-insensitive: %v %v", s, ok)
	}
	if s, ok := Lookup("pihole"); !ok || s.Name != "Pi-hole" {
		t.Fatalf("alias not found: %v %v", s, ok)
	}
	if _, ok := Lookup("My App"); ok {
		t.Fatal("unknown name found")
	}
}

func TestByImage(t *testing.T) {
	cases := map[string]string{
		"ghcr.io/immich-app/immich-server:v1.2@sha256:ab":                            "Immich",
		"jellyfin/jellyfin:10.8":                                                     "Jellyfin",
		"docker.io/library/nextcloud:29":                                             "Nextcloud",
		"homeassistant/home-assistant":                                               "Home Assistant",
		"localhost:5000/gitea/gitea:1.2":                                             "Gitea",
		"ghcr.io/immich-app/immich-server:${IMMICH_VERSION:-release}":                "Immich",
		"${AUTHENTIK_IMAGE:-ghcr.io/goauthentik/server}:${AUTHENTIK_TAG:-2025.10.1}": "Authentik",
		"jellyfin/jellyfin:${TAG-latest}":                                            "Jellyfin",
		"jellyfin/jellyfin:${TAG}":                                                   "Jellyfin",
	}
	for image, want := range cases {
		if s, ok := ByImage(image); !ok || s.Name != want {
			t.Errorf("ByImage(%q) = %v, want %s", image, s, want)
		}
	}
	if _, ok := ByImage("example/unknown:1.0"); ok {
		t.Error("unknown image matched")
	}
}
