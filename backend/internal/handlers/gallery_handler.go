package handlers

import (
	"errors"
	"log"
	"net/http"
	"strconv"

	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/gin-gonic/gin"
)

type GalleryHandler struct {
	svc *services.GalleryService
}

func NewGalleryHandler(svc *services.GalleryService) *GalleryHandler {
	return &GalleryHandler{svc: svc}
}

func respondGalleryError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrGalleryInput):
		c.JSON(http.StatusBadRequest, gin.H{"error": services.GalleryInputReason(err)})
	case errors.Is(err, services.ErrGalleryNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Gallery entry not found"})
	case errors.Is(err, services.ErrBuildNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Build not found"})
	default:
		log.Printf("gallery: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Gallery request failed"})
	}
}

func (h *GalleryHandler) Submit(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	buildID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var input services.GallerySubmitInput
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	entry, err := h.svc.Submit(buildID, userID, input)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusCreated, entry)
}

func (h *GalleryHandler) ForBuild(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	buildID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	entry, err := h.svc.ForBuild(buildID, userID)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"entry": entry})
}

func (h *GalleryHandler) Withdraw(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	buildID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	if err := h.svc.Withdraw(buildID, userID); err != nil {
		respondGalleryError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *GalleryHandler) Fork(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	entryID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	build, err := h.svc.Fork(entryID, userID)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusCreated, build)
}

func (h *GalleryHandler) List(c *gin.Context) {
	offset, _ := strconv.Atoi(c.Query("offset"))
	limit, _ := strconv.Atoi(c.Query("limit"))
	cards, total, err := h.svc.ListApproved(c.Query("kind"), limit, offset)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"entries": cards, "total": total})
}

func (h *GalleryHandler) Get(c *gin.Context) {
	entryID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	view, err := h.svc.Get(entryID)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, view)
}

// AdminGet is an entry in any status with its build, so an admin can look at
// what they are about to approve.
func (h *GalleryHandler) AdminGet(c *gin.Context) {
	entryID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	view, err := h.svc.AdminGet(entryID)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, view)
}

func (h *GalleryHandler) AdminList(c *gin.Context) {
	cards, err := h.svc.ModerationQueue(c.Query("status"))
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": cards})
}

type galleryModerationRequest struct {
	Action string `json:"action"`
	Note   string `json:"note"`
}

func (h *GalleryHandler) AdminModerate(c *gin.Context) {
	reviewerID, ok := currentUser(c)
	if !ok {
		return
	}
	entryID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	var input galleryModerationRequest
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}
	entry, err := h.svc.Moderate(entryID, reviewerID, input.Action, input.Note)
	if err != nil {
		respondGalleryError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": entry})
}

type SharePreviewHandler struct {
	svc *services.SharePreviewService
}

func NewSharePreviewHandler(svc *services.SharePreviewService) *SharePreviewHandler {
	return &SharePreviewHandler{svc: svc}
}

func writePreview(c *gin.Context, png []byte, etag string, err error) {
	if err != nil {
		if errors.Is(err, services.ErrBuildNotFound) || errors.Is(err, services.ErrGalleryNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "Preview not found"})
			return
		}
		log.Printf("preview: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Preview failed"})
		return
	}
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, max-age=600")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Data(http.StatusOK, "image/png", png)
}

func (h *SharePreviewHandler) SharedPNG(c *gin.Context) {
	png, etag, err := h.svc.SharedPNG(c.Param("token"))
	writePreview(c, png, etag, err)
}

func (h *SharePreviewHandler) GalleryPNG(c *gin.Context) {
	entryID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	png, etag, err := h.svc.GalleryPNG(entryID)
	writePreview(c, png, etag, err)
}

// Meta answers nginx's SSI include with the <head> tags of the page the
// browser or crawler asked for.
func (h *SharePreviewHandler) Meta(c *gin.Context) {
	origin := h.svc.Origin(c.GetHeader("X-Forwarded-Proto"), c.Request.Host)
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(h.svc.MetaFor(c.GetHeader("X-Original-URI"), origin)))
}
