package assistant

import (
	"encoding/json"
	"reflect"
	"testing"
)

// nasScriptArguments are the arguments the scripted provider streams for "nas".
func nasScriptArguments(t *testing.T) []byte {
	t.Helper()
	raw, err := json.Marshal(map[string]any{
		"build_id": "6b1c0d2e-0000-4000-8000-000000000001",
		"summary":  "Add a NAS for backups on the switch",
		"operations": []any{
			map[string]any{"op": "add_node", "ref": "nas", "type": "nas", "name": "Backup NAS", "details": map[string]any{"storage": 8000, "model": "4-bay NAS"}},
			map[string]any{"op": "connect", "source": "6b1c0d2e-0000-4000-8000-000000000002", "target": "nas"},
			map[string]any{"op": "add_vm", "host": "nas", "name": "Backups", "type": "container", "ram_mb": 1024},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func scan(raw []byte, piece int) []json.RawMessage {
	var scanner opScanner
	var ops []json.RawMessage
	for start := 0; start < len(raw); start += piece {
		ops = append(ops, scanner.Write(string(raw[start:min(start+piece, len(raw))]))...)
	}
	return ops
}

func decodeAll(t *testing.T, raws []json.RawMessage) []any {
	t.Helper()
	decoded := make([]any, 0, len(raws))
	for _, raw := range raws {
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			t.Fatalf("an operation is not valid JSON: %s", raw)
		}
		decoded = append(decoded, value)
	}
	return decoded
}

func TestOpScanner_YieldsEachOperationOnceWhateverTheFragments(t *testing.T) {
	raw := nasScriptArguments(t)
	var whole struct {
		Operations []any `json:"operations"`
	}
	if err := json.Unmarshal(raw, &whole); err != nil {
		t.Fatal(err)
	}
	for _, piece := range []int{1, 24, len(raw)} {
		got := decodeAll(t, scan(raw, piece))
		if !reflect.DeepEqual(got, whole.Operations) {
			t.Fatalf("pieces of %d bytes: got %v, want %v", piece, got, whole.Operations)
		}
	}
}

func TestOpScanner_StringsDoNotSplitOperations(t *testing.T) {
	raw := []byte(`{"summary":"a [list] of {things}","operations":[{"op":"add_node","name":"Rack \"}\" ]","details":{"notes":"x\\\"}"}},{"op":"rename_build","name":"]}"}],"after":[{"op":"ignored"}]}`)
	got := decodeAll(t, scan(raw, 1))
	if len(got) != 2 {
		t.Fatalf("want 2 operations, got %d: %v", len(got), got)
	}
	first := got[0].(map[string]any)
	if first["name"] != `Rack "}" ]` || first["details"].(map[string]any)["notes"] != `x\"}` {
		t.Fatalf("strings were cut: %v", first)
	}
	if got[1].(map[string]any)["name"] != "]}" {
		t.Fatalf("second operation: %v", got[1])
	}
}
