package assistant

import (
	"context"
	"encoding/json"

	"github.com/Butterski/homelab-builder/backend/internal/services"
)

const askUserSchema = `{
"type":"object",
"properties":{
  "question":{"type":"string","minLength":1,"maxLength":300,"description":"The question, in one sentence."},
  "options":{
    "type":"array","minItems":2,"maxItems":6,
    "items":{
      "type":"object",
      "properties":{
        "label":{"type":"string","minLength":1,"maxLength":80,"description":"The answer as the user would say it."},
        "description":{"type":"string","maxLength":200,"description":"What this answer means for the design."}
      },
      "required":["label"],
      "additionalProperties":false
    }
  },
  "multiple":{"type":"boolean","description":"Whether the user may pick more than one option."}
},
"required":["question","options"],
"additionalProperties":false
}`

// askUserInput is what ask_user is called with.
type askUserInput struct {
	Question string                    `json:"question"`
	Options  []services.QuestionOption `json:"options"`
	Multiple bool                      `json:"multiple"`
}

func interactiveTools() []*Tool {
	return []*Tool{{
		Name:  "ask_user",
		Title: "Ask the user",
		Description: "Put a question with 2 to 6 answers on the user's screen, when their choice changes the design. The turn ends with " +
			"the question; their answer arrives as the next user message.",
		InputSchema: json.RawMessage(askUserSchema),
		Scope:       ScopeRead,
		ReadOnly:    true,
		Contexts:    []string{ContextChat},
		handler:     askUser,
		describe: func(args json.RawMessage) string {
			var in askUserInput
			if json.Unmarshal(args, &in) != nil {
				return ""
			}
			return in.Question
		},
	}}
}

func askUser(_ context.Context, _ *Registry, _ Actor, args json.RawMessage) (*Result, error) {
	var in askUserInput
	if err := decodeArgs(args, &in); err != nil {
		return nil, err
	}
	return &Result{
		Data: map[string]any{
			"shown": true,
			"next":  "The question is on the user's screen. End your reply now; their answer arrives as the next user message.",
		},
		Summary: count(len(in.Options), "option", "options"),
	}, nil
}
