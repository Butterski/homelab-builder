package services

import (
	"fmt"
	"strings"
	"unicode"
)

// hasControlChars reports a control character (Unicode category Cc, line
// breaks included) or a Unicode line or paragraph separator.
func hasControlChars(text string) bool {
	return strings.IndexFunc(text, isLineBreaking) >= 0
}

func isLineBreaking(r rune) bool {
	return unicode.IsControl(r) || r == '\u2028' || r == '\u2029'
}

// oneLine flattens text written into a comment of a generated file: every
// control character becomes a space, so a stored name or note can never start
// a line of its own.
func oneLine(text string) string {
	if !hasControlChars(text) {
		return text
	}
	return strings.Map(func(r rune) rune {
		if isLineBreaking(r) {
			return ' '
		}
		return r
	}, text)
}

// validateGraphNames refuses control characters in the names of a build, its
// nodes, guests and components.
func validateGraphNames(input SyncGraphInput) error {
	if hasControlChars(input.Name) {
		return fmt.Errorf("%w: the project name contains a control character", ErrInvalidTopology)
	}
	for _, node := range input.Nodes {
		if hasControlChars(node.Name) {
			return fmt.Errorf("%w: the name of device %q contains a control character", ErrInvalidTopology, oneLine(node.Name))
		}
		for _, vm := range node.VMs {
			if hasControlChars(vm.Name) {
				return fmt.Errorf("%w: the name of guest %q on %s contains a control character", ErrInvalidTopology, oneLine(vm.Name), oneLine(node.Name))
			}
		}
		for _, component := range node.InternalComponents {
			if hasControlChars(component.Name) {
				return fmt.Errorf("%w: the name of component %q in %s contains a control character", ErrInvalidTopology, oneLine(component.Name), oneLine(node.Name))
			}
		}
	}
	return nil
}
