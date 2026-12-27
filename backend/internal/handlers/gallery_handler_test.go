package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/middleware"
	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/Butterski/homelab-builder/backend/internal/testutil"
	"github.com/gin-gonic/gin"
)

func TestGalleryAdminRoute_RefusesNonAdmins(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tx := testutil.Tx(t)
	builds := services.NewBuildService(tx)
	gallery := services.NewGalleryService(tx, builds, services.NewIPService(tx))
	handler := NewGalleryHandler(gallery)
	owner := testutil.User(t, tx)
	build, err := builds.Create(owner.ID, services.SyncGraphInput{Name: "Lab"})
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	entry, err := gallery.Submit(build.ID, owner.ID, services.GallerySubmitInput{Title: "Pending lab"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}

	for _, tc := range []struct {
		admin bool
		want  int
	}{{false, http.StatusForbidden}, {true, http.StatusOK}} {
		user := testutil.User(t, tx)
		user.IsAdmin = tc.admin
		router := gin.New()
		router.Use(func(c *gin.Context) {
			c.Set("user", &user)
			c.Set("user_id", user.ID)
		})
		admin := router.Group("/api/admin", middleware.AdminRequired())
		admin.GET("/gallery", handler.AdminList)
		admin.GET("/gallery/:id", handler.AdminGet)

		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/admin/gallery", nil))
		if recorder.Code != tc.want {
			t.Fatalf("admin=%v: status %d, want %d", tc.admin, recorder.Code, tc.want)
		}

		// An admin reads a pending entry; anyone else is refused before the lookup.
		entryWant := http.StatusForbidden
		if tc.admin {
			entryWant = http.StatusOK
		}
		recorder = httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/admin/gallery/"+entry.ID.String(), nil))
		if recorder.Code != entryWant {
			t.Fatalf("admin=%v: entry status %d, want %d: %s", tc.admin, recorder.Code, entryWant, recorder.Body)
		}
	}
}
