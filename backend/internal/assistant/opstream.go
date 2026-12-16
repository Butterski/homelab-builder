package assistant

import "encoding/json"

// opScanner picks the elements of the "operations" array out of the
// arguments of a propose_changes call while the model is still writing them.
// Each complete element is returned once. Fragments may be split anywhere,
// even inside a string or an escape.
type opScanner struct {
	inString bool
	escaped  bool
	depth    int
	// key is the last string read at depth 1, and keyText the one being read.
	key, keyText []byte
	readingKey   bool
	// inOps is set while inside the operations array; opsDepth is its depth.
	inOps    bool
	opsDepth int
	// element collects the operation being written.
	element   []byte
	inElement bool
	done      bool
}

// Write feeds the next piece of the arguments and returns the operations
// that became complete.
func (s *opScanner) Write(fragment string) []json.RawMessage {
	var complete []json.RawMessage
	for i := 0; i < len(fragment) && !s.done; i++ {
		c := fragment[i]
		if s.inElement {
			s.element = append(s.element, c)
		}
		if s.inString {
			switch {
			case s.escaped:
				s.escaped = false
				if s.readingKey {
					s.keyText = append(s.keyText, c)
				}
			case c == '\\':
				s.escaped = true
				if s.readingKey {
					s.keyText = append(s.keyText, c)
				}
			case c == '"':
				s.inString = false
				if s.readingKey {
					s.key = append(s.key[:0], s.keyText...)
					s.readingKey = false
				}
			default:
				if s.readingKey {
					s.keyText = append(s.keyText, c)
				}
			}
			continue
		}
		switch c {
		case '"':
			s.inString = true
			// Keys and string values of the top object look alike here; the
			// last string read before a value is its key.
			if s.depth == 1 {
				s.readingKey = true
				s.keyText = s.keyText[:0]
			}
		case '{', '[':
			if c == '{' && s.inOps && s.depth == s.opsDepth && !s.inElement {
				s.inElement = true
				s.element = append(s.element[:0], c)
			}
			s.depth++
			if c == '[' && s.depth == 2 && !s.inOps && string(s.key) == "operations" {
				s.inOps = true
				s.opsDepth = s.depth
			}
		case '}', ']':
			s.depth--
			if s.inElement && s.depth == s.opsDepth {
				s.inElement = false
				complete = append(complete, json.RawMessage(append([]byte(nil), s.element...)))
			}
			if s.inOps && c == ']' && s.depth == s.opsDepth-1 {
				s.inOps = false
				s.done = true
			}
		}
	}
	return complete
}
