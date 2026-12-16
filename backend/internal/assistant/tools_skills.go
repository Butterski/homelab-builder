package assistant

import (
	"context"
	"encoding/json"
)

func skillTools() []*Tool {
	names := make([]string, 0, len(skills))
	for _, skill := range skills {
		names = append(names, skill.Name)
	}
	enum, _ := json.Marshal(names)
	return []*Tool{{
		Name:  "load_skill",
		Title: "Read a skill",
		Description: "Read a built-in guide for a kind of request (a media server, a 3-2-1 backup, a LAN party, ...): the steps and the " +
			"operations that serve it. The list of skills is in the instructions.",
		InputSchema: json.RawMessage(`{"type":"object","properties":{"name":{"type":"string","enum":` + string(enum) + `,"description":"Name of the skill."}},"required":["name"],"additionalProperties":false}`),
		Scope:       ScopeRead,
		ReadOnly:    true,
		handler:     loadSkill,
		describe: func(args json.RawMessage) string {
			var in struct {
				Name string `json:"name"`
			}
			if json.Unmarshal(args, &in) != nil {
				return ""
			}
			if skill, ok := SkillByName(in.Name); ok {
				return skill.Title
			}
			return ""
		},
	}}
}

func loadSkill(_ context.Context, _ *Registry, _ Actor, args json.RawMessage) (*Result, error) {
	var in struct {
		Name string `json:"name"`
	}
	if err := decodeArgs(args, &in); err != nil {
		return nil, err
	}
	skill, ok := SkillByName(in.Name)
	if !ok {
		return nil, toolErrorf("unknown skill %q", in.Name)
	}
	return &Result{
		Data:    map[string]any{"name": skill.Name, "title": skill.Title, "guide": skill.Body},
		Summary: skill.Title,
	}, nil
}
