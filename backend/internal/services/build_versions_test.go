package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/google/uuid"
)

func (f *proposalFixture) versions() *BuildVersionService {
	return NewBuildVersionService(f.tx, f.builds, f.ip)
}

// saveWithNAS saves the build with one more device cabled to the switch.
func (f *proposalFixture) saveWithNAS(t *testing.T) *models.Build {
	t.Helper()
	input, err := BuildToSyncInput(f.reload(t))
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	nas := uuid.NewString()
	input.Nodes = append(input.Nodes, NodeDTO{ID: nas, Type: "nas", Name: "NAS", X: 80, Y: 600, Details: map[string]any{}})
	input.Edges = append(input.Edges, EdgeDTO{Source: f.sw, SourceHandle: fmt.Sprintf("eth%d", len(input.Edges)), Target: nas, TargetHandle: TargetHandle, Type: "ethernet"})
	saved, err := f.builds.UpdateAndCalculate(f.build.ID, f.userID, input, f.ip)
	if err != nil {
		t.Fatalf("save with NAS: %v", err)
	}
	return saved
}

func (f *proposalFixture) listVersions(t *testing.T) []VersionSummary {
	t.Helper()
	list, err := f.versions().List(f.build.ID, f.userID)
	if err != nil {
		t.Fatalf("list versions: %v", err)
	}
	return list
}

func TestVersions_CheckpointOnSave(t *testing.T) {
	f := newProposalFixture(t)
	// The fixture's first save started from an empty build: nothing to keep.
	if list := f.listVersions(t); len(list) != 0 {
		t.Fatalf("an empty build needs no checkpoint, got %+v", list)
	}

	f.saveWithNAS(t)
	list := f.listVersions(t)
	if len(list) != 1 || list[0].Kind != VersionCheckpoint || list[0].Reason != VersionReasonEditing {
		t.Fatalf("want one editing checkpoint, got %+v", list)
	}
	if list[0].Revision != f.build.Revision || list[0].Devices != 2 || list[0].Connections != 1 {
		t.Fatalf("the checkpoint is the build before the save: %+v (revision %d)", list[0], f.build.Revision)
	}

	f.saveWithNAS(t)
	if list := f.listVersions(t); len(list) != 1 {
		t.Fatalf("a second save within the interval takes no checkpoint, got %d", len(list))
	}
}

func TestVersions_NamedLimitAndRename(t *testing.T) {
	f := newProposalFixture(t)
	versions := f.versions()

	if _, err := versions.CreateNamed(f.build.ID, f.userID, "   "); !errors.Is(err, ErrVersionInput) {
		t.Fatalf("an empty name is refused, got %v", err)
	}
	if _, err := versions.CreateNamed(f.build.ID, uuid.New(), "Mine"); !errors.Is(err, ErrBuildNotFound) {
		t.Fatalf("another account cannot name versions, got %v", err)
	}
	first, err := versions.CreateNamed(f.build.ID, f.userID, " Before NAS ")
	if err != nil || first.Name != "Before NAS" || first.Kind != VersionNamed || first.Devices != 2 {
		t.Fatalf("create named: %+v %v", first, err)
	}
	for i := 1; i < MaxNamedVersions; i++ {
		if _, err := versions.CreateNamed(f.build.ID, f.userID, "v"); err != nil {
			t.Fatalf("named version %d: %v", i+1, err)
		}
	}
	if _, err := versions.CreateNamed(f.build.ID, f.userID, "one too many"); !errors.Is(err, ErrVersionLimit) {
		t.Fatalf("the 101st named version is refused, got %v", err)
	}

	if err := versions.Delete(f.build.ID, first.ID, f.userID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	checkpoint, err := f.builds.recordVersionTx(f.tx, f.build.ID, VersionCheckpoint, VersionReasonEditing, "", false)
	if err != nil {
		t.Fatalf("record checkpoint: %v", err)
	}
	kept, err := versions.Rename(f.build.ID, checkpoint.ID, f.userID, "Kept")
	if err != nil || kept.Kind != VersionNamed || kept.Reason != "" || kept.Name != "Kept" {
		t.Fatalf("keeping a checkpoint makes it named: %+v %v", kept, err)
	}
	if _, err := versions.Rename(f.build.ID, uuid.New(), f.userID, "x"); !errors.Is(err, ErrVersionNotFound) {
		t.Fatalf("a missing version: %v", err)
	}
}

func TestVersions_CheckpointsArePruned(t *testing.T) {
	f := newProposalFixture(t)
	for range 60 {
		if _, err := f.builds.recordVersionTx(f.tx, f.build.ID, VersionCheckpoint, VersionReasonEditing, "", false); err != nil {
			t.Fatalf("record: %v", err)
		}
	}
	if _, err := f.versions().CreateNamed(f.build.ID, f.userID, "Named"); err != nil {
		t.Fatalf("named: %v", err)
	}
	checkpoints := 0
	for _, version := range f.listVersions(t) {
		if version.Kind == VersionCheckpoint {
			checkpoints++
		}
	}
	if checkpoints != KeptCheckpoints {
		t.Fatalf("want %d checkpoints, got %d", KeptCheckpoints, checkpoints)
	}
}

func TestVersions_CompareWithNow(t *testing.T) {
	f := newProposalFixture(t)
	versions := f.versions()
	named, err := versions.CreateNamed(f.build.ID, f.userID, "Before NAS")
	if err != nil {
		t.Fatalf("named: %v", err)
	}
	f.saveWithNAS(t)

	if _, err := versions.Compare(f.build.ID, f.userID, VersionCurrent, VersionCurrent); !errors.Is(err, ErrVersionInput) {
		t.Fatalf("comparing a version with itself is refused, got %v", err)
	}
	// Either order gives older → newer.
	comparison, err := versions.Compare(f.build.ID, f.userID, VersionCurrent, named.ID.String())
	if err != nil {
		t.Fatalf("compare: %v", err)
	}
	var diff ProposalDiff
	if err := json.Unmarshal(comparison.Diff, &diff); err != nil {
		t.Fatalf("diff: %v", err)
	}
	if diff.Counts.NodesAdded != 1 || diff.Counts.NodesRemoved != 0 {
		t.Fatalf("want one device added, got %+v", diff.Counts)
	}
	if comparison.From.ID != named.ID.String() || comparison.From.Label != "Before NAS" || comparison.To.ID != VersionCurrent || comparison.To.Label != "Now" {
		t.Fatalf("sides: %+v → %+v", comparison.From, comparison.To)
	}
	if len(comparison.Base.Nodes) != 2 || len(comparison.Preview.Build.Nodes) != 3 || comparison.Base.Revision != named.Revision {
		t.Fatalf("base has %d nodes (revision %d), preview %d", len(comparison.Base.Nodes), comparison.Base.Revision, len(comparison.Preview.Build.Nodes))
	}
}

func TestVersions_Restore(t *testing.T) {
	f := newProposalFixture(t)
	versions := f.versions()
	named, err := versions.CreateNamed(f.build.ID, f.userID, "Before NAS")
	if err != nil {
		t.Fatalf("named: %v", err)
	}
	withNAS := f.saveWithNAS(t)
	renamed, err := f.builds.Rename(f.build.ID, f.userID, "Renamed", withNAS.Revision)
	if err != nil {
		t.Fatalf("rename: %v", err)
	}
	before := len(f.listVersions(t))

	if _, err := versions.Restore(f.build.ID, named.ID, f.userID, renamed.Revision-1); !errors.Is(err, ErrBuildRevisionConflict) {
		t.Fatalf("a stale revision is a conflict, got %v", err)
	}
	if after := len(f.listVersions(t)); after != before {
		t.Fatalf("a refused restore writes nothing: %d versions before, %d after", before, after)
	}
	if nodes := len(f.reload(t).Nodes); nodes != 3 {
		t.Fatalf("a refused restore keeps the build, got %d nodes", nodes)
	}

	restored, err := versions.Restore(f.build.ID, named.ID, f.userID, renamed.Revision)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if len(restored.Nodes) != 2 || len(restored.Edges) != 1 || restored.Name != "Renamed" || restored.Revision != renamed.Revision+1 {
		t.Fatalf("restored build: %d nodes, %d edges, name %q, revision %d", len(restored.Nodes), len(restored.Edges), restored.Name, restored.Revision)
	}
	list := f.listVersions(t)
	if list[0].Reason != VersionReasonBeforeRestore || list[0].Devices != 3 {
		t.Fatalf("the build before the restore is kept: %+v", list[0])
	}
}

func TestVersions_CheckpointBeforeApply(t *testing.T) {
	f := newProposalFixture(t)
	proposal := f.propose(t, addNASOps()...)
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{}); err != nil {
		t.Fatalf("apply: %v", err)
	}
	list := f.listVersions(t)
	if len(list) != 1 || list[0].Reason != VersionReasonBeforeApply || list[0].Devices != 2 {
		t.Fatalf("want one checkpoint before the apply, got %+v", list)
	}
}
