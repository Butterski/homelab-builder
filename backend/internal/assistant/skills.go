package assistant

import (
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strings"
)

// Skill is a built-in guide for a kind of request: the steps and the
// operations that serve it. Skills ship with HLBuilder; users cannot write them.
type Skill struct {
	Name        string
	Title       string
	Description string
	Body        string
}

//go:embed skills/*.md
var skillFiles embed.FS

var (
	skills       = loadSkills()
	skillsByName = indexSkills(skills)
)

// loadSkills parses the embedded guides. A malformed file stops the server at
// startup, and every test, instead of hiding a skill.
func loadSkills() []Skill {
	entries, err := fs.Glob(skillFiles, "skills/*.md")
	if err != nil {
		panic(err)
	}
	list := make([]Skill, 0, len(entries))
	for _, path := range entries {
		raw, err := skillFiles.ReadFile(path)
		if err != nil {
			panic(err)
		}
		skill, err := parseSkill(string(raw))
		if err != nil {
			panic(fmt.Errorf("assistant skill %s: %w", path, err))
		}
		list = append(list, skill)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list
}

// parseSkill reads "name:", "title:" and "description:" lines, then "---",
// then the guide.
func parseSkill(raw string) (Skill, error) {
	head, body, found := strings.Cut(strings.ReplaceAll(raw, "\r\n", "\n"), "\n---\n")
	if !found {
		return Skill{}, fmt.Errorf("missing --- after the front matter")
	}
	skill := Skill{Body: strings.TrimSpace(body)}
	for _, line := range strings.Split(strings.TrimSpace(head), "\n") {
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			return Skill{}, fmt.Errorf("front matter line %q is not key: value", line)
		}
		value = strings.TrimSpace(value)
		switch strings.TrimSpace(key) {
		case "name":
			skill.Name = value
		case "title":
			skill.Title = value
		case "description":
			skill.Description = value
		default:
			return Skill{}, fmt.Errorf("unknown front matter key %q", key)
		}
	}
	if skill.Name == "" || skill.Title == "" || skill.Description == "" || skill.Body == "" {
		return Skill{}, fmt.Errorf("name, title, description and a guide are required")
	}
	return skill, nil
}

func indexSkills(list []Skill) map[string]Skill {
	index := make(map[string]Skill, len(list))
	for _, skill := range list {
		if _, taken := index[skill.Name]; taken {
			panic(fmt.Errorf("assistant skill %q is defined twice", skill.Name))
		}
		index[skill.Name] = skill
	}
	return index
}

// Skills lists the built-in skills, sorted by name.
func Skills() []Skill {
	return append([]Skill(nil), skills...)
}

// SkillByName finds a built-in skill.
func SkillByName(name string) (Skill, bool) {
	skill, ok := skillsByName[name]
	return skill, ok
}

// skillIndex is the part of the primer that lists the skills.
func skillIndex() string {
	var index strings.Builder
	index.WriteString("\n\nSkills\n")
	for _, skill := range skills {
		fmt.Fprintf(&index, "- %s: %s\n", skill.Name, skill.Description)
	}
	index.WriteString("Call load_skill with the name before planning anything a skill covers.")
	return index.String()
}
