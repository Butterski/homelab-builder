package assistant

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/llm"
	"github.com/Butterski/homelab-builder/backend/internal/services"
)

// addNASWithGuestArgs is the NAS proposal with a third operation that needs
// the first: a guest on the new NAS.
func addNASWithGuestArgs(e *agentEnv) map[string]any {
	args := addNASArgs(e.build.ID)
	args["operations"] = append(args["operations"].([]any),
		map[string]any{"op": "add_vm", "host": "nas", "name": "Jellyfin", "type": "container"})
	return args
}

func indexOf(events []Event, eventType string, after int) int {
	for i := after; i < len(events); i++ {
		if events[i].Type == eventType {
			return i
		}
	}
	return -1
}

func TestAgent_DraftsAProposalWhileItIsWritten(t *testing.T) {
	e := newAgentEnv(t)
	e.provider.turns = []scriptedTurn{
		callTool("", "toolu_1", "propose_changes", addNASWithGuestArgs(e)),
		say("Proposed."),
	}

	events := e.chat(t, "Add a NAS with Jellyfin")

	drafts := eventsOf(t, events, EventDraft)
	if len(drafts) == 0 {
		t.Fatalf("no draft while the proposal was written: %s", eventTypes(events))
	}
	last := drafts[len(drafts)-1]
	if last["operations"] != float64(3) || last["error"] != nil {
		t.Fatalf("the last draft should hold all three operations: %v", last)
	}
	counts := last["diff"].(map[string]any)["counts"].(map[string]any)
	if counts["nodes_added"] != float64(1) || counts["vms_added"] != float64(1) || counts["connections_added"] != float64(1) {
		t.Fatalf("draft diff: %v", counts)
	}
	if build := last["build"].(map[string]any); len(build["nodes"].([]any)) != 3 {
		t.Fatalf("the draft build should have the new NAS: %v", build["nodes"])
	}
	// Every draft comes before the call runs, none after the proposal.
	call := indexOf(events, EventToolCall, 0)
	proposal := indexOf(events, EventProposal, 0)
	for i, event := range events {
		if event.Type == EventDraft && (i > call || i > proposal) {
			t.Fatalf("a draft arrived after the call started: %s", eventTypes(events))
		}
	}
	// A draft is shown only; nothing was stored but the real proposal.
	var proposals int64
	e.tx.Table("build_proposals").Where("build_id = ?", e.build.ID).Count(&proposals)
	if proposals != 1 {
		t.Fatalf("drafts must not be stored: %d proposals", proposals)
	}
}

func TestAgent_SteerReachesTheModelBeforeItsNextStep(t *testing.T) {
	e := newAgentEnv(t)
	e.provider.onStream = func(step int) {
		if step == 0 {
			if err := e.agent.Steer(e.userID, e.build.ID, "also add a UPS"); err != nil {
				t.Errorf("steer: %v", err)
			}
		}
	}
	e.provider.turns = []scriptedTurn{
		callTool("", "toolu_1", "get_build", map[string]any{"build_id": e.build.ID.String()}),
		say("Adding a UPS too."),
	}

	events := e.chat(t, "Add a NAS")

	if got := eventTypes(events); got != "turn_start tool_pending tool_call tool_result steer text_delta done" {
		t.Fatalf("events: %s", got)
	}
	if steer := eventData(t, events, EventSteer); steer["text"] != "also add a UPS" || steer["message_id"] == "" {
		t.Fatalf("steer event: %v", steer)
	}
	messages := e.provider.requests[1].Messages
	roles := []string{}
	for _, message := range messages {
		roles = append(roles, message.Role)
	}
	if strings.Join(roles, " ") != "user assistant tool user" || !strings.HasSuffix(messages[3].Text, "also add a UPS") ||
		!strings.HasPrefix(messages[3].Text, steerMarker) {
		t.Fatalf("the steer should follow the tool results: %v %q", roles, messages[len(messages)-1].Text)
	}

	view, _ := e.agent.Thread(e.userID, e.build.ID)
	steered := 0
	for _, message := range view.Messages {
		if message.Steered {
			steered++
			if message.Parts[0].Text != "also add a UPS" {
				t.Fatalf("steered message: %+v", message)
			}
		}
	}
	if steered != 1 {
		t.Fatalf("the thread should mark one steered message: %+v", view.Messages)
	}
}

func TestAgent_SteerAfterAFinalReplyContinuesTheTurn(t *testing.T) {
	e := newAgentEnv(t)
	e.provider.onStream = func(step int) {
		if step == 0 {
			_ = e.agent.Steer(e.userID, e.build.ID, "and a second switch")
		}
	}
	e.provider.turns = []scriptedTurn{say("Here is a plan."), say("Second switch noted.")}

	events := e.chat(t, "Plan something")

	if len(e.provider.requests) != 2 {
		t.Fatalf("the turn should go on for the steer: %d calls", len(e.provider.requests))
	}
	if got := eventTypes(events); got != "turn_start text_delta steer text_delta done" {
		t.Fatalf("events: %s", got)
	}
	// With nothing running, a steer is refused so the client sends it normally.
	if err := e.agent.Steer(e.userID, e.build.ID, "late"); err != ErrNotRunning {
		t.Fatalf("steer with no turn: %v", err)
	}
}

func TestAgent_AskUserEndsTheTurnWithAQuestion(t *testing.T) {
	e := newAgentEnv(t)
	e.provider.turns = []scriptedTurn{
		callTool("", "toolu_q", "ask_user", map[string]any{
			"question": "What is your budget?",
			"options":  []any{map[string]any{"label": "Under 300"}, map[string]any{"label": "300 to 800"}, map[string]any{"label": "More", "description": "Rack gear"}},
		}),
	}

	events := e.chat(t, "Build me a homelab")

	if got := eventTypes(events); got != "turn_start tool_pending tool_call tool_result question done" {
		t.Fatalf("events: %s", got)
	}
	if len(e.provider.requests) != 1 {
		t.Fatalf("no model call may follow a question: %d calls", len(e.provider.requests))
	}
	question := eventData(t, events, EventQuestion)
	if question["question"] != "What is your budget?" || len(question["options"].([]any)) != 3 || question["id"] != "toolu_q" {
		t.Fatalf("question event: %v", question)
	}

	findQuestion := func() PartView {
		view, _ := e.agent.Thread(e.userID, e.build.ID)
		for _, message := range view.Messages {
			for _, part := range message.Parts {
				if part.Type == services.PartQuestion {
					return part
				}
			}
		}
		t.Fatal("the thread has no question")
		return PartView{}
	}
	if part := findQuestion(); part.Answered || part.Text != "What is your budget?" || part.Options[2].Description != "Rack gear" {
		t.Fatalf("question before the answer: %+v", part)
	}
	e.provider.turns = append(e.provider.turns, say("A starter lab it is."))
	e.chat(t, "Under 300")
	if !findQuestion().Answered {
		t.Fatal("the question should read as answered after the next message")
	}
}

func TestAgent_StopsAtTheTokenLimit(t *testing.T) {
	e := newAgentEnv(t)
	limit := 20000
	if _, err := e.settings.Update(e.userID, services.UpdateAssistantSettingsInput{TurnTokenLimit: &limit}); err != nil {
		t.Fatalf("set limit: %v", err)
	}
	e.provider.inputTokens, e.provider.outputTokens = 12000, 3000
	e.provider.fallback = callTool("", "toolu_x", "get_build", map[string]any{"build_id": e.build.ID.String()})

	events := e.chat(t, "Keep reading")

	if len(e.provider.requests) != 2 {
		t.Fatalf("the turn should stop after the 2nd call: %d calls", len(e.provider.requests))
	}
	if failure := eventData(t, events, EventError); failure["code"] != "budget" || !strings.Contains(failure["message"].(string), "30000 tokens") {
		t.Fatalf("error event: %v", failure)
	}
	usage := eventsOf(t, events, EventUsage)
	if len(usage) != 2 || usage[1]["turn_tokens"] != float64(30000) || usage[1]["limit"] != float64(20000) {
		t.Fatalf("usage events: %v", usage)
	}
	view, _ := e.agent.Thread(e.userID, e.build.ID)
	if reply := view.Messages[1]; reply.Usage == nil || reply.Usage.Input != 12000 || reply.Usage.Output != 3000 {
		t.Fatalf("the reply should carry its usage: %+v", reply)
	}
}

func TestAgent_RunsReadsOfOneStepTogether(t *testing.T) {
	e := newAgentEnv(t)
	e.provider.turns = []scriptedTurn{
		func(llm.TurnRequest, llm.StreamHandlers) (*llm.TurnResult, error) {
			id := json.RawMessage(`{"build_id":"` + e.build.ID.String() + `"}`)
			return &llm.TurnResult{StopReason: llm.StopToolUse, ToolCalls: []llm.ToolCall{
				{ID: "a", Name: "get_build", Input: id},
				{ID: "b", Name: "validate_build", Input: id},
			}}, nil
		},
		say("Both read."),
	}

	events := e.chat(t, "Read and check")

	if got := eventTypes(events); got != "turn_start tool_call tool_call tool_result tool_result text_delta done" {
		t.Fatalf("events: %s", got)
	}
	results := e.provider.requests[1].Messages[2].ToolResults
	if len(results) != 2 || results[0].CallID != "a" || results[1].CallID != "b" || results[0].IsError || results[1].IsError {
		t.Fatalf("results must be stored in call order: %+v", results)
	}
}

func TestAgent_OutlinesTheBuildOncePerRevision(t *testing.T) {
	e := newAgentEnv(t)
	e.chat(t, "Hello")
	e.chat(t, "Hello again")

	first := e.provider.requests[0].Messages[0].Text
	marker := `<build_outline revision="` + jsonNumber(e.build.Revision) + `">`
	if !strings.Contains(first, marker) || !strings.Contains(first, `"Router" -> "Switch" ethernet`) ||
		!strings.Contains(first, "call get_build only for what it leaves out") {
		t.Fatalf("the first message should carry the outline: %q", first)
	}
	second := e.provider.requests[1].Messages
	latest := second[len(second)-1].Text
	if strings.Contains(latest, "<build_outline") || !strings.Contains(latest, "call get_build only for what it leaves out") {
		t.Fatalf("the same revision must not be outlined again: %q", latest)
	}
}

func jsonNumber(n uint64) string {
	raw, _ := json.Marshal(n)
	return string(raw)
}

func TestAgent_StandingRulesReachTheSystemPrompt(t *testing.T) {
	e := newAgentEnv(t)
	accountRules, buildRules := "Prefer Ubiquiti gear.", "No cloud services in this lab."
	if _, err := e.settings.Update(e.userID, services.UpdateAssistantSettingsInput{Rules: &accountRules}); err != nil {
		t.Fatalf("account rules: %v", err)
	}
	if _, err := e.buildSettings.Update(e.userID, e.build.ID, services.UpdateBuildAssistantInput{Rules: &buildRules}); err != nil {
		t.Fatalf("build rules: %v", err)
	}

	e.chat(t, "Hello")

	system := e.provider.requests[0].System
	if !strings.HasPrefix(system, ChatInstructions) || !strings.Contains(system, "For every build:\n"+accountRules) ||
		!strings.Contains(system, "For this build:\n"+buildRules) {
		t.Fatalf("system prompt: %q", system[len(ChatInstructions):])
	}
}

func TestAgent_AutoApplyIsOfferedOnlyForSafeProposals(t *testing.T) {
	e := newAgentEnv(t)
	on := true
	if _, err := e.buildSettings.Update(e.userID, e.build.ID, services.UpdateBuildAssistantInput{AutoApply: &on}); err != nil {
		t.Fatalf("auto-apply: %v", err)
	}
	e.provider.turns = []scriptedTurn{callTool("", "toolu_1", "propose_changes", addNASArgs(e.build.ID)), say("Added.")}
	events := e.chat(t, "Add a NAS")
	if proposal := eventData(t, events, EventProposal); proposal["auto_apply"] != true || proposal["auto_apply_reason"] != nil {
		t.Fatalf("a NAS proposal may apply itself: %v", proposal)
	}

	e.provider.turns = append(e.provider.turns,
		callTool("", "toolu_2", "propose_changes", map[string]any{
			"build_id": e.build.ID.String(), "summary": "Drop the switch",
			"operations": []any{map[string]any{"op": "remove_node", "node": "Switch"}},
		}), say("Proposed."))
	events = e.chat(t, "Remove the switch")
	if proposal := eventData(t, events, EventProposal); proposal["auto_apply"] != false || proposal["auto_apply_reason"] != "it removes something" {
		t.Fatalf("a removal needs a review: %v", proposal)
	}
}

func TestAgent_SkillGuideTravelsWithTheMessage(t *testing.T) {
	e := newAgentEnv(t)
	turn, err := e.agent.Prepare(e.userID, e.build.ID, ChatRequest{Text: "Plan it", Skill: "media-server"})
	if err != nil {
		t.Fatalf("prepare: %v", err)
	}
	turn.Run(t.Context(), func(Event) {})
	text := e.provider.requests[0].Messages[0].Text
	if !strings.Contains(text, `[The user picked the skill "Media server". Its guide:]`) || !strings.HasSuffix(text, "Plan it") {
		t.Fatalf("the skill guide should precede the message: %q", text)
	}
	if _, err := e.agent.Prepare(e.userID, e.build.ID, ChatRequest{Text: "x", Skill: "nope"}); err == nil {
		t.Fatal("an unknown skill must be refused")
	}
}
