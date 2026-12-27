package services

import (
	"encoding/json"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func TestNewUser_StartsInSimpleMode(t *testing.T) {
	tx := testTx(t)
	user := models.User{Email: uuid.NewString() + "@mode.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	var stored models.User
	if err := tx.First(&stored, "id = ?", user.ID).Error; err != nil {
		t.Fatalf("load user: %v", err)
	}
	var prefs map[string]any
	if err := json.Unmarshal(stored.Preferences, &prefs); err != nil || prefs["interface_mode"] != "simple" {
		t.Fatalf("preferences %s, %v", stored.Preferences, err)
	}

	// Preferences given at creation are kept as they are.
	full := models.User{Email: uuid.NewString() + "@mode.test", GoogleID: uuid.NewString(),
		Preferences: json.RawMessage(`{"theme":"dark"}`)}
	if err := tx.Create(&full).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	stored = models.User{}
	if err := tx.First(&stored, "id = ?", full.ID).Error; err != nil {
		t.Fatalf("load user: %v", err)
	}
	prefs = nil
	if err := json.Unmarshal(stored.Preferences, &prefs); err != nil || prefs["interface_mode"] != nil {
		t.Fatalf("preferences %s, %v", stored.Preferences, err)
	}
}
