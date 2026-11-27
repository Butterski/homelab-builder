package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Butterski/hlbipam/internal/models"
)

func TestZonesListsTheDefaults(t *testing.T) {
	mux := http.NewServeMux()
	RegisterRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/zones", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var body models.ZonesResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.HostStart != 100 {
		t.Fatalf("expected host_start 100, got %d", body.HostStart)
	}
	if got := body.Zones["switch"]; got != (models.ZoneOverride{BaseOffset: 10, Step: 1}) {
		t.Fatalf("unexpected switch zone: %+v", got)
	}
	if got := body.Zones["nas"]; got != (models.ZoneOverride{BaseOffset: 100, Step: 10, CanHostVMs: true}) {
		t.Fatalf("unexpected nas zone: %+v", got)
	}
}
