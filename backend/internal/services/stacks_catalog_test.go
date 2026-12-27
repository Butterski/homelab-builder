package services

import (
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/stacks"
)

// Every service of the library has deployment data in the registry.
func TestStacksCatalog_EverySeedHasAnEntry(t *testing.T) {
	for _, seed := range defaultServiceSeeds {
		if _, ok := stacks.Lookup(seed.Name); !ok {
			t.Errorf("catalog service %q has no stacks registry entry", seed.Name)
		}
	}
}
