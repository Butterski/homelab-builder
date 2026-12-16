package services

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func TestSyncInputAsBuild_RoundTripChangesNothing(t *testing.T) {
	f := newProposalFixture(t)
	input, err := BuildToSyncInput(f.build)
	if err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	rebuilt, err := SyncInputAsBuild(f.build, input)
	if err != nil {
		t.Fatalf("rebuild: %v", err)
	}
	if diff := DiffBuilds(f.build, rebuilt); diff.Counts.Total != 0 || diff.Counts.IPChanges != 0 {
		t.Fatalf("a round trip must not differ: %+v", diff.Counts)
	}
	// A cable's id comes from its ends, so the next draft draws the same cable.
	again, _ := SyncInputAsBuild(f.build, input)
	if rebuilt.Edges[0].ID != again.Edges[0].ID {
		t.Fatal("a cable must keep its id from one draft to the next")
	}
}

func TestDraftTopology_ShowsTheChangesWithoutStoringThem(t *testing.T) {
	f := newProposalFixture(t)
	draft, diff, err := f.proposals.DraftTopology(f.build, f.userID, addNASOps())
	if err != nil {
		t.Fatalf("draft: %v", err)
	}
	if diff.Counts.NodesAdded != 1 || diff.Counts.ConnectionsAdded != 1 || diff.Counts.VMsAdded != 1 || len(draft.Nodes) != 3 {
		t.Fatalf("draft: %+v, %d nodes", diff.Counts, len(draft.Nodes))
	}
	if current := f.reload(t); len(current.Nodes) != 2 || current.Revision != f.build.Revision {
		t.Fatal("a draft must not touch the build")
	}
	// An operation that cannot apply is reported, not drafted.
	_, _, err = f.proposals.DraftTopology(f.build, f.userID, []TopologyOp{{Op: "connect", Source: "Switch", Target: "ghost"}})
	var opErr *OpError
	if !errors.As(err, &opErr) {
		t.Fatalf("want an OpError, got %v", err)
	}
}

func TestDescribeProposalOps_LabelsAndDependencies(t *testing.T) {
	f := newProposalFixture(t)
	proposal := f.propose(t, addNASOps()...)
	refreshed, err := f.proposals.Refresh(f.build.ID, proposal.ID, f.userID)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	list := refreshed.OpList
	if len(list) != 3 {
		t.Fatalf("op list: %+v", list)
	}
	labels := []string{list[0].Label, list[1].Label, list[2].Label}
	want := []string{`Add nas "Storage NAS"`, `Connect "Switch" and "Storage NAS"`, `Add "Jellyfin" on "Storage NAS"`}
	if !reflect.DeepEqual(labels, want) {
		t.Fatalf("labels:\n got %q\nwant %q", labels, want)
	}
	if !reflect.DeepEqual(list[1].DependsOn, []int{0}) || !reflect.DeepEqual(list[2].DependsOn, []int{0}) || len(list[0].DependsOn) != 0 {
		t.Fatalf("dependencies: %+v", list)
	}
	if len(list[1].NodeIDs) != 2 || list[2].NodeIDs[0] != list[0].NodeIDs[0] {
		t.Fatalf("touched nodes: %+v", list)
	}
	closure, err := DependencyClosure(list, []int{0})
	if err != nil || !reflect.DeepEqual(closure, []int{0, 1, 2}) {
		t.Fatalf("closure of [0]: %v, %v", closure, err)
	}
	if _, err := DependencyClosure(list, []int{3}); !errors.Is(err, ErrInvalidExclusion) {
		t.Fatalf("an index outside the proposal: %v", err)
	}
}

func TestApply_LeavesOutWhatTheOwnerExcluded(t *testing.T) {
	f := newProposalFixture(t)
	proposal := f.propose(t, addNASOps()...)

	preview, err := f.proposals.PreviewSubset(f.build.ID, proposal.ID, f.userID, []int{2})
	if err != nil {
		t.Fatalf("preview: %v", err)
	}
	var diff ProposalDiff
	_ = json.Unmarshal(preview.Diff, &diff)
	if diff.Counts.NodesAdded != 1 || diff.Counts.VMsAdded != 0 || !reflect.DeepEqual(preview.Excluded, []int{2}) {
		t.Fatalf("subset preview: %+v %v", diff.Counts, preview.Excluded)
	}
	if stored, _ := f.proposals.Get(f.build.ID, proposal.ID, f.userID); stored.Status != ProposalPending {
		t.Fatal("a preview must not settle the proposal")
	}

	build, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{Exclude: []int{2}})
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	nas := nodeByName(t, build, "Storage NAS")
	if len(nas.VirtualMachines) != 0 || len(build.Edges) != 2 {
		t.Fatalf("the NAS and its cable without the guest: %d guests, %d cables", len(nas.VirtualMachines), len(build.Edges))
	}
	applied, _ := f.proposals.Get(f.build.ID, proposal.ID, f.userID)
	if applied.Status != ProposalApplied || applied.StatusReason != "Applied 2 of 3 changes" || SummarizeProposal(applied).ExcludedOps[0] != 2 {
		t.Fatalf("applied proposal: %s %q %s", applied.Status, applied.StatusReason, applied.ExcludedOps)
	}
	if labels := f.proposals.ExcludedLabels(proposal.ID, f.userID); len(labels) != 1 || labels[0] != `Add "Jellyfin" on "Storage NAS"` {
		t.Fatalf("excluded labels: %q", labels)
	}
}

func TestApply_RefusesAnExclusionThatLeavesNothing(t *testing.T) {
	f := newProposalFixture(t)
	proposal := f.propose(t, addNASOps()...)
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{Exclude: []int{0}}); !errors.Is(err, ErrInvalidExclusion) {
		t.Fatalf("excluding everything: %v", err)
	}
	if _, err := f.proposals.PreviewSubset(f.build.ID, proposal.ID, f.userID, []int{0, 1, 2}); !errors.Is(err, ErrInvalidExclusion) {
		t.Fatalf("previewing nothing: %v", err)
	}
}

func TestApply_ASubsetThatDoesNotFitKeepsTheProposalPending(t *testing.T) {
	f := newProposalFixture(t)
	// The new server takes the router port the switch gives up: without the
	// first operation that port is still in use.
	ops := []TopologyOp{
		{Op: "disconnect", Source: "Router", Target: "Switch"},
		{Op: "add_node", Ref: "srv", Type: "server_v2", Name: strPtr("Server")},
		{Op: "connect", Source: "Router", Target: "srv", SourceHandle: "eth0"},
	}
	proposal := f.propose(t, ops...)

	_, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{Exclude: []int{0}})
	if !errors.Is(err, ErrSubsetInvalid) {
		t.Fatalf("want ErrSubsetInvalid, got %v", err)
	}
	if stored, _ := f.proposals.Get(f.build.ID, proposal.ID, f.userID); stored.Status != ProposalPending {
		t.Fatalf("the proposal must stay pending: %s", stored.Status)
	}
	if current := f.reload(t); current.Revision != f.build.Revision {
		t.Fatal("nothing may be written")
	}
}

func TestApply_AutomaticOnlyWhenTheOwnerAllowsAndItIsSafe(t *testing.T) {
	f := newProposalFixture(t)
	chat := func(ops ...TopologyOp) *models.BuildProposal {
		proposal, err := f.proposals.Propose(ProposeInput{BuildID: f.build.ID, UserID: f.userID, Source: ProposalSourceChat, Ops: ops})
		if err != nil {
			t.Fatalf("propose: %v", err)
		}
		return proposal
	}
	proposal := chat(addNASOps()...)
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{Auto: true}); !errors.Is(err, ErrNotAutoEligible) {
		t.Fatalf("auto-apply is off: %v", err)
	}

	on := true
	if _, err := NewAssistantBuildSettingsService(f.tx).Update(f.userID, f.build.ID, UpdateBuildAssistantInput{AutoApply: &on}); err != nil {
		t.Fatalf("turn auto-apply on: %v", err)
	}
	removal := chat(TopologyOp{Op: "remove_node", Node: "Switch"})
	if ok, reason := AutoApplyCheck(removal); ok || reason != "it removes something" {
		t.Fatalf("check of a removal: %v %q", ok, reason)
	}
	if _, _, err := f.proposals.Apply(f.build.ID, removal.ID, f.userID, ApplyProposalOptions{Auto: true}); !errors.Is(err, ErrNotAutoEligible) {
		t.Fatalf("a removal is never applied automatically: %v", err)
	}

	proposal = chat(addNASOps()...)
	if _, _, err := f.proposals.Apply(f.build.ID, proposal.ID, f.userID, ApplyProposalOptions{Auto: true}); err != nil {
		t.Fatalf("auto-apply: %v", err)
	}
	var events int64
	f.tx.Model(&models.Event{}).Where("user_id = ? AND event_type = ?", f.userID, "proposal.auto_applied").Count(&events)
	if events != 1 {
		t.Fatalf("an automatic apply is recorded as such: %d events", events)
	}
}

func TestAssistantBuildSettings_OwnerOnlyAndLimited(t *testing.T) {
	f := newProposalFixture(t)
	service := NewAssistantBuildSettingsService(f.tx)

	settings, err := service.Get(f.userID, f.build.ID)
	if err != nil || settings.AutoApply || settings.Rules != "" || settings.BuildID != f.build.ID {
		t.Fatalf("defaults: %+v, %v", settings, err)
	}
	stranger := newTestUser(t, f.tx).ID
	if _, err := service.Get(stranger, f.build.ID); !errors.Is(err, ErrBuildNotFound) {
		t.Fatalf("a foreign build: %v", err)
	}
	long := strings.Repeat("x", MaxAssistantRulesChars+1)
	if _, err := service.Update(f.userID, f.build.ID, UpdateBuildAssistantInput{Rules: &long}); !errors.Is(err, ErrAssistantInput) {
		t.Fatalf("rules too long: %v", err)
	}

	rules, on := "  Only fanless hardware.  ", true
	if _, err := service.Update(f.userID, f.build.ID, UpdateBuildAssistantInput{Rules: &rules, AutoApply: &on}); err != nil {
		t.Fatalf("update: %v", err)
	}
	off := false
	if _, err := service.Update(f.userID, f.build.ID, UpdateBuildAssistantInput{AutoApply: &off}); err != nil {
		t.Fatalf("second update: %v", err)
	}
	stored, _ := service.Get(f.userID, f.build.ID)
	if stored.Rules != "Only fanless hardware." || stored.AutoApply {
		t.Fatalf("round trip: %+v", stored)
	}
}
