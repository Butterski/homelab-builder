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
	"github.com/google/uuid"
)

func TestBuildHandler_Versions(t *testing.T) {
	t.Setenv("IPAM_URL", testutil.IPAMStub(t))
	tx := testutil.Tx(t)
	buildSvc := services.NewBuildService(tx)
	ipSvc := services.NewIPService(tx)
	versions := services.NewBuildVersionService(tx, buildSvc, ipSvc)
	handler := NewBuildHandler(buildSvc, ipSvc, versions)

	owner := testutil.User(t, tx)
	created, err := buildSvc.Create(owner.ID, services.SyncGraphInput{Name: "Versions"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	build, err := buildSvc.UpdateAndCalculate(created.ID, owner.ID, services.SyncGraphInput{
		Name: "Versions", Revision: created.Revision,
		Nodes: []services.NodeDTO{{ID: uuid.NewString(), Type: "router", Name: "Router", IP: "192.168.1.1", Details: map[string]any{}}},
	}, ipSvc)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	version, err := versions.CreateNamed(build.ID, owner.ID, "First")
	if err != nil {
		t.Fatalf("named version: %v", err)
	}

	call := func(userID uuid.UUID, method, path string, params gin.Params, body any, run func(*gin.Context)) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req, _ := http.NewRequest(method, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		ctx, _ := ginCreateTestContext(recorder, req)
		ctx.Params = params
		ctx.Set("user_id", userID)
		run(ctx)
		return recorder
	}
	buildParam := gin.Params{{Key: "id", Value: build.ID.String()}}

	stranger := testutil.User(t, tx)
	if recorder := call(stranger.ID, http.MethodGet, "/", buildParam, nil, handler.ListVersions); recorder.Code != http.StatusNotFound {
		t.Fatalf("another account's build is not found, got %d", recorder.Code)
	}
	recorder := call(owner.ID, http.MethodGet, "/", buildParam, nil, handler.ListVersions)
	var list struct {
		Versions []services.VersionSummary `json:"versions"`
		Limits   map[string]int            `json:"limits"`
	}
	if recorder.Code != http.StatusOK || json.Unmarshal(recorder.Body.Bytes(), &list) != nil || len(list.Versions) != 1 || list.Limits["named"] != 100 {
		t.Fatalf("list: %d %s", recorder.Code, recorder.Body.String())
	}

	restoreParams := append(buildParam, gin.Param{Key: "vid", Value: version.ID.String()})
	recorder = call(owner.ID, http.MethodPost, "/", restoreParams, map[string]any{"revision": build.Revision - 1}, handler.RestoreVersion)
	var conflict struct {
		Error string          `json:"error"`
		Build json.RawMessage `json:"build"`
	}
	if recorder.Code != http.StatusConflict || json.Unmarshal(recorder.Body.Bytes(), &conflict) != nil || len(conflict.Build) == 0 {
		t.Fatalf("a stale restore is a 409 with the build, got %d %s", recorder.Code, recorder.Body.String())
	}

	recorder = call(owner.ID, http.MethodPost, "/", restoreParams, map[string]any{"revision": build.Revision}, handler.RestoreVersion)
	if recorder.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", recorder.Code, recorder.Body.String())
	}
	if recorder := call(owner.ID, http.MethodPost, "/", buildParam, map[string]any{"name": ""}, handler.CreateVersion); recorder.Code != http.StatusBadRequest {
		t.Fatalf("an empty name is a 400, got %d", recorder.Code)
	}
}
