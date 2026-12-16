package services

import (
	"encoding/json"
	"time"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// aiActivityEvents are the audit events that say what an LLM did, or what the
// owner did about LLM access.
var aiActivityEvents = []string{
	"assistant.tool_call", "mcp.tool_call",
	"proposal.created", "proposal.applied", "proposal.auto_applied", "proposal.rejected", "proposal.conflict",
	"assistant.key_stored", "assistant.key_deleted", "assistant.build_settings",
	"api_token.created", "api_token.revoked",
}

// ActivityEntry is one audit event of the AI activity list.
type ActivityEntry struct {
	ID        uuid.UUID       `json:"id"`
	Type      string          `json:"type"`
	CreatedAt time.Time       `json:"created_at"`
	Payload   json.RawMessage `json:"payload"`
}

// ListAIActivity returns the user's AI activity, newest first. limit is
// clamped to 1..200; 0 means 100.
func ListAIActivity(db *gorm.DB, userID uuid.UUID, limit int) ([]ActivityEntry, error) {
	switch {
	case limit <= 0:
		limit = 100
	case limit > 200:
		limit = 200
	}
	events := []models.Event{}
	err := db.Where("user_id = ? AND event_type IN ?", userID, aiActivityEvents).
		Order("created_at desc").Limit(limit).Find(&events).Error
	if err != nil {
		return nil, err
	}
	entries := make([]ActivityEntry, 0, len(events))
	for _, event := range events {
		payload := json.RawMessage(event.Payload)
		if !json.Valid(payload) {
			payload = json.RawMessage("{}")
		}
		entries = append(entries, ActivityEntry{ID: event.ID, Type: event.EventType, CreatedAt: event.CreatedAt, Payload: payload})
	}
	return entries, nil
}
