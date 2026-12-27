package handlers

import (
	"errors"
	"log"
	"net/http"

	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// respondVersionError maps the errors of the version routes.
func respondVersionError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrBuildNotFound), errors.Is(err, services.ErrVersionNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Version not found"})
	case errors.Is(err, services.ErrVersionInput):
		c.JSON(http.StatusBadRequest, gin.H{"code": "invalid", "error": err.Error()})
	case errors.Is(err, services.ErrVersionLimit):
		c.JSON(http.StatusConflict, gin.H{"code": "version_limit", "error": "A project keeps at most 100 named versions. Delete one first."})
	default:
		log.Printf("Version request failed: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to read or write versions"})
	}
}

// versionParams reads the caller, the build and, when named, the version.
func versionParams(c *gin.Context, withVersion bool) (userID, buildID, versionID uuid.UUID, ok bool) {
	if userID, ok = currentUser(c); !ok {
		return
	}
	if buildID, ok = uuidParam(c, "id"); !ok {
		return
	}
	if withVersion {
		versionID, ok = uuidParam(c, "vid")
	}
	return
}

// ListVersions answers GET /builds/:id/versions.
func (h *BuildHandler) ListVersions(c *gin.Context) {
	userID, buildID, _, ok := versionParams(c, false)
	if !ok {
		return
	}
	versions, err := h.versions.List(buildID, userID)
	if err != nil {
		respondVersionError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"versions": versions,
		"limits":   gin.H{"checkpoints": services.KeptCheckpoints, "named": services.MaxNamedVersions},
	})
}

type versionNameRequest struct {
	Name string `json:"name"`
}

// CreateVersion answers POST /builds/:id/versions.
func (h *BuildHandler) CreateVersion(c *gin.Context) {
	userID, buildID, _, ok := versionParams(c, false)
	if !ok {
		return
	}
	var req versionNameRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "invalid", "error": err.Error()})
		return
	}
	version, err := h.versions.CreateNamed(buildID, userID, req.Name)
	if err != nil {
		respondVersionError(c, err)
		return
	}
	c.JSON(http.StatusCreated, version)
}

// RenameVersion answers PATCH /builds/:id/versions/:vid.
func (h *BuildHandler) RenameVersion(c *gin.Context) {
	userID, buildID, versionID, ok := versionParams(c, true)
	if !ok {
		return
	}
	var req versionNameRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "invalid", "error": err.Error()})
		return
	}
	version, err := h.versions.Rename(buildID, versionID, userID, req.Name)
	if err != nil {
		respondVersionError(c, err)
		return
	}
	c.JSON(http.StatusOK, version)
}

// DeleteVersion answers DELETE /builds/:id/versions/:vid.
func (h *BuildHandler) DeleteVersion(c *gin.Context) {
	userID, buildID, versionID, ok := versionParams(c, true)
	if !ok {
		return
	}
	if err := h.versions.Delete(buildID, versionID, userID); err != nil {
		respondVersionError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// CompareVersions answers GET /builds/:id/versions/compare?from=&to=.
func (h *BuildHandler) CompareVersions(c *gin.Context) {
	userID, buildID, _, ok := versionParams(c, false)
	if !ok {
		return
	}
	comparison, err := h.versions.Compare(buildID, userID, c.Query("from"), c.Query("to"))
	if err != nil {
		respondVersionError(c, err)
		return
	}
	c.JSON(http.StatusOK, comparison)
}

// RestoreVersion answers POST /builds/:id/versions/:vid/restore like a save.
func (h *BuildHandler) RestoreVersion(c *gin.Context) {
	userID, buildID, versionID, ok := versionParams(c, true)
	if !ok {
		return
	}
	var req struct {
		Revision uint64 `json:"revision"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	build, err := h.versions.Restore(buildID, versionID, userID, req.Revision)
	if errors.Is(err, services.ErrBuildNotFound) || errors.Is(err, services.ErrVersionNotFound) {
		respondVersionError(c, err)
		return
	}
	h.respondSaved(c, buildID, build, err)
}

// Traffic answers GET /builds/:id/traffic: the zones of the build, which may
// reach which, and what the rules cut off. Owner only, with a session.
func (h *BuildHandler) Traffic(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	if _, ok := h.ownedBuild(c, id, userID); !ok {
		return
	}
	report, err := h.ipService.TrafficReport(id)
	if err != nil {
		log.Printf("Traffic matrix of build %s failed: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to read the traffic matrix"})
		return
	}
	c.JSON(http.StatusOK, report)
}

// Backups answers GET /builds/:id/backups: what holds data, which jobs copy it
// where, and what the 3-2-1 rule still misses. Owner only, with a session.
func (h *BuildHandler) Backups(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	id, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	build, ok := h.ownedBuild(c, id, userID)
	if !ok {
		return
	}
	c.JSON(http.StatusOK, services.BackupReportFor(build))
}
