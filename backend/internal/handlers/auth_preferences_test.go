package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/middleware"
	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/Butterski/homelab-builder/backend/internal/testutil"
)

func TestAuthHandler_UpdatePreferencesValidation(t *testing.T) {
	tx := testutil.Tx(t)
	handler := NewAuthHandler(services.NewAuthService(tx), middleware.NewRateLimiter())
	user := testutil.User(t, tx)

	put := func(prefs map[string]any) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]any{"preferences": prefs})
		req, _ := http.NewRequest(http.MethodPut, "/auth/preferences", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		ctx, _ := ginCreateTestContext(rec, req)
		ctx.Set("user_id", user.ID)
		handler.UpdatePreferences(ctx)
		return rec
	}

	if rec := put(map[string]any{"energy": map[string]any{"rate": 101, "currency": "EUR"}}); rec.Code != http.StatusBadRequest ||
		!strings.Contains(rec.Body.String(), "energy.rate must be between 0 and 100") {
		t.Fatalf("rate 101: got %d %s", rec.Code, rec.Body.String())
	}
	if rec := put(map[string]any{"energy": map[string]any{"rate": 31, "currency": "JPY"}}); rec.Code != http.StatusOK {
		t.Fatalf("31 JPY: got %d %s", rec.Code, rec.Body.String())
	}
	if rec := put(map[string]any{"interface_mode": "advanced"}); rec.Code != http.StatusBadRequest ||
		!strings.Contains(rec.Body.String(), "interface_mode must be simple or full") {
		t.Fatalf("interface_mode advanced: got %d %s", rec.Code, rec.Body.String())
	}
	rec := put(map[string]any{"energy": map[string]any{"rate": 0.3, "currency": "EUR"}})
	if rec.Code != http.StatusOK {
		t.Fatalf("valid energy: got %d %s", rec.Code, rec.Body.String())
	}
	var stored struct {
		Preferences struct {
			Energy struct {
				Rate     float64 `json:"rate"`
				Currency string  `json:"currency"`
			} `json:"energy"`
		} `json:"preferences"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Preferences.Energy.Rate != 0.3 || stored.Preferences.Energy.Currency != "EUR" {
		t.Fatalf("energy not stored: %s", rec.Body.String())
	}
}
