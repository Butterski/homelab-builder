package handlers

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/services"
	"github.com/gin-gonic/gin"
)

// maxPasteBody caps a pasted scan or config file: 2 MB of text plus the JSON around it.
const maxPasteBody = 2*1024*1024 + 64*1024

// PasteImportHandler turns pasted output of nmap, Docker Compose, OPNsense or
// pfSense into a proposal for the build.
type PasteImportHandler struct {
	imports *services.PasteImportService
}

func NewPasteImportHandler(imports *services.PasteImportService) *PasteImportHandler {
	return &PasteImportHandler{imports: imports}
}

// Import serves POST /api/builds/:id/import-paste.
func (h *PasteImportHandler) Import(c *gin.Context) {
	userID, ok := currentUser(c)
	if !ok {
		return
	}
	buildID, ok := uuidParam(c, "id")
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxPasteBody)
	var req services.PasteImportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "The request is not valid or too large."})
		return
	}
	result, err := h.imports.Import(userID, buildID, req)
	var input *services.PasteInputError
	switch {
	case err == nil:
		c.JSON(http.StatusOK, result)
	case errors.As(err, &input):
		c.JSON(http.StatusBadRequest, gin.H{"error": capitalise(input.Reason)})
	case errors.Is(err, services.ErrBuildNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "Build not found"})
	case services.IsTopologyRejection(err):
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
	default:
		log.Printf("Paste import into build %s failed: %v", buildID, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to import"})
	}
}

func capitalise(text string) string {
	text = strings.TrimSpace(text)
	first, size := utf8.DecodeRuneInString(text)
	if size == 0 {
		return text
	}
	return string(unicode.ToUpper(first)) + text[size:]
}
