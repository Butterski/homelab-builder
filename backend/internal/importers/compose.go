package importers

import (
	"errors"
	"sort"

	"gopkg.in/yaml.v3"
)

// ComposeService is one service of a Docker Compose file.
type ComposeService struct{ Name, Image string }

var ErrNotCompose = errors.New("this is not a Docker Compose file: it has no services")

// ParseCompose lists the services of a Compose file, sorted by name.
func ParseCompose(raw []byte) ([]ComposeService, error) {
	var file struct {
		Services map[string]struct {
			Image string `yaml:"image"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(raw, &file); err != nil || len(file.Services) == 0 {
		return nil, ErrNotCompose
	}
	services := make([]ComposeService, 0, len(file.Services))
	for name, service := range file.Services {
		services = append(services, ComposeService{Name: name, Image: service.Image})
	}
	sort.Slice(services, func(i, j int) bool { return services[i].Name < services[j].Name })
	return services, nil
}
