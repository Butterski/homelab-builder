package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/inventory"
	"github.com/Butterski/homelab-builder/backend/internal/models"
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

// GalleryCard is an entry as the gallery lists it, with enough of its diagram
// to draw a thumbnail.
type GalleryCard struct {
	models.GalleryEntry
	Nodes []GalleryNode `json:"nodes"`
	Edges []GalleryEdge `json:"edges"`
}

type GalleryNode struct {
	ID       string  `json:"id"`
	Type     string  `json:"type"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	ParentID *string `json:"parent_id,omitempty"`
}

type GalleryEdge struct {
	Source string `json:"source"`
	Target string `json:"target"`
	Type   string `json:"type"`
}

// GalleryView is a published entry with its snapshot as a read-only build.
type GalleryView struct {
	Entry models.GalleryEntry `json:"entry"`
	Build *models.Build       `json:"build"`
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

func validGalleryText(s string, min, max int) bool {
	n := utf8.RuneCountInString(s)
	return n >= min && n <= max && utf8.ValidString(s) && !strings.ContainsRune(s, 0)
}

// Submit puts the owner's build up for review. A build has one entry: a second
// submit replaces its snapshot and sends it back to review.
func (s *GalleryService) Submit(buildID, userID uuid.UUID, in GallerySubmitInput) (*models.GalleryEntry, error) {
	title := strings.TrimSpace(in.Title)
	description := strings.TrimSpace(in.Description)
	if !validGalleryText(title, 3, 80) {
		return nil, galleryInputError("the title must be 3 to 80 characters")
	}
	if !validGalleryText(description, 0, 600) {
		return nil, galleryInputError("the description must be at most 600 characters")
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
	if err := query.Order("reviewed_at desc, id").Limit(limit).Offset(offset).Find(&entries).Error; err != nil {
		return nil, 0, err
	}
	cards, err := galleryCards(entries)
	return cards, total, err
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
func (s *GalleryService) Get(entryID uuid.UUID) (*GalleryView, error) {
	entry, err := s.approved(entryID)
	if err != nil {
		return nil, err
	}
	input, err := gallerySnapshot(entry)
	if err != nil {
		return nil, err
	}
	settings, err := json.Marshal(input.Settings)
	if err != nil {
		return nil, err
	}
	build, err := SyncInputAsBuild(&models.Build{
		ID: entry.ID, Name: entry.Title, Kind: entry.Kind, Settings: settings,
		GamingPlan: json.RawMessage("{}"), CreatedAt: entry.CreatedAt, UpdatedAt: entry.UpdatedAt,
	}, input)
	if err != nil {
		return nil, err
	}
	return &GalleryView{Entry: *entry, Build: build}, nil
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
		if err := builds.SaveAndCalculateTx(tx, build.ID, userID, remapped, s.ip); err != nil {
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
func (s *GalleryService) ModerationQueue(status string) ([]GalleryCard, error) {
	query := s.db.Model(&models.GalleryEntry{})
	switch status {
	case "all":
	case "":
		query = query.Where("status = ?", GalleryStatusPending)
	default:
		query = query.Where("status = ?", status)
	}
	var entries []models.GalleryEntry
	if err := query.Order("updated_at desc, id").Find(&entries).Error; err != nil {
		return nil, err
	}
	return galleryCards(entries)
}

// Moderate approves or rejects an entry.
func (s *GalleryService) Moderate(entryID, reviewerID uuid.UUID, action, note string) (*models.GalleryEntry, error) {
	note = strings.TrimSpace(note)
	if !validGalleryText(note, 0, 500) {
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

func galleryCards(entries []models.GalleryEntry) ([]GalleryCard, error) {
	cards := make([]GalleryCard, 0, len(entries))
	for i := range entries {
		input, err := gallerySnapshot(&entries[i])
		if err != nil {
			return nil, err
		}
		card := GalleryCard{
			GalleryEntry: entries[i],
			Nodes:        make([]GalleryNode, 0, len(input.Nodes)),
			Edges:        make([]GalleryEdge, 0, len(input.Edges)),
		}
		for _, n := range input.Nodes {
			card.Nodes = append(card.Nodes, GalleryNode{ID: n.ID, Type: n.Type, X: n.X, Y: n.Y, ParentID: n.ParentID})
		}
		for _, e := range input.Edges {
			card.Edges = append(card.Edges, GalleryEdge{Source: e.Source, Target: e.Target, Type: e.Type})
		}
		cards = append(cards, card)
	}
	return cards, nil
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
	galleryDroppedNodeKeys  = []string{inventory.DetailItemID, inventory.DetailLabel, inventory.DetailQuantity, "proxmox_node", "notes"}
	galleryDroppedGuestKeys = []string{"proxmox_vmid", "notes"}
	galleryKeptSettings     = []string{"local_domain", "tags"}
)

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
		if ifaces, ok := node.Details["host_ifaces"].(map[string]any); ok {
			for _, iface := range ifaces {
				if fields, ok := iface.(map[string]any); ok {
					delete(fields, "mac")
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
