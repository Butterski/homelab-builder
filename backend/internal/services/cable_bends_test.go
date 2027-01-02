package services

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// saveBent saves the fixture's build with its one cable bent.
func (f *proposalFixture) saveBent(t *testing.T, bends []models.CableBend) (*models.Build, error) {
	t.Helper()
	input, err := BuildToSyncInput(f.reload(t))
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	input.Edges[0].Bends = bends
	return f.builds.UpdateAndCalculate(f.build.ID, f.userID, input, f.ip)
}

func TestCableBends_StayWithTheCable(t *testing.T) {
	f := newProposalFixture(t)
	bends := []models.CableBend{{X: 0, Y: 71}, {X: -36, Y: 71}}
	saved, err := f.saveBent(t, bends)
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	wantBent := func(what string, build *models.Build) {
		t.Helper()
		for _, edge := range build.Edges {
			if edge.SourceHandle == "eth0" && reflect.DeepEqual(edge.Bends, bends) {
				return
			}
		}
		t.Fatalf("%s lost the bends: %+v", what, build.Edges)
	}
	wantBent("a save", saved)
	wantBent("a reload", f.reload(t))

	duplicate, err := f.builds.Duplicate(f.build.ID, f.userID)
	if err != nil {
		t.Fatalf("duplicate: %v", err)
	}
	wantBent("a duplicate", duplicate)

	// A model never sets bends; what it changes elsewhere leaves them alone.
	proposal := f.propose(t, addNASOps()...)
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{}); err != nil {
		t.Fatalf("apply: %v", err)
	}
	wantBent("an applied proposal", f.reload(t))

	named, err := f.versions().CreateNamed(f.build.ID, f.userID, "Bent")
	if err != nil {
		t.Fatalf("version: %v", err)
	}
	straight, err := f.saveBent(t, nil)
	if err != nil {
		t.Fatalf("straighten: %v", err)
	}
	if edges := f.reload(t).Edges; edges[0].Bends != nil || edges[1].Bends != nil {
		t.Fatalf("the bends were not taken away: %+v", edges)
	}
	restored, err := f.versions().Restore(f.build.ID, named.ID, f.userID, straight.Revision)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	wantBent("a restored version", restored)
}

func TestCableBends_AreLimited(t *testing.T) {
	f := newProposalFixture(t)
	if _, err := f.saveBent(t, make([]models.CableBend, maxCableBends)); err != nil {
		t.Fatalf("the most bends allowed: %v", err)
	}
	_, err := f.saveBent(t, make([]models.CableBend, maxCableBends+1))
	if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), "bends") {
		t.Fatalf("too many bends should be refused, got %v", err)
	}
}
