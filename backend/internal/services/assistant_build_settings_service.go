package services

import (
	"errors"
	"time"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AssistantBuildSettingsService stores the owner's assistant settings for one
// build: standing rules and whether chat proposals are applied by themselves.
type AssistantBuildSettingsService struct {
	db *gorm.DB
}

func NewAssistantBuildSettingsService(db *gorm.DB) *AssistantBuildSettingsService {
	return &AssistantBuildSettingsService{db: db}
}

// UpdateBuildAssistantInput changes the fields that are set.
type UpdateBuildAssistantInput struct {
	Rules     *string `json:"rules"`
	AutoApply *bool   `json:"auto_apply"`
}

// owned checks that the build belongs to the user. Missing and foreign builds
// are indistinguishable to the caller.
func (s *AssistantBuildSettingsService) owned(userID, buildID uuid.UUID) error {
	var count int64
	if err := s.db.Model(&models.Build{}).Where("id = ? AND user_id = ?", buildID, userID).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return ErrBuildNotFound
	}
	return nil
}

func (s *AssistantBuildSettingsService) load(userID, buildID uuid.UUID) (*models.AssistantBuildSettings, error) {
	var settings models.AssistantBuildSettings
	err := s.db.First(&settings, "build_id = ? AND user_id = ?", buildID, userID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return &models.AssistantBuildSettings{BuildID: buildID, UserID: userID}, nil
	}
	if err != nil {
		return nil, err
	}
	return &settings, nil
}

// Get returns the settings of a build the user owns. A build without stored
// settings gets the defaults; nothing is written.
func (s *AssistantBuildSettingsService) Get(userID, buildID uuid.UUID) (*models.AssistantBuildSettings, error) {
	if err := s.owned(userID, buildID); err != nil {
		return nil, err
	}
	return s.load(userID, buildID)
}

// Update applies the fields that are set and returns the stored settings.
func (s *AssistantBuildSettingsService) Update(userID, buildID uuid.UUID, in UpdateBuildAssistantInput) (*models.AssistantBuildSettings, error) {
	if err := s.owned(userID, buildID); err != nil {
		return nil, err
	}
	settings, err := s.load(userID, buildID)
	if err != nil {
		return nil, err
	}
	if in.Rules != nil {
		rules, err := validateRules(*in.Rules)
		if err != nil {
			return nil, err
		}
		settings.Rules = rules
	}
	if in.AutoApply != nil {
		settings.AutoApply = *in.AutoApply
	}
	settings.UpdatedAt = time.Now()
	err = s.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "build_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"rules", "auto_apply", "updated_at"}),
	}).Create(settings).Error
	if err != nil {
		return nil, err
	}
	RecordEvent(s.db, &userID, "assistant.build_settings", map[string]any{
		"build_id": buildID, "auto_apply": settings.AutoApply, "rules_chars": utf8.RuneCountInString(settings.Rules),
	})
	return settings, nil
}
