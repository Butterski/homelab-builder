package services

import (
	"container/list"
	"encoding/hex"
	"fmt"
	"html"
	"image/color"
	"net/url"
	"regexp"
	"strings"
	"sync"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/preview"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// The site title and description of frontend/index.html; the backend serves
// them for every page that has no preview of its own.
const (
	siteTitle       = "HLBuilder | Plan your homelab before you buy it"
	siteDescription = "HLBuilder is an open-source visual planner for homelabs, LAN parties and game servers. Draw the network and get the IP plan, hardware sizing and config files."
	galleryTitle    = "Gallery · HLBuilder"
	galleryDesc     = "Homelab, LAN party and game server builds shared by HLBuilder users."
)

// typeColors copies the color of every TYPE_CONFIG entry of
// frontend/src/features/builder/components/hardware-node.tsx.
var typeColors = map[string]string{
	"router": "#a855f7", "switch": "#3b82f6", "server": "#f97316", "server_v2": "#f97316",
	"firewall": "#ef4444", "vps": "#38bdf8", "nas": "#22c55e", "pc": "#06b6d4",
	"minipc": "#0ea5e9", "sbc": "#84cc16", "access_point": "#eab308", "gpu": "#ec4899",
	"cpu": "#f59e0b", "hba": "#6366f1", "disk": "#6b7280", "ups": "#10b981",
	"pcie": "#8b5cf6", "pdu": "#f43f5e", "power_outlet": "#ef4444", "iot": "#ca8a04",
	"modem": "#2563eb", "rack": "#7c3aed", "console": "#d946ef", "lan_table": "#f59e0b",
	"device": "#14b8a6", "internet": "#0ea5e9",
}

const defaultTypeColor = "#64748b"

func hexColor(value string) color.RGBA {
	rgb, err := hex.DecodeString(strings.TrimPrefix(value, "#"))
	if err != nil || len(rgb) != 3 {
		return hexColor(defaultTypeColor)
	}
	return color.RGBA{rgb[0], rgb[1], rgb[2], 0xff}
}

type pngCacheEntry struct {
	key string
	png []byte
}

// pngCache is a small LRU of rendered previews.
type pngCache struct {
	mu    sync.Mutex
	max   int
	order *list.List
	items map[string]*list.Element
}

func newPNGCache(max int) *pngCache {
	return &pngCache{max: max, order: list.New(), items: map[string]*list.Element{}}
}

func (c *pngCache) get(key string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[key]
	if !ok {
		return nil, false
	}
	c.order.MoveToFront(el)
	return el.Value.(*pngCacheEntry).png, true
}

func (c *pngCache) put(key string, png []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[key]; ok {
		el.Value.(*pngCacheEntry).png = png
		c.order.MoveToFront(el)
		return
	}
	c.items[key] = c.order.PushFront(&pngCacheEntry{key: key, png: png})
	for c.order.Len() > c.max {
		last := c.order.Back()
		c.order.Remove(last)
		delete(c.items, last.Value.(*pngCacheEntry).key)
	}
}

type SharePreviewService struct {
	db        *gorm.DB
	builds    *BuildService
	publicURL string
	cache     *pngCache
}

func NewSharePreviewService(db *gorm.DB, builds *BuildService, publicAppURL string) *SharePreviewService {
	return &SharePreviewService{db: db, builds: builds, publicURL: strings.TrimRight(publicAppURL, "/"), cache: newPNGCache(256)}
}

// Origin is the browser-facing origin of the app: the configured public URL,
// else the one the request came in on.
func (s *SharePreviewService) Origin(forwardedProto, host string) string {
	if s.publicURL != "" {
		return s.publicURL
	}
	proto := forwardedProto
	if proto == "" {
		proto = "http"
	}
	return proto + "://" + host
}

func (s *SharePreviewService) render(key string, picture func() (preview.Picture, error)) ([]byte, error) {
	if png, ok := s.cache.get(key); ok {
		return png, nil
	}
	p, err := picture()
	if err != nil {
		return nil, err
	}
	png, err := preview.Render(p)
	if err != nil {
		return nil, err
	}
	s.cache.put(key, png)
	return png, nil
}

// SharedPNG is the preview of a shared build and its ETag.
// A cached preview costs one narrow read of the build's id and revision; the
// build is loaded only to draw it.
func (s *SharePreviewService) SharedPNG(token string) ([]byte, string, error) {
	var head struct {
		ID       uuid.UUID
		Revision uint64
	}
	if err := s.db.Model(&models.Build{}).Select("id", "revision").
		Where("share_token = ? AND is_shared = true", token).Take(&head).Error; err != nil {
		return nil, "", ErrBuildNotFound
	}
	if png, ok := s.cache.get(sharedPreviewKey(head.ID, head.Revision)); ok {
		return png, sharedPreviewETag(head.ID, head.Revision), nil
	}
	build, err := s.builds.GetByShareToken(token)
	if err != nil {
		return nil, "", ErrBuildNotFound
	}
	png, err := s.render(sharedPreviewKey(build.ID, build.Revision), func() (preview.Picture, error) {
		input, err := BuildToSyncInput(build)
		if err != nil {
			return preview.Picture{}, err
		}
		return pictureOf(build.Name, input), nil
	})
	if err != nil {
		return nil, "", err
	}
	return png, sharedPreviewETag(build.ID, build.Revision), nil
}

func sharedPreviewKey(id uuid.UUID, revision uint64) string {
	return fmt.Sprintf("shared:%s:%d", id, revision)
}

func sharedPreviewETag(id uuid.UUID, revision uint64) string {
	return fmt.Sprintf(`"shared-%s-%d"`, id, revision)
}

// GalleryPNG is the preview of an approved gallery entry and its ETag.
func (s *SharePreviewService) GalleryPNG(entryID uuid.UUID) ([]byte, string, error) {
	var entry models.GalleryEntry
	if err := s.db.Where("id = ? AND status = ?", entryID, GalleryStatusApproved).First(&entry).Error; err != nil {
		return nil, "", ErrGalleryNotFound
	}
	revision := entry.UpdatedAt.UnixNano()
	png, err := s.render(fmt.Sprintf("gallery:%s:%d", entry.ID, revision), func() (preview.Picture, error) {
		input, err := gallerySnapshot(&entry)
		if err != nil {
			return preview.Picture{}, err
		}
		return pictureOf(entry.Title, input), nil
	})
	if err != nil {
		return nil, "", err
	}
	return png, fmt.Sprintf(`"gallery-%s-%d"`, entry.ID, revision), nil
}

func previewSubtitle(input SyncGraphInput) string {
	devices, connections, guests := graphCounts(input)
	return fmt.Sprintf("%d devices · %d connections · %d services", devices, connections, guests)
}

// Neutral colours of a rack's elevation and its accessories.
const (
	previewRackFaceColor = "#1e293b"
	previewRackItemColor = "#94a3b8"
)

func previewColor(nodeType string) color.RGBA {
	c, ok := typeColors[nodeType]
	if !ok {
		c = defaultTypeColor
	}
	return hexColor(c)
}

// pictureOf lays a graph out as the canvas has it. A classic rack is its old
// card with the devices as cards in one column. A rack is drawn as its
// elevations (package rack), with each mounted device as a panel at its
// units, accessories as neutral boxes and vertical strips in their channels;
// racks come first, behind the other devices.
func pictureOf(title string, input SyncGraphInput) preview.Picture {
	p := preview.Picture{Title: title, Subtitle: previewSubtitle(input)}
	racks := make(map[string]NodeDTO)
	for _, n := range input.Nodes {
		if n.Type == "rack" {
			racks[n.ID] = n
		}
	}
	centres := make(map[string][2]float64, len(input.Nodes))
	var others []preview.Box
	for _, n := range input.Nodes {
		if n.Type != "rack" {
			continue
		}
		spec, faces := rackLayout(input.Nodes, n)
		w, h := rack.Box(spec, faces)
		p.Boxes = append(p.Boxes, preview.Box{X: n.X, Y: n.Y, W: w, H: h, Color: previewColor("rack")})
		centres[n.ID] = [2]float64{n.X + w/2, n.Y + h/2}
		if spec.Style == rack.StyleClassic {
			// The classic card: its devices are cards in one column, no faces.
			continue
		}
		for _, face := range faces {
			x := rack.EquipmentLeft(spec, faces, face)
			p.Boxes = append(p.Boxes, preview.Box{X: n.X + x, Y: n.Y + rack.BodyTop, W: rack.EquipmentWidth(spec.Width), H: float64(spec.Size * rack.UnitPx), Color: hexColor(previewRackFaceColor)})
		}
		for _, item := range spec.Items {
			r := rack.UnitsRect(spec, faces, item.Slot, item.Units, item.Face, item.Half)
			p.Boxes = append(p.Boxes, preview.Box{X: n.X + r.X, Y: n.Y + r.Y, W: r.Width, H: r.Height, Color: hexColor(previewRackItemColor)})
		}
	}
	for _, n := range input.Nodes {
		if n.Type == "rack" {
			continue
		}
		if n.ParentID != nil {
			if parent, ok := racks[*n.ParentID]; ok {
				spec, faces := rackLayout(input.Nodes, parent)
				m := rack.MountOf(n.Type, n.Details, spec.Style)
				if m.Slot == nil && spec.Style == rack.StyleClassic {
					row := rack.ClassicSlotOf(n.Details, n.Y)
					m.Slot = &row
				}
				r, placed := rack.MountRect(spec, faces, m)
				if !placed {
					centres[n.ID] = centres[parent.ID]
					continue
				}
				box := preview.Box{X: parent.X + r.X, Y: parent.Y + r.Y, W: r.Width, H: r.Height, Color: previewColor(n.Type)}
				p.Boxes = append(p.Boxes, box)
				centres[n.ID] = [2]float64{box.X + box.W/2, box.Y + box.H/2}
				continue
			}
		}
		box := preview.Box{X: n.X, Y: n.Y, W: 200, H: 80, Color: previewColor(n.Type)}
		others = append(others, box)
		centres[n.ID] = [2]float64{box.X + box.W/2, box.Y + box.H/2}
	}
	p.Boxes = append(p.Boxes, others...)
	for _, e := range input.Edges {
		if e.Type == "power" {
			continue
		}
		a, okA := centres[e.Source]
		b, okB := centres[e.Target]
		if okA && okB {
			p.Lines = append(p.Lines, preview.Line{X1: a[0], Y1: a[1], X2: b[0], Y2: b[1]})
		}
	}
	return p
}

var (
	sharedPathPattern       = regexp.MustCompile(`^/shared/([0-9a-f-]{36})/?$`)
	galleryEntryPathPattern = regexp.MustCompile(`^/gallery/([0-9a-f-]{36})/?$`)
	galleryPathPattern      = regexp.MustCompile(`^/gallery/?$`)
)

type pageMeta struct {
	title, description, image, url, robots string
}

// MetaFor is the <head> fragment of the page at originalURI: its title, its
// description and the tags link previews read.
func (s *SharePreviewService) MetaFor(originalURI, origin string) string {
	path := originalURI
	if u, err := url.Parse(originalURI); err == nil {
		path = u.Path
	}
	meta := pageMeta{title: siteTitle, description: siteDescription, image: origin + "/og-image.png", url: origin + path, robots: "noindex, nofollow"}
	if m := sharedPathPattern.FindStringSubmatch(path); m != nil {
		if build, err := s.builds.GetByShareToken(m[1]); err == nil {
			if input, err := BuildToSyncInput(build); err == nil {
				meta.title = build.Name + " · HLBuilder"
				meta.description = previewSubtitle(input) + " Planned with HLBuilder."
				meta.image = origin + "/api/shared/" + m[1] + "/preview.png"
			}
		}
	} else if m := galleryEntryPathPattern.FindStringSubmatch(path); m != nil {
		if id, err := uuid.Parse(m[1]); err == nil {
			var entry models.GalleryEntry
			if err := s.db.Where("id = ? AND status = ?", id, GalleryStatusApproved).First(&entry).Error; err == nil {
				if input, err := gallerySnapshot(&entry); err == nil {
					meta.title = entry.Title + " · HLBuilder gallery"
					meta.description = previewSubtitle(input)
					if d := []rune(entry.Description); len(d) > 0 {
						meta.description = string(d[:min(len(d), 200)])
					}
					meta.image = origin + "/api/gallery/" + entry.ID.String() + "/preview.png"
					meta.robots = "index, follow"
				}
			}
		}
	} else if galleryPathPattern.MatchString(path) {
		meta.title, meta.description, meta.robots = galleryTitle, galleryDesc, "index, follow"
	}
	return meta.html()
}

func (m pageMeta) html() string {
	e := html.EscapeString
	var b strings.Builder
	fmt.Fprintf(&b, "<title>%s</title>\n", e(m.title))
	named := func(name, value string) { fmt.Fprintf(&b, "<meta name=\"%s\" content=\"%s\" />\n", name, e(value)) }
	property := func(name, value string) {
		fmt.Fprintf(&b, "<meta property=\"%s\" content=\"%s\" />\n", name, e(value))
	}
	named("description", m.description)
	named("robots", m.robots)
	property("og:type", "website")
	property("og:title", m.title)
	property("og:description", m.description)
	property("og:image", m.image)
	property("og:image:width", "1200")
	property("og:image:height", "630")
	property("og:url", m.url)
	property("og:site_name", "HLBuilder")
	named("twitter:card", "summary_large_image")
	named("twitter:title", m.title)
	named("twitter:description", m.description)
	named("twitter:image", m.image)
	return b.String()
}
