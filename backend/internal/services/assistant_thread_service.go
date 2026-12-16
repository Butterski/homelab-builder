package services

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Roles of a stored assistant message.
const (
	AssistantRoleUser      = "user"
	AssistantRoleAssistant = "assistant"
	AssistantRoleTool      = "tool"
)

// Kinds of message part. A message is a list of parts in the order they occurred.
const (
	PartText       = "text"        // visible text
	PartContext    = "context"     // build context sent to the model with a user message; not shown
	PartToolCall   = "tool_call"   // the model asked for a tool
	PartToolResult = "tool_result" // what the tool returned
	PartProposal   = "proposal"    // a proposal the turn created, for the proposal card
	PartNotice     = "notice"      // a note for the user, such as a stopped turn; not sent to the model
	PartQuestion   = "question"    // a question with options the model put to the user; not sent to the model
	PartSteer      = "steer"       // marks a user message sent while a turn was running; not sent to the model
)

// QuestionOption is one answer the model offers with ask_user.
type QuestionOption struct {
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

// MessageUsage is the token usage of the model call that wrote a message.
type MessageUsage struct {
	Input     int64 `json:"input"`
	Output    int64 `json:"output"`
	CacheRead int64 `json:"cache_read"`
}

// MessagePart is the provider-neutral form of a piece of a message. It is what
// the chat panel renders, and what the conversation is rebuilt from when it
// continues with a different provider or model.
type MessagePart struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`

	// tool_call and tool_result
	ID    string          `json:"id,omitempty"`
	Name  string          `json:"name,omitempty"`
	Input json.RawMessage `json:"input,omitempty"`
	// Content is the exact text returned to the model for a tool call.
	Content string `json:"content,omitempty"`
	IsError bool   `json:"is_error,omitempty"`
	// Summary and DurationMS describe a tool result for the chat panel: the
	// outcome in a few words and how long the tool ran. Not sent to the model.
	Summary    string `json:"summary,omitempty"`
	DurationMS int64  `json:"duration_ms,omitempty"`

	// proposal
	ProposalID string `json:"proposal_id,omitempty"`

	// Revision is set on a context part that carries an outline of the build
	// at that revision.
	Revision uint64 `json:"revision,omitempty"`

	// question: Text is the question, ID the tool call that asked it.
	Options  []QuestionOption `json:"options,omitempty"`
	Multiple bool             `json:"multiple,omitempty"`
}

// AssistantThreadService stores the one assistant conversation a user has
// about each build.
type AssistantThreadService struct {
	db *gorm.DB
}

func NewAssistantThreadService(db *gorm.DB) *AssistantThreadService {
	return &AssistantThreadService{db: db}
}

// Find returns the user's thread for a build, or nil when none exists yet.
func (s *AssistantThreadService) Find(userID, buildID uuid.UUID) (*models.AssistantThread, error) {
	var thread models.AssistantThread
	err := s.db.First(&thread, "user_id = ? AND build_id = ?", userID, buildID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &thread, nil
}

// GetOrCreate returns the user's thread for a build. The caller has already
// checked that the user owns the build.
func (s *AssistantThreadService) GetOrCreate(userID, buildID uuid.UUID) (*models.AssistantThread, error) {
	thread := models.AssistantThread{UserID: userID, BuildID: buildID}
	// Two tabs may send a first message at once; the unique index picks one row.
	if err := s.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&thread).Error; err != nil {
		return nil, err
	}
	found, err := s.Find(userID, buildID)
	if err != nil {
		return nil, err
	}
	if found == nil {
		return nil, errors.New("assistant thread could not be created")
	}
	return found, nil
}

// Messages lists a thread's messages in order.
func (s *AssistantThreadService) Messages(threadID uuid.UUID) ([]models.AssistantMessage, error) {
	messages := []models.AssistantMessage{}
	err := s.db.Where("thread_id = ?", threadID).Order("seq asc").Find(&messages).Error
	return messages, err
}

// nulEscape is a NUL character as JSON text spells it. PostgreSQL's jsonb
// cannot hold one, and a model is free to write one into a tool call.
var nulEscape = []byte(`\u0000`)

// storableJSON returns a document jsonb accepts: the same one with NUL
// characters taken out of its strings. Anything without one passes unchanged.
func storableJSON(raw []byte) ([]byte, error) {
	if !bytes.Contains(raw, nulEscape) {
		return raw, nil
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	return json.Marshal(withoutNUL(value))
}

func withoutNUL(value any) any {
	switch typed := value.(type) {
	case string:
		return strings.ReplaceAll(typed, "\x00", "")
	case []any:
		for i := range typed {
			typed[i] = withoutNUL(typed[i])
		}
		return typed
	case map[string]any:
		cleaned := make(map[string]any, len(typed))
		for key, child := range typed {
			cleaned[strings.ReplaceAll(key, "\x00", "")] = withoutNUL(child)
		}
		return cleaned
	}
	return value
}

// Append stores the next message of a thread. usage is the token usage of the
// model call that wrote it; nil for every other message.
func (s *AssistantThreadService) Append(threadID uuid.UUID, role, provider, model string, parts []MessagePart, native json.RawMessage, interrupted bool, usage *MessageUsage) (*models.AssistantMessage, error) {
	encoded, err := json.Marshal(parts)
	if err != nil {
		return nil, err
	}
	if encoded, err = storableJSON(encoded); err != nil {
		return nil, err
	}
	// The provider's own form cannot be edited without breaking what it signed.
	// If it cannot be stored as it is, the parts above are replayed instead.
	if bytes.Contains(native, nulEscape) {
		native = nil
	}
	message := &models.AssistantMessage{
		ThreadID: threadID, Role: role, Provider: provider, Model: model,
		Parts: encoded, Native: native, Interrupted: interrupted,
	}
	if usage != nil {
		message.InputTokens, message.OutputTokens, message.CacheReadTokens = usage.Input, usage.Output, usage.CacheRead
	}
	err = s.db.Transaction(func(tx *gorm.DB) error {
		// The thread row serialises writers so sequence numbers never collide.
		var thread models.AssistantThread
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&thread, "id = ?", threadID).Error; err != nil {
			return err
		}
		var last int
		if err := tx.Model(&models.AssistantMessage{}).Where("thread_id = ?", threadID).
			Select("COALESCE(MAX(seq), 0)").Scan(&last).Error; err != nil {
			return err
		}
		message.Seq = last + 1
		if err := tx.Create(message).Error; err != nil {
			return err
		}
		return tx.Model(&thread).Update("updated_at", message.CreatedAt).Error
	})
	if err != nil {
		return nil, err
	}
	return message, nil
}

// Clear deletes the user's conversation about a build.
func (s *AssistantThreadService) Clear(userID, buildID uuid.UUID) error {
	return s.db.Transaction(func(tx *gorm.DB) error {
		var thread models.AssistantThread
		err := tx.First(&thread, "user_id = ? AND build_id = ?", userID, buildID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := tx.Where("thread_id = ?", thread.ID).Delete(&models.AssistantMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&thread).Error
	})
}

// DecodeParts reads the parts of a stored message.
func DecodeParts(message models.AssistantMessage) []MessagePart {
	parts := []MessagePart{}
	_ = json.Unmarshal(message.Parts, &parts)
	return parts
}
