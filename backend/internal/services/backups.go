package services

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

const (
	maxBackupJobs     = 50
	maxBackupSources  = 100
	maxBackupNameRune = 80
)

var (
	backupTools     = map[string]bool{"restic": true, "pbs": true, "other": true}
	backupSchedules = map[string]bool{"hourly": true, "daily": true, "weekly": true, "monthly": true}
)

// BackupTarget is where a backup job stores its copies.
type BackupTarget struct {
	Kind    string `json:"kind"` // node | guest | external
	ID      string `json:"id,omitempty"`
	Label   string `json:"label,omitempty"`
	Offsite *bool  `json:"offsite,omitempty"` // external only; unset means true
}

// BackupKeep is how many copies of each age a job keeps.
type BackupKeep struct {
	Daily   float64 `json:"daily"`
	Weekly  float64 `json:"weekly"`
	Monthly float64 `json:"monthly"`
}

// BackupJob is one entry of settings.backups.jobs.
type BackupJob struct {
	ID       string       `json:"id"`
	Name     string       `json:"name"`
	Sources  []string     `json:"sources"`
	Target   BackupTarget `json:"target"`
	Tool     string       `json:"tool"`
	Schedule string       `json:"schedule"`
	Keep     BackupKeep   `json:"keep"`
}

// BackupSettings is settings.backups of a build.
type BackupSettings struct {
	Jobs []BackupJob `json:"jobs"`
}

// offsite reads the target's offsite flag, true when unset.
func (t BackupTarget) offsite() bool { return t.Offsite == nil || *t.Offsite }

// ReadBackupSettings reads settings.backups; nil when the build does not check backups.
func ReadBackupSettings(raw json.RawMessage) *BackupSettings {
	var settings struct {
		Backups *BackupSettings `json:"backups"`
	}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &settings)
	}
	if settings.Backups != nil && settings.Backups.Jobs == nil {
		settings.Backups.Jobs = []BackupJob{}
	}
	return settings.Backups
}

// validateBackupSettings checks settings.backups; errors are plain, the caller wraps them.
func validateBackupSettings(raw any) error {
	encoded, err := json.Marshal(raw)
	if err != nil {
		return errors.New("settings.backups is not valid")
	}
	var backups BackupSettings
	if err := json.Unmarshal(encoded, &backups); err != nil {
		return errors.New("settings.backups must be an object with a list of jobs")
	}
	if len(backups.Jobs) > maxBackupJobs {
		return fmt.Errorf("settings.backups: at most %d jobs", maxBackupJobs)
	}
	ids := map[string]bool{}
	for i, job := range backups.Jobs {
		if err := validateBackupJob(job, ids); err != nil {
			return fmt.Errorf("settings.backups.jobs[%d]: %v", i, err)
		}
	}
	return nil
}

func validBackupText(text string) bool {
	runes := utf8.RuneCountInString(text)
	return runes >= 1 && runes <= maxBackupNameRune && utf8.ValidString(text) && !hasControlChars(text)
}

func validateBackupJob(job BackupJob, ids map[string]bool) error {
	if _, err := uuid.Parse(job.ID); err != nil {
		return errors.New("id must be a UUID")
	}
	if ids[job.ID] {
		return errors.New("id is used twice")
	}
	ids[job.ID] = true
	if !validBackupText(job.Name) {
		return errors.New("name must be 1-80 characters on one line")
	}
	if len(job.Sources) < 1 || len(job.Sources) > maxBackupSources {
		return errors.New("sources must list 1 to 100 devices")
	}
	seen := map[string]bool{}
	for _, source := range job.Sources {
		if strings.TrimSpace(source) == "" {
			return errors.New("a source is empty")
		}
		if seen[source] {
			return errors.New("a source is listed twice")
		}
		seen[source] = true
	}
	switch job.Target.Kind {
	case "node", "guest":
		if strings.TrimSpace(job.Target.ID) == "" {
			return errors.New("target needs an id")
		}
	case "external":
		if !validBackupText(job.Target.Label) {
			return errors.New("target label must be 1-80 characters on one line")
		}
	default:
		return errors.New("unknown target kind")
	}
	if !backupTools[job.Tool] {
		return errors.New("unknown tool")
	}
	if !backupSchedules[job.Schedule] {
		return errors.New("unknown schedule")
	}
	for _, keep := range []struct {
		name  string
		value float64
		max   float64
	}{{"daily", job.Keep.Daily, 365}, {"weekly", job.Keep.Weekly, 104}, {"monthly", job.Keep.Monthly, 120}} {
		if keep.value != math.Trunc(keep.value) || keep.value < 0 || keep.value > keep.max {
			return fmt.Errorf("keep.%s must be a whole number from 0 to %d", keep.name, int(keep.max))
		}
	}
	return nil
}

// BackupHolder is a node or guest that holds data, and how well it is copied.
type BackupHolder struct {
	ID           string   `json:"id"`
	Kind         string   `json:"kind"` // node | guest
	Name         string   `json:"name"`
	HostID       string   `json:"host_id,omitempty"`
	MachineID    string   `json:"machine_id"` // the node it lives on
	Copies       int      `json:"copies"`
	OtherMachine bool     `json:"other_machine"`
	Offsite      bool     `json:"offsite"`
	Jobs         []string `json:"jobs"`
}

// BackupIssue is one finding of the backup report.
type BackupIssue struct {
	Code    string `json:"code"`
	Level   string `json:"level"`
	Message string `json:"message"`
	NodeID  string `json:"node_id,omitempty"`
	JobID   string `json:"job_id,omitempty"`
}

// BackupReport is what GET /builds/:id/backups answers.
type BackupReport struct {
	Revision uint64         `json:"revision"`
	Enabled  bool           `json:"enabled"`
	Holders  []BackupHolder `json:"holders"`
	Jobs     []BackupJob    `json:"jobs"`
	Issues   []BackupIssue  `json:"issues"`
}

// backupItem is a node or a guest of the build, by id.
type backupItem struct {
	node *models.Node
	vm   *models.VirtualMachine // nil for a node
	host *models.Node           // the guest's host
}

func (it backupItem) name() string {
	if it.vm != nil {
		return it.vm.Name
	}
	return it.node.Name
}

// machine is the node the item lives on.
func (it backupItem) machine() *models.Node {
	if it.vm != nil {
		return it.host
	}
	return it.node
}

func backupItems(build *models.Build) map[string]backupItem {
	items := map[string]backupItem{}
	for i := range build.Nodes {
		node := &build.Nodes[i]
		items[node.ID.String()] = backupItem{node: node}
		for j := range node.VirtualMachines {
			vm := &node.VirtualMachines[j]
			items[vm.ID.String()] = backupItem{vm: vm, host: node}
		}
	}
	return items
}

// nodeHoldsData: details.holds_data, else true for a NAS.
func nodeHoldsData(node models.Node) bool {
	details, _ := detailsMap(node.Details)
	if value, ok := details["holds_data"].(bool); ok {
		return value
	}
	return node.Type == "nas"
}

// guestHoldsData: details.holds_data, else a Stateful registry service, else a vm or lxc.
func guestHoldsData(vm models.VirtualMachine) bool {
	details, _ := detailsMap(vm.Details)
	if value, ok := details["holds_data"].(bool); ok {
		return value
	}
	if service, found := guestService(vm); found && service.Stateful {
		return true
	}
	return vm.Type == "vm" || vm.Type == "lxc"
}

// backupTargetMachine is the machine id a job stores on ("ext:<label>" for an
// external target) and whether its target exists.
func backupTargetMachine(job BackupJob, items map[string]backupItem) (string, bool) {
	if job.Target.Kind == "external" {
		return "ext:" + job.Target.Label, true
	}
	item, found := items[job.Target.ID]
	if !found || (job.Target.Kind == "node") != (item.vm == nil) {
		return "", false
	}
	return item.machine().ID.String(), true
}

func backupTargetKey(job BackupJob) string {
	if job.Target.Kind == "external" {
		return "ext:" + job.Target.Label
	}
	return job.Target.ID
}

// BackupReportFor checks the backup jobs of a build against what holds data.
// The build needs its nodes with guests, its edges and its settings.
func BackupReportFor(build *models.Build) *BackupReport {
	settings := ReadBackupSettings(build.Settings)
	report := &BackupReport{Revision: build.Revision, Holders: []BackupHolder{}, Jobs: []BackupJob{}, Issues: []BackupIssue{}}
	if settings != nil {
		report.Enabled = true
		report.Jobs = settings.Jobs
	}
	items := backupItems(build)
	siteOf := map[string]*Site{}
	sites := sitesOf(build.Nodes, build.Edges)
	for i := range sites {
		for _, id := range sites[i].NodeIDs {
			siteOf[id] = &sites[i]
		}
	}

	// Jobs whose target exists, with its machine.
	targetMachine := map[string]string{}
	for _, job := range report.Jobs {
		machine, found := backupTargetMachine(job, items)
		if !found {
			report.Issues = append(report.Issues, BackupIssue{Code: "backup_target_missing", Level: "error",
				Message: fmt.Sprintf("Backup job %s stores to a device that is no longer in the plan.", job.Name), JobID: job.ID})
			continue
		}
		targetMachine[job.ID] = machine
		missing := 0
		for _, source := range job.Sources {
			if _, found := items[source]; !found {
				missing++
			}
		}
		if missing > 0 {
			report.Issues = append(report.Issues, BackupIssue{Code: "backup_source_missing", Level: "warning",
				Message: fmt.Sprintf("Backup job %s lists %d devices that are no longer in the plan.", job.Name, missing), JobID: job.ID})
		}
		if job.Target.Kind != "external" {
			for _, source := range job.Sources {
				if source == job.Target.ID {
					report.Issues = append(report.Issues, BackupIssue{Code: "backup_target_is_source", Level: "warning",
						Message: fmt.Sprintf("Backup job %s stores %s on itself.", job.Name, items[source].name()),
						NodeID:  machine, JobID: job.ID})
					break
				}
			}
		}
	}

	// Holders: nodes by name, then guests by host and name.
	var nodes, guests []backupItem
	for _, item := range items {
		if item.vm == nil && nodeHoldsData(*item.node) {
			nodes = append(nodes, item)
		} else if item.vm != nil && guestHoldsData(*item.vm) {
			guests = append(guests, item)
		}
	}
	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].node.Name != nodes[j].node.Name {
			return nodes[i].node.Name < nodes[j].node.Name
		}
		return nodes[i].node.ID.String() < nodes[j].node.ID.String()
	})
	sort.Slice(guests, func(i, j int) bool {
		a, b := guests[i], guests[j]
		if a.host.Name != b.host.Name {
			return a.host.Name < b.host.Name
		}
		if a.host.ID != b.host.ID {
			return a.host.ID.String() < b.host.ID.String()
		}
		if a.vm.Name != b.vm.Name {
			return a.vm.Name < b.vm.Name
		}
		return a.vm.ID.String() < b.vm.ID.String()
	})
	for _, item := range append(nodes, guests...) {
		holder := backupHolderOf(item, report.Jobs, targetMachine, siteOf)
		report.Holders = append(report.Holders, holder)
		if !report.Enabled {
			continue
		}
		if issue, found := holderIssue(holder, items[holder.MachineID].name(), siteOf); found {
			report.Issues = append(report.Issues, issue)
		}
	}
	return report
}

func backupHolderOf(item backupItem, jobs []BackupJob, targetMachine map[string]string, siteOf map[string]*Site) BackupHolder {
	machine := item.machine().ID.String()
	holder := BackupHolder{Kind: "node", Name: item.name(), MachineID: machine, Copies: 1, Jobs: []string{}}
	if item.vm != nil {
		holder.ID, holder.Kind, holder.HostID = item.vm.ID.String(), "guest", machine
	} else {
		holder.ID = item.node.ID.String()
	}
	keys := map[string]bool{}
	for _, job := range jobs {
		target, exists := targetMachine[job.ID]
		if !exists || !backupJobCovers(job, item) {
			continue
		}
		holder.Jobs = append(holder.Jobs, job.ID)
		keys[backupTargetKey(job)] = true
		if target != machine {
			holder.OtherMachine = true
		}
		if job.Target.Kind == "external" {
			if job.Target.offsite() {
				holder.Offsite = true
			}
		} else if from, to := siteOf[machine], siteOf[target]; from != nil && to != nil && from.ID != to.ID {
			holder.Offsite = true
		}
	}
	holder.Copies += len(keys)
	return holder
}

// backupJobCovers: the item is a source. A pbs job backs up virtual machines
// and LXC guests only: those it names and those on a host it names.
func backupJobCovers(job BackupJob, item backupItem) bool {
	id, hostID := "", ""
	if item.vm != nil {
		id, hostID = item.vm.ID.String(), item.host.ID.String()
	} else {
		id = item.node.ID.String()
	}
	if job.Tool == "pbs" && (item.vm == nil || (item.vm.Type != "vm" && item.vm.Type != "lxc")) {
		return false
	}
	for _, source := range job.Sources {
		if source == id || (job.Tool == "pbs" && source == hostID) {
			return true
		}
	}
	return false
}

func holderIssue(holder BackupHolder, machineName string, siteOf map[string]*Site) (BackupIssue, bool) {
	issue := BackupIssue{Level: "warning", NodeID: holder.MachineID}
	switch {
	case holder.Copies == 1:
		issue.Code = "backup_missing"
		issue.Message = fmt.Sprintf("%s holds data and no backup job covers it.", holder.Name)
	case !holder.OtherMachine:
		issue.Code = "backup_same_machine"
		issue.Message = fmt.Sprintf("Every backup of %s stays on %s.", holder.Name, machineName)
	case !holder.Offsite:
		site := "the site"
		if s := siteOf[holder.MachineID]; s != nil {
			site = s.Name
		}
		issue.Code = "backup_no_offsite"
		issue.Message = fmt.Sprintf("No backup of %s leaves %s.", holder.Name, site)
	case holder.Copies == 2:
		issue.Code, issue.Level = "backup_copies", "info"
		issue.Message = fmt.Sprintf("%s has 2 copies; the 3-2-1 rule asks for 3.", holder.Name)
	default:
		return BackupIssue{}, false
	}
	return issue, true
}

// appendBackupIssues adds the error and warning issues of the backup report to
// a validation result, when the build checks backups.
func (s *IPService) appendBackupIssues(buildID uuid.UUID, nodes []models.Node, edges []models.Edge, errs, warnings *[]validationIssue) error {
	var build models.Build
	if err := s.db.Select("id", "settings", "revision").First(&build, "id = ?", buildID).Error; err != nil {
		return err
	}
	if ReadBackupSettings(build.Settings) == nil {
		return nil
	}
	build.Nodes, build.Edges = nodes, edges
	for _, issue := range BackupReportFor(&build).Issues {
		entry := validationIssue{NodeID: issue.NodeID, Message: issue.Message, Code: issue.Code}
		switch issue.Level {
		case "error":
			*errs = append(*errs, entry)
		case "warning":
			*warnings = append(*warnings, entry)
		}
	}
	return nil
}
