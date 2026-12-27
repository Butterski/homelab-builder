package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/Butterski/homelab-builder/backend/internal/testutil"
	"github.com/gin-gonic/gin"
)

func TestPasteImportRefusesRandomText(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tx := testutil.Tx(t)
	t.Setenv("IPAM_URL", testutil.IPAMStub(t))
	builds := services.NewBuildService(tx)
	proposals := services.NewProposalService(tx, builds, services.NewIPService(tx))
	userID := testutil.User(t, tx).ID
	build, err := builds.Create(userID, services.SyncGraphInput{Name: "Lab"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}

	handler := NewPasteImportHandler(services.NewPasteImportService(tx, builds, proposals))
	router := gin.New()
	router.POST("/api/builds/:id/import-paste", func(c *gin.Context) { c.Set("user_id", userID) }, handler.Import)

	for _, format := range []string{"nmap", "compose", "opnsense", "pfsense"} {
		body, _ := json.Marshal(services.PasteImportRequest{Format: format, Text: "lorem ipsum dolor sit amet"})
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/builds/"+build.ID.String()+"/import-paste", bytes.NewReader(body)))
		var answer struct{ Error string }
		_ = json.Unmarshal(rec.Body.Bytes(), &answer)
		if rec.Code != http.StatusBadRequest || answer.Error == "" || answer.Error[0] < 'A' || answer.Error[0] > 'Z' {
			t.Fatalf("%s: %d %s", format, rec.Code, rec.Body.String())
		}
	}
}
