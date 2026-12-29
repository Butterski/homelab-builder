package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/inventory"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/rack"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

var (
	ErrGalleryInput    = errors.New("gallery input")
	ErrGalleryNotFound = errors.New("gallery entry not found")
)

const (
	GalleryStatusPending  = "pending"
	GalleryStatusApproved = "approved"
	GalleryStatusRejected = "rejected"

	galleryPageSize    = 24
	galleryMaxPageSize = 48
)

type GallerySubmitInput struct {
	Title       string `json:"title"`
	Description string `json:"description"`
}

// GalleryPublicEntry is an entry as anyone may read it. The build it came from
// and the moderator's note stay with the owner and the admins.
type GalleryPublicEntry struct {
	ID          uuid.UUID  `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Kind        string     `json:"kind"`
	Devices     int        `json:"devices"`
	Connections int        `json:"connections"`
	Guests      int        `json:"guests"`
	Status      string     `json:"status"`
	ReviewedAt  *time.Time `json:"reviewed_at,omitempty"`
	Forks       int        `json:"forks"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

func publicGalleryEntry(e *models.GalleryEntry) GalleryPublicEntry {
	return GalleryPublicEntry{
		ID: e.ID, Title: e.Title, Description: e.Description, Kind: e.Kind,
		Devices: e.Devices, Connections: e.Connections, Guests: e.Guests,
		Status: e.Status, ReviewedAt: e.ReviewedAt, Forks: e.Forks,
		CreatedAt: e.CreatedAt, UpdatedAt: e.UpdatedAt,
	}
}

// GalleryDiagram is enough of an entry's diagram to draw a thumbnail.
type GalleryDiagram struct {
	Nodes []GalleryNode `json:"nodes"`
	Edges []GalleryEdge `json:"edges"`
}

// GalleryCard is a published entry as the gallery lists it.
type GalleryCard struct {
	GalleryPublicEntry
	GalleryDiagram
}

// GalleryReviewCard is an entry as the admins' review queue lists it.
type GalleryReviewCard struct {
	models.GalleryEntry
	GalleryDiagram
}

type GalleryNode struct {
	ID       string  `json:"id"`
	Type     string  `json:"type"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	ParentID *string `json:"parent_id,omitempty"`
	// Rack is set on racks and Mount on the devices mounted in one, so the
	// thumbnail draws a rack as an elevation with its panels.
	Rack  *GalleryRack  `json:"rack,omitempty"`
	Mount *GalleryMount `json:"mount,omitempty"`
}

type GalleryRack struct {
	Size  int      `json:"size"`
	Width int      `json:"width"`
	Faces []string `json:"faces"`
	Style string   `json:"style"` // elevation | classic
}

// GalleryMount is where a device sits: Slot is the top unit row from the top
// (null while unplaced); Half and Side are null when unset.
type GalleryMount struct {
	Slot  *int    `json:"slot"`
	Units int     `json:"units"`
	Face  string  `json:"face"`
	Half  *string `json:"half"`
	Side  *string `json:"side"`
}

func derefID(id *string) string {
	if id == nil {
		return ""
	}
	return *id
}

func optionalString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

type GalleryEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
	Type   string `json:"type"`
}

// GalleryView is an entry with its snapshot as a read-only build: the public
// view of a published entry, or the admins' view of an entry in any status.
type GalleryView[E GalleryPublicEntry | models.GalleryEntry] struct {
	Entry E             `json:"entry"`
	Build *models.Build `json:"build"`
}

type GalleryService struct {
	db     *gorm.DB
	builds *BuildService
	ip     *IPService
}

func NewGalleryService(db *gorm.DB, builds *BuildService, ip *IPService) *GalleryService {
	return &GalleryService{db: db, builds: builds, ip: ip}
}

func galleryInputError(reason string) error {
	return fmt.Errorf("%w: %s", ErrGalleryInput, reason)
}

// GalleryInputReason is the message of an ErrGalleryInput error, for the user.
func GalleryInputReason(err error) string {
	return strings.TrimPrefix(err.Error(), ErrGalleryInput.Error()+": ")
}

// validGalleryText holds min to max characters of valid UTF-8 without control
// characters or Unicode line breaks; multiline text may hold newlines.
func validGalleryText(s string, min, max int, multiline bool) bool {
	n := utf8.RuneCountInString(s)
	if n < min || n > max || !utf8.ValidString(s) {
		return false
	}
	for _, r := range s {
		if r == '\n' && multiline {
			continue
		}
		if unicode.IsControl(r) || r == '\u2028' || r == '\u2029' {
			return false
		}
	}
	return true
}

// Submit puts the owner's build up for review. A build has one entry: a second
// submit replaces its snapshot and sends it back to review.
func (s *GalleryService) Submit(buildID, userID uuid.UUID, in GallerySubmitInput) (*models.GalleryEntry, error) {
	title := strings.TrimSpace(in.Title)
	description := strings.TrimSpace(strings.ReplaceAll(in.Description, "\r\n", "\n"))
	if !validGalleryText(title, 3, 80, false) {
		return nil, galleryInputError("the title must be 3 to 80 characters on one line")
	}
	if !validGalleryText(description, 0, 600, true) {
		return nil, galleryInputError("the description must be at most 600 characters of text")
	}
	build, err := s.builds.GetOwned(buildID, userID)
	if err != nil {
		return nil, err
	}
	input, err := BuildToSyncInput(build)
	if err != nil {
		return nil, err
	}
	snapshot := sanitizeForGallery(input, title)
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return nil, err
	}
	devices, connections, guests := graphCounts(snapshot)
	diagram, err := json.Marshal(diagramOf(snapshot))
	if err != nil {
		return nil, err
	}

	var entry models.GalleryEntry
	err = s.db.Where("build_id = ?", buildID).First(&entry).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	entry.BuildID = &build.ID
	entry.UserID = userID
	entry.Title = title
	entry.Description = description
	entry.Kind = defaultString(build.Kind, "homelab")
	entry.Snapshot = raw
	entry.Diagram = diagram
	entry.Devices, entry.Connections, entry.Guests = devices, connections, guests
	entry.Status = GalleryStatusPending
	entry.ModerationNote = ""
	entry.ReviewedBy = nil
	entry.ReviewedAt = nil
	if err := s.db.Save(&entry).Error; err != nil {
		return nil, err
	}
	return &entry, nil
}

// ForBuild is the owner's entry of a build; nil when it was never submitted.
func (s *GalleryService) ForBuild(buildID, userID uuid.UUID) (*models.GalleryEntry, error) {
	if _, err := s.builds.GetOwned(buildID, userID); err != nil {
		return nil, err
	}
	var entry models.GalleryEntry
	if err := s.db.Where("build_id = ?", buildID).First(&entry).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &entry, nil
}

// Withdraw removes the build's entry from the gallery and from review.
func (s *GalleryService) Withdraw(buildID, userID uuid.UUID) error {
	if _, err := s.builds.GetOwned(buildID, userID); err != nil {
		return err
	}
	return s.db.Where("build_id = ?", buildID).Delete(&models.GalleryEntry{}).Error
}

// ListApproved pages through the published entries, newest approval first.
func (s *GalleryService) ListApproved(kind string, limit, offset int) ([]GalleryCard, int64, error) {
	if limit <= 0 {
		limit = galleryPageSize
	}
	limit = min(limit, galleryMaxPageSize)
	offset = max(offset, 0)
	query := s.db.Model(&models.GalleryEntry{}).Where("status = ?", GalleryStatusApproved)
	if kind != "" {
		query = query.Where("kind = ?", kind)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var entries []models.GalleryEntry
	if err := query.Omit("snapshot").Order("reviewed_at desc, id").Limit(limit).Offset(offset).Find(&entries).Error; err != nil {
		return nil, 0, err
	}
	cards := make([]GalleryCard, 0, len(entries))
	for i := range entries {
		diagram, err := galleryDiagram(&entries[i])
		if err != nil {
			return nil, 0, err
		}
		cards = append(cards, GalleryCard{GalleryPublicEntry: publicGalleryEntry(&entries[i]), GalleryDiagram: diagram})
	}
	return cards, total, nil
}

func (s *GalleryService) approved(entryID uuid.UUID) (*models.GalleryEntry, error) {
	var entry models.GalleryEntry
	if err := s.db.Where("id = ? AND status = ?", entryID, GalleryStatusApproved).First(&entry).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrGalleryNotFound
		}
		return nil, err
	}
	return &entry, nil
}

func gallerySnapshot(entry *models.GalleryEntry) (SyncGraphInput, error) {
	var input SyncGraphInput
	err := json.Unmarshal(entry.Snapshot, &input)
	return input, err
}

// Get is a published entry with its build, for the entry page.
func (s *GalleryService) Get(entryID uuid.UUID) (*GalleryView[GalleryPublicEntry], error) {
	entry, err := s.approved(entryID)
	if err != nil {
		return nil, err
	}
	build, err := galleryBuild(entry)
	if err != nil {
		return nil, err
	}
	return &GalleryView[GalleryPublicEntry]{Entry: publicGalleryEntry(entry), Build: build}, nil
}

// AdminGet is an entry in any status with its build, for the admins' review.
func (s *GalleryService) AdminGet(entryID uuid.UUID) (*GalleryView[models.GalleryEntry], error) {
	var entry models.GalleryEntry
	if err := s.db.First(&entry, "id = ?", entryID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrGalleryNotFound
		}
		return nil, err
	}
	build, err := galleryBuild(&entry)
	if err != nil {
		return nil, err
	}
	return &GalleryView[models.GalleryEntry]{Entry: entry, Build: build}, nil
}

// galleryBuild is an entry's snapshot as a read-only build.
func galleryBuild(entry *models.GalleryEntry) (*models.Build, error) {
	input, err := gallerySnapshot(entry)
	if err != nil {
		return nil, err
	}
	settings, err := json.Marshal(input.Settings)
	if err != nil {
		return nil, err
	}
	return SyncInputAsBuild(&models.Build{
		ID: entry.ID, Name: entry.Title, Kind: entry.Kind, Settings: settings,
		GamingPlan: json.RawMessage("{}"), CreatedAt: entry.CreatedAt, UpdatedAt: entry.UpdatedAt,
	}, input)
}

// Fork copies a published entry into the user's projects, with fresh ids.
func (s *GalleryService) Fork(entryID, userID uuid.UUID) (*models.Build, error) {
	entry, err := s.approved(entryID)
	if err != nil {
		return nil, err
	}
	input, err := gallerySnapshot(entry)
	if err != nil {
		return nil, err
	}
	remapped, err := remapSyncInput(input)
	if err != nil {
		return nil, err
	}
	remapped.Name = entry.Title
	var buildID uuid.UUID
	err = s.db.Transaction(func(tx *gorm.DB) error {
		builds := s.builds.withDB(tx)
		build, err := builds.Create(userID, SyncGraphInput{Name: entry.Title})
		if err != nil {
			return err
		}
		buildID = build.ID
		remapped.Revision = build.Revision
		if err := builds.SaveSnapshotTx(tx, build.ID, userID, remapped, s.ip); err != nil {
			return err
		}
		return tx.Model(&models.GalleryEntry{}).Where("id = ?", entry.ID).
			UpdateColumn("forks", gorm.Expr("forks + 1")).Error
	})
	if err != nil {
		return nil, err
	}
	return s.builds.GetByID(buildID)
}

// ModerationQueue lists entries for review: pending by default, or "all".
func (s *GalleryService) ModerationQueue(status string) ([]GalleryReviewCard, error) {
	query := s.db.Model(&models.GalleryEntry{})
	switch status {
	case "all":
	case "":
		query = query.Where("status = ?", GalleryStatusPending)
	default:
		query = query.Where("status = ?", status)
	}
	var entries []models.GalleryEntry
	if err := query.Omit("snapshot").Order("updated_at desc, id").Find(&entries).Error; err != nil {
		return nil, err
	}
	cards := make([]GalleryReviewCard, 0, len(entries))
	for i := range entries {
		diagram, err := galleryDiagram(&entries[i])
		if err != nil {
			return nil, err
		}
		cards = append(cards, GalleryReviewCard{GalleryEntry: entries[i], GalleryDiagram: diagram})
	}
	return cards, nil
}

// Moderate approves or rejects an entry.
func (s *GalleryService) Moderate(entryID, reviewerID uuid.UUID, action, note string) (*models.GalleryEntry, error) {
	note = strings.TrimSpace(strings.ReplaceAll(note, "\r\n", "\n"))
	if !validGalleryText(note, 0, 500, true) {
		return nil, galleryInputError("the note must be at most 500 characters")
	}
	var status string
	switch action {
	case "approve":
		status = GalleryStatusApproved
	case "reject":
		status = GalleryStatusRejected
	default:
		return nil, galleryInputError("the action must be approve or reject")
	}
	var entry models.GalleryEntry
	if err := s.db.First(&entry, "id = ?", entryID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrGalleryNotFound
		}
		return nil, err
	}
	now := time.Now()
	entry.Status = status
	entry.ModerationNote = note
	entry.ReviewedBy = &reviewerID
	entry.ReviewedAt = &now
	if err := s.db.Save(&entry).Error; err != nil {
		return nil, err
	}
	return &entry, nil
}

// galleryDiagram is the thumbnail diagram stored with an entry.
func galleryDiagram(entry *models.GalleryEntry) (GalleryDiagram, error) {
	var diagram GalleryDiagram
	err := json.Unmarshal(entry.Diagram, &diagram)
	return diagram, err
}

// diagramOf is the thumbnail diagram of a snapshot.
func diagramOf(input SyncGraphInput) GalleryDiagram {
	diagram := GalleryDiagram{
		Nodes: make([]GalleryNode, 0, len(input.Nodes)),
		Edges: make([]GalleryEdge, 0, len(input.Edges)),
	}
	styles := map[string]string{} // rack id → style
	for _, n := range input.Nodes {
		if n.Type == "rack" {
			styles[n.ID] = rack.SpecOf(n.Details).Style
		}
	}
	for _, n := range input.Nodes {
		node := GalleryNode{ID: n.ID, Type: n.Type, X: n.X, Y: n.Y, ParentID: n.ParentID}
		if n.Type == "rack" {
			spec, faces := rackLayout(input.Nodes, n)
			node.Rack = &GalleryRack{Size: spec.Size, Width: spec.Width, Faces: faces, Style: spec.Style}
		} else if style, inRack := styles[derefID(n.ParentID)]; inRack {
			m := rack.MountOf(n.Type, n.Details, style)
			node.Mount = &GalleryMount{Slot: m.Slot, Units: m.Units, Face: m.Face, Half: optionalString(m.Half), Side: optionalString(m.Side)}
		}
		diagram.Nodes = append(diagram.Nodes, node)
	}
	for _, e := range input.Edges {
		diagram.Edges = append(diagram.Edges, GalleryEdge{Source: e.Source, Target: e.Target, Type: e.Type})
	}
	return diagram
}

// graphCounts gives the devices, the connections other than power cables and
// the guests of a graph.
func graphCounts(input SyncGraphInput) (devices, connections, guests int) {
	for _, n := range input.Nodes {
		guests += len(n.VMs)
	}
	for _, e := range input.Edges {
		if e.Type != "power" {
			connections++
		}
	}
	return len(input.Nodes), connections, guests
}

var (
	galleryDroppedNodeKeys  = []string{inventory.DetailItemID, inventory.DetailLabel, inventory.DetailQuantity, "proxmox_node", "notes", "public_ip", "wan_ip"}
	galleryDroppedGuestKeys = []string{"proxmox_vmid", "notes"}
	galleryKeptSettings     = []string{"local_domain", "tags"}
)

// galleryReservationLabel replaces the label of every address reservation in
// a gallery snapshot: a reservation needs a label to be saved by a fork.
const galleryReservationLabel = "Reserved"

// sanitizeForGallery strips what identifies the owner or their inventory from
// a build before anyone else may see it.
func sanitizeForGallery(input SyncGraphInput, title string) SyncGraphInput {
	input.Name = title
	input.Revision = 0
	input.Thumbnail = ""
	for i := range input.Nodes {
		node := &input.Nodes[i]
		node.MacAddress = ""
		for _, key := range galleryDroppedNodeKeys {
			delete(node.Details, key)
		}
		dropEntryKeys(node.Details, "host_ifaces", "mac", "comment")
		dropEntryKeys(node.Details, "port_config", "comment")
		// Reservations keep their addresses; their labels name the owner's things.
		if plans, ok := node.Details["address_plan"].(map[string]any); ok {
			for _, plan := range plans {
				fields, ok := plan.(map[string]any)
				if !ok {
					continue
				}
				reservations, _ := fields["reservations"].([]any)
				for _, reservation := range reservations {
					if entry, ok := reservation.(map[string]any); ok {
						entry["label"] = galleryReservationLabel
					}
				}
			}
		}
		for j := range node.InternalComponents {
			for _, key := range []string{inventory.DetailItemID, inventory.DetailLabel, inventory.DetailQuantity} {
				delete(node.InternalComponents[j].Details, key)
			}
		}
		for j := range node.VMs {
			node.VMs[j].MacAddress = ""
			for _, key := range galleryDroppedGuestKeys {
				delete(node.VMs[j].Details, key)
			}
		}
	}
	if input.GamingPlan != nil {
		plan := *input.GamingPlan
		plan.Uplink.PublicHost = ""
		input.GamingPlan = &plan
	}
	settings := map[string]any{}
	for _, key := range galleryKeptSettings {
		if value, ok := input.Settings[key]; ok {
			settings[key] = value
		}
	}
	input.Settings = settings
	return input
}

// dropEntryKeys deletes keys from every entry of the map details[name] (port
// settings or host interfaces by handle). An entry left empty goes, and so
// does the map.
func dropEntryKeys(details map[string]any, name string, keys ...string) {
	entries, ok := details[name].(map[string]any)
	if !ok {
		return
	}
	for handle, entry := range entries {
		fields, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		for _, key := range keys {
			delete(fields, key)
		}
		if len(fields) == 0 {
			delete(entries, handle)
		}
	}
	if len(entries) == 0 {
		delete(details, name)
	}
}

// remapSyncInput gives every node, guest and component a fresh id and rewrites
// what points at them: parents, cable ends, virtual networks and storage pools.
// input is consumed: its maps are rewritten in place.
func remapSyncInput(input SyncGraphInput) (SyncGraphInput, error) {
	ids := map[string]string{}
	for _, node := range input.Nodes {
		ids[node.ID] = uuid.NewString()
		for _, vm := range node.VMs {
			ids[vm.ID] = uuid.NewString()
		}
		for _, comp := range node.InternalComponents {
			ids[comp.ID] = uuid.NewString()
		}
	}
	out := input
	out.Nodes = make([]NodeDTO, len(input.Nodes))
	for i, node := range input.Nodes {
		node.ID = ids[node.ID]
		if node.ParentID != nil {
			if parent, ok := ids[*node.ParentID]; ok {
				node.ParentID = &parent
			} else {
				node.ParentID = nil
			}
		}
		vms := make([]VMDTO, len(node.VMs))
		for j, vm := range node.VMs {
			vm.ID = ids[vm.ID]
			vms[j] = vm
		}
		node.VMs = vms
		comps := make([]ComponentDTO, len(node.InternalComponents))
		for j, comp := range node.InternalComponents {
			comp.ID = ids[comp.ID]
			comps[j] = comp
		}
		node.InternalComponents = comps
		if node.Details != nil {
			if _, ok := node.Details["virtual_network"]; ok {
				raw, err := json.Marshal(node.Details)
				if err != nil {
					return out, err
				}
				if raw, err = remapVirtualNetwork(raw, ids); err != nil {
					return out, err
				}
				var details map[string]any
				if err := json.Unmarshal(raw, &details); err != nil {
					return out, err
				}
				node.Details = details
			}
			remapStoragePoolDisks(node.Details, ids)
		}
		out.Nodes[i] = node
	}
	out.Edges = make([]EdgeDTO, len(input.Edges))
	for i, edge := range input.Edges {
		if id, ok := ids[edge.Source]; ok {
			edge.Source = id
		}
		if id, ok := ids[edge.Target]; ok {
			edge.Target = id
		}
		out.Edges[i] = edge
	}
	return out, nil
}

func remapStoragePoolDisks(details map[string]any, ids map[string]string) {
	pools, ok := details["storage_pools"].([]any)
	if !ok {
		return
	}
	for _, p := range pools {
		pool, ok := p.(map[string]any)
		if !ok {
			continue
		}
		disks, ok := pool["disks"].([]any)
		if !ok {
			continue
		}
		for k, d := range disks {
			if id, ok := d.(string); ok {
				if fresh, ok := ids[id]; ok {
					disks[k] = fresh
				}
			}
		}
	}
}
