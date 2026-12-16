package services

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	VersionCheckpoint = "checkpoint"
	VersionNamed      = "named"

	VersionReasonEditing       = "editing"
	VersionReasonBeforeApply   = "before_apply"
	VersionReasonBeforeRestore = "before_restore"

	// KeptCheckpoints is how many checkpoints a build keeps; older ones go.
	KeptCheckpoints = 50
	// MaxNamedVersions is how many versions the owner may name per build.
	MaxNamedVersions = 100

	maxVersionNameRunes = 80

	// VersionCurrent stands for the build as it is now in a comparison.
	VersionCurrent = "current"
)

// versionCheckpointInterval is how long saves go without a new checkpoint.
var versionCheckpointInterval = 15 * time.Minute

var (
	ErrVersionNotFound = errors.New("version not found")
	ErrVersionInput    = errors.New("invalid version request")
	ErrVersionLimit    = errors.New("too many named versions")
)

// VersionInputError is a request the owner can correct; its text says how.
type VersionInputError struct{ Message string }

func (e *VersionInputError) Error() string        { return e.Message }
func (e *VersionInputError) Is(target error) bool { return target == ErrVersionInput }

// VersionSummary is a version without its snapshot.
type VersionSummary struct {
	ID          uuid.UUID `json:"id"`
	Kind        string    `json:"kind"`
	Reason      string    `json:"reason"`
	Name        string    `json:"name"`
	Revision    uint64    `json:"revision"`
	Devices     int       `json:"devices"`
	Connections int       `json:"connections"`
	Guests      int       `json:"guests"`
	CreatedAt   time.Time `json:"created_at"`
}

// VersionRef names one side of a comparison.
type VersionRef struct {
	ID        string    `json:"id"`
	Label     string    `json:"label"`
	Revision  uint64    `json:"revision"`
	CreatedAt time.Time `json:"created_at"`
}

// VersionComparison is what changed from one version to a later one, with
// both builds, so the canvas can show it like a proposal.
type VersionComparison struct {
	From    VersionRef      `json:"from"`
	To      VersionRef      `json:"to"`
	Diff    json.RawMessage `json:"diff"`
	Base    *models.Build   `json:"base"`
	Preview ProposalPreview `json:"preview"`
}

func summarizeVersion(version *models.BuildVersion) VersionSummary {
	return VersionSummary{
		ID: version.ID, Kind: version.Kind, Reason: version.Reason, Name: version.Name,
		Revision: version.Revision, Devices: version.Devices, Connections: version.Connections,
		Guests: version.Guests, CreatedAt: version.CreatedAt,
	}
}

// versionLabel is how a version is named in a comparison.
func versionLabel(version *models.BuildVersion) string {
	if version.Kind == VersionNamed {
		return version.Name
	}
	switch version.Reason {
	case VersionReasonBeforeApply:
		return "Before a proposal was applied"
	case VersionReasonBeforeRestore:
		return "Before a restore"
	}
	return "Checkpoint"
}

// recordVersionTx stores the build as it is in tx. Without force, an empty
// build is not worth a version and nil is returned.
func (s *BuildService) recordVersionTx(tx *gorm.DB, buildID uuid.UUID, kind, reason, name string, force bool) (*models.BuildVersion, error) {
	build, err := s.withDB(tx).GetByID(buildID)
	if err != nil {
		return nil, err
	}
	if !force && len(build.Nodes) == 0 {
		return nil, nil
	}
	input, err := BuildToSyncInput(build)
	if err != nil {
		return nil, err
	}
	input.Thumbnail = ""
	snapshot, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	guests := 0
	for _, node := range build.Nodes {
		guests += len(node.VirtualMachines)
	}
	version := &models.BuildVersion{
		BuildID: buildID, Kind: kind, Reason: reason, Name: name, Revision: build.Revision,
		Devices: len(build.Nodes), Connections: len(build.Edges), Guests: guests, Snapshot: snapshot,
	}
	if err := tx.Create(version).Error; err != nil {
		return nil, err
	}
	if kind == VersionCheckpoint {
		var stale []uuid.UUID
		if err := tx.Model(&models.BuildVersion{}).
			Where("build_id = ? AND kind = ?", buildID, VersionCheckpoint).
			Order("created_at desc").Offset(KeptCheckpoints).Limit(500).
			Pluck("id", &stale).Error; err != nil {
			return nil, err
		}
		if len(stale) > 0 {
			if err := tx.Where("id IN ?", stale).Delete(&models.BuildVersion{}).Error; err != nil {
				return nil, err
			}
		}
	}
	return version, nil
}

// maybeCheckpointTx records the build as it is before a save when no version
// of it was taken within versionCheckpointInterval.
func (s *BuildService) maybeCheckpointTx(tx *gorm.DB, buildID uuid.UUID) error {
	var latest sql.NullTime
	if err := tx.Model(&models.BuildVersion{}).Where("build_id = ?", buildID).
		Select("MAX(created_at)").Scan(&latest).Error; err != nil {
		return err
	}
	if latest.Valid && time.Since(latest.Time) < versionCheckpointInterval {
		return nil
	}
	_, err := s.recordVersionTx(tx, buildID, VersionCheckpoint, VersionReasonEditing, "", false)
	return err
}

// BuildVersionService lists, names, compares and restores versions of a build.
type BuildVersionService struct {
	db     *gorm.DB
	builds *BuildService
	ip     *IPService
}

func NewBuildVersionService(db *gorm.DB, builds *BuildService, ip *IPService) *BuildVersionService {
	return &BuildVersionService{db: db, builds: builds, ip: ip}
}

// owned refuses a build that is missing or someone else's.
func (s *BuildVersionService) owned(db *gorm.DB, buildID, userID uuid.UUID) error {
	var count int64
	if err := db.Model(&models.Build{}).Where("id = ? AND user_id = ?", buildID, userID).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return ErrBuildNotFound
	}
	return nil
}

func (s *BuildVersionService) load(db *gorm.DB, buildID, versionID uuid.UUID) (*models.BuildVersion, error) {
	var version models.BuildVersion
	err := db.First(&version, "id = ? AND build_id = ?", versionID, buildID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrVersionNotFound
	}
	if err != nil {
		return nil, err
	}
	return &version, nil
}

// List returns the versions of a build, newest first.
func (s *BuildVersionService) List(buildID, userID uuid.UUID) ([]VersionSummary, error) {
	if err := s.owned(s.db, buildID, userID); err != nil {
		return nil, err
	}
	var versions []models.BuildVersion
	if err := s.db.Omit("snapshot").Where("build_id = ?", buildID).
		Order("created_at desc").Find(&versions).Error; err != nil {
		return nil, err
	}
	summaries := make([]VersionSummary, len(versions))
	for i := range versions {
		summaries[i] = summarizeVersion(&versions[i])
	}
	return summaries, nil
}

func versionName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if strings.ContainsRune(name, 0) {
		return "", &VersionInputError{Message: "the name contains a character that cannot be stored"}
	}
	if length := utf8.RuneCountInString(name); length < 1 || length > maxVersionNameRunes {
		return "", &VersionInputError{Message: "a version name must be 1 to 80 characters"}
	}
	return name, nil
}

func (s *BuildVersionService) checkNamedLimit(tx *gorm.DB, buildID uuid.UUID) error {
	var named int64
	if err := tx.Model(&models.BuildVersion{}).Where("build_id = ? AND kind = ?", buildID, VersionNamed).Count(&named).Error; err != nil {
		return err
	}
	if named >= MaxNamedVersions {
		return ErrVersionLimit
	}
	return nil
}

// CreateNamed stores the build as it is now under a name.
func (s *BuildVersionService) CreateNamed(buildID, userID uuid.UUID, name string) (*VersionSummary, error) {
	name, err := versionName(name)
	if err != nil {
		return nil, err
	}
	var summary VersionSummary
	err = s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
			First(&models.Build{}, "id = ? AND user_id = ?", buildID, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrBuildNotFound
			}
			return err
		}
		if err := s.checkNamedLimit(tx, buildID); err != nil {
			return err
		}
		version, err := s.builds.recordVersionTx(tx, buildID, VersionNamed, "", name, true)
		if err != nil {
			return err
		}
		summary = summarizeVersion(version)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &summary, nil
}

// Rename names a version. A checkpoint that gets a name is kept like any
// named version.
func (s *BuildVersionService) Rename(buildID, versionID, userID uuid.UUID, name string) (*VersionSummary, error) {
	name, err := versionName(name)
	if err != nil {
		return nil, err
	}
	var summary VersionSummary
	err = s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
			First(&models.Build{}, "id = ? AND user_id = ?", buildID, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrBuildNotFound
			}
			return err
		}
		version, err := s.load(tx.Omit("snapshot"), buildID, versionID)
		if err != nil {
			return err
		}
		if version.Kind != VersionNamed {
			if err := s.checkNamedLimit(tx, buildID); err != nil {
				return err
			}
		}
		version.Kind, version.Reason, version.Name = VersionNamed, "", name
		if err := tx.Model(&models.BuildVersion{}).Where("id = ?", version.ID).
			Updates(map[string]any{"kind": VersionNamed, "reason": "", "name": name}).Error; err != nil {
			return err
		}
		summary = summarizeVersion(version)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &summary, nil
}

// Delete removes a version.
func (s *BuildVersionService) Delete(buildID, versionID, userID uuid.UUID) error {
	if err := s.owned(s.db, buildID, userID); err != nil {
		return err
	}
	result := s.db.Where("id = ? AND build_id = ?", versionID, buildID).Delete(&models.BuildVersion{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return ErrVersionNotFound
	}
	return nil
}

// versionBuild is a stored version as a build, on top of the current one.
func versionBuild(current *models.Build, version *models.BuildVersion) (*models.Build, error) {
	var input SyncGraphInput
	if err := json.Unmarshal(version.Snapshot, &input); err != nil {
		return nil, err
	}
	build, err := SyncInputAsBuild(current, input)
	if err != nil {
		return nil, err
	}
	if input.Settings != nil {
		if build.Settings, err = json.Marshal(input.Settings); err != nil {
			return nil, err
		}
	}
	build.Revision = version.Revision
	build.UpdatedAt = version.CreatedAt
	build.Thumbnail = ""
	return build, nil
}

type comparisonSide struct {
	ref   VersionRef
	build *models.Build
}

// Compare returns what changed from the older of two versions to the newer.
// Either may be VersionCurrent, the build as it is now.
func (s *BuildVersionService) Compare(buildID, userID uuid.UUID, from, to string) (*VersionComparison, error) {
	if from == to {
		return nil, &VersionInputError{Message: "choose two different versions"}
	}
	current, err := s.builds.GetOwned(buildID, userID)
	if err != nil {
		return nil, err
	}
	current.Thumbnail = ""
	side := func(id string) (*comparisonSide, error) {
		if id == VersionCurrent {
			return &comparisonSide{
				ref:   VersionRef{ID: VersionCurrent, Label: "Now", Revision: current.Revision, CreatedAt: current.UpdatedAt},
				build: current,
			}, nil
		}
		versionID, err := uuid.Parse(id)
		if err != nil {
			return nil, ErrVersionNotFound
		}
		version, err := s.load(s.db, buildID, versionID)
		if err != nil {
			return nil, err
		}
		build, err := versionBuild(current, version)
		if err != nil {
			return nil, err
		}
		return &comparisonSide{
			ref:   VersionRef{ID: version.ID.String(), Label: versionLabel(version), Revision: version.Revision, CreatedAt: version.CreatedAt},
			build: build,
		}, nil
	}
	older, err := side(from)
	if err != nil {
		return nil, err
	}
	newer, err := side(to)
	if err != nil {
		return nil, err
	}
	if older.ref.ID == VersionCurrent || (newer.ref.ID != VersionCurrent && newer.ref.CreatedAt.Before(older.ref.CreatedAt)) {
		older, newer = newer, older
	}
	return &VersionComparison{
		From:    older.ref,
		To:      newer.ref,
		Diff:    marshalDiff(DiffBuilds(older.build, newer.build)),
		Base:    older.build,
		Preview: ProposalPreview{Build: newer.build},
	}, nil
}

// Restore makes a version the build's next revision. The build as it was is
// kept as a checkpoint first, and the project keeps its current name.
func (s *BuildVersionService) Restore(buildID, versionID, userID uuid.UUID, revision uint64) (*models.Build, error) {
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
			First(&models.Build{}, "id = ? AND user_id = ?", buildID, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrBuildNotFound
			}
			return err
		}
		current, err := s.builds.withDB(tx).GetOwned(buildID, userID)
		if err != nil {
			return err
		}
		version, err := s.load(tx, buildID, versionID)
		if err != nil {
			return err
		}
		if _, err := s.builds.recordVersionTx(tx, buildID, VersionCheckpoint, VersionReasonBeforeRestore, "", true); err != nil {
			return err
		}
		var input SyncGraphInput
		if err := json.Unmarshal(version.Snapshot, &input); err != nil {
			return err
		}
		input.Revision = revision
		input.Name = current.Name
		return s.builds.SaveAndCalculateTx(tx, buildID, userID, input, s.ip)
	})
	if err != nil {
		return nil, err
	}
	return s.builds.GetByID(buildID)
}
