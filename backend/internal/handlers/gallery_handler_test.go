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
	handler := NewGalleryHandler(services.NewGalleryService(tx, builds, services.NewIPService(tx)))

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

		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/admin/gallery", nil))
		if recorder.Code != tc.want {
			t.Fatalf("admin=%v: status %d, want %d", tc.admin, recorder.Code, tc.want)
		}
	}
}
