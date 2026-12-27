package services

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func backupJob(name, tool, schedule string, target BackupTarget, sources ...string) BackupJob {
	return BackupJob{ID: uuid.NewString(), Name: name, Sources: sources, Target: target, Tool: tool, Schedule: schedule,
		Keep: BackupKeep{Daily: 7, Weekly: 4, Monthly: 6}}
}

func withBackups(build *models.Build, jobs ...BackupJob) *models.Build {
	raw, _ := json.Marshal(map[string]any{"backups": BackupSettings{Jobs: append([]BackupJob{}, jobs...)}})
	build.Settings = raw
	return build
}

func cableTest(a, b models.Node) models.Edge {
	return models.Edge{ID: uuid.New(), SourceNodeID: a.ID, TargetNodeID: b.ID, Type: "ethernet"}
}

// backupBuild: a router with a NAS (Nextcloud container, Plex VM) and a server on one site.
func backupBuild() (*models.Build, models.Node, models.Node, models.Node) {
	router := testHost("Router", "router", "192.168.1.1")
	nas := testHost("NAS", "nas", "192.168.1.100", testGuest("Nextcloud", "container", nil), testGuest("Plex", "vm", nil))
	server := testHost("Server", "server", "192.168.1.50")
	build := &models.Build{Name: "Lab", Revision: 4, Nodes: []models.Node{router, nas, server},
		Edges: []models.Edge{cableTest(router, nas), cableTest(router, server)}}
	return build, router, nas, server
}

func holderOf(t *testing.T, report *BackupReport, name string) BackupHolder {
	t.Helper()
	for _, holder := range report.Holders {
		if holder.Name == name {
			return holder
		}
	}
	t.Fatalf("no holder %s in %+v", name, report.Holders)
	return BackupHolder{}
}

func backupIssueCodes(report *BackupReport) map[string]int {
	codes := map[string]int{}
	for _, issue := range report.Issues {
		codes[issue.Code]++
	}
	return codes
}

func TestBackupReport_DefaultHolders(t *testing.T) {
	build, _, _, _ := backupBuild()
	report := BackupReportFor(build)
	if report.Enabled || len(report.Issues) != 0 {
		t.Fatalf("no settings.backups: enabled=%v issues=%+v", report.Enabled, report.Issues)
	}
	var names []string
	for _, holder := range report.Holders {
		names = append(names, holder.Name)
	}
	if strings.Join(names, ",") != "NAS,Nextcloud,Plex" {
		t.Fatalf("holders = %v", names)
	}
}

func TestBackupReport_CopiesAndOffsite(t *testing.T) {
	build, _, nas, server := backupBuild()
	local := backupJob("Nightly", "restic", "daily", BackupTarget{Kind: "node", ID: server.ID.String()}, nas.ID.String())
	report := BackupReportFor(withBackups(build, local))
	holder := holderOf(t, report, "NAS")
	if holder.Copies != 2 || !holder.OtherMachine || holder.Offsite {
		t.Fatalf("one local job: %+v", holder)
	}
	if backupIssueCodes(report)["backup_no_offsite"] != 1 {
		t.Fatalf("issues = %+v", report.Issues)
	}

	yes := true
	cloud := backupJob("Cloud", "restic", "weekly", BackupTarget{Kind: "external", Label: "Backblaze B2", Offsite: &yes}, nas.ID.String())
	report = BackupReportFor(withBackups(build, local, cloud))
	holder = holderOf(t, report, "NAS")
	if holder.Copies != 3 || !holder.Offsite {
		t.Fatalf("with an external job: %+v", holder)
	}
	for _, issue := range report.Issues {
		if strings.HasPrefix(issue.Message, "NAS ") || strings.Contains(issue.Message, "of NAS ") {
			t.Fatalf("NAS still has an issue: %+v", issue)
		}
	}
}

func TestBackupReport_PBSCoversGuestsOfHost(t *testing.T) {
	build, _, nas, server := backupBuild()
	job := backupJob("PBS", "pbs", "daily", BackupTarget{Kind: "node", ID: server.ID.String()}, nas.ID.String())
	report := BackupReportFor(withBackups(build, job))
	if holderOf(t, report, "Plex").Copies != 2 || holderOf(t, report, "Nextcloud").Copies != 2 {
		t.Fatalf("pbs job should cover the host's guests: %+v", report.Holders)
	}
}

func TestBackupReport_TargetMissing(t *testing.T) {
	build, _, nas, _ := backupBuild()
	job := backupJob("Gone", "restic", "daily", BackupTarget{Kind: "node", ID: uuid.NewString()}, nas.ID.String())
	report := BackupReportFor(withBackups(build, job))
	if backupIssueCodes(report)["backup_target_missing"] != 1 || report.Issues[0].Level != "error" {
		t.Fatalf("issues = %+v", report.Issues)
	}
	if holderOf(t, report, "NAS").Copies != 1 {
		t.Fatalf("a job without target copies nothing")
	}
}

func TestBackupSettingsValidation(t *testing.T) {
	job := backupJob("Nightly", "restic", "fortnightly", BackupTarget{Kind: "external", Label: "B2"}, "x")
	err := validateBuildSettings(map[string]any{"backups": map[string]any{"jobs": []any{job}}})
	if !errors.Is(err, ErrInvalidTopology) || !strings.Contains(err.Error(), "settings.backups.jobs[0]: unknown schedule") {
		t.Fatalf("err = %v", err)
	}
	job.Schedule = "daily"
	if err := validateBuildSettings(map[string]any{"backups": map[string]any{"jobs": []any{job}}}); err != nil {
		t.Fatalf("valid job refused: %v", err)
	}
	job.Keep.Daily = 1.5
	if err := validateBuildSettings(map[string]any{"backups": map[string]any{"jobs": []any{job}}}); err == nil {
		t.Fatal("fractional keep accepted")
	}
}

func backupFile(t *testing.T, files []GeneratedFile, suffix string) string {
	t.Helper()
	for _, file := range files {
		if strings.HasSuffix(file.Path, suffix) {
			return file.Content
		}
	}
	t.Fatalf("no file ending %s in %+v", suffix, files)
	return ""
}

func TestBackupFiles_Restic(t *testing.T) {
	build, _, nas, server := backupBuild()
	nextcloud := nas.VirtualMachines[0].ID.String()
	job := backupJob("Nightly", "restic", "daily", BackupTarget{Kind: "node", ID: server.ID.String()}, nextcloud)
	files := configBundle(withBackups(build, job), nil).Backups
	service := backupFile(t, files, "nas/restic-nightly.service")
	want := "ExecStart=/usr/bin/restic backup /opt/hlbuilder/nas /var/lib/docker/volumes/nas_nextcloud_db/_data /var/lib/docker/volumes/nas_nextcloud_html/_data\n"
	if !strings.Contains(service, want) || !strings.Contains(service, "--keep-daily 7 --keep-weekly 4 --keep-monthly 6") {
		t.Fatalf("service:\n%s", service)
	}
	if timer := backupFile(t, files, "restic-nightly.timer"); !strings.Contains(timer, "OnCalendar=*-*-* 03:00:00\n") {
		t.Fatalf("timer:\n%s", timer)
	}
	if env := backupFile(t, files, "restic-nightly.env.example"); !strings.Contains(env, "RESTIC_REPOSITORY=sftp:backup@192.168.1.50:/srv/restic/nightly\n") {
		t.Fatalf("env:\n%s", env)
	}
}

func TestBackupFiles_PBS(t *testing.T) {
	pve := testHost("PVE", "server", "192.168.1.10", testGuest("Web", "vm", nil), testGuest("DNS", "lxc", nil))
	pve.Details = json.RawMessage(`{"proxmox_node":"pve"}`)
	pbs := testHost("PBS", "server", "192.168.1.20")
	build := &models.Build{Name: "Lab", Nodes: []models.Node{pve, pbs}}
	job := backupJob("Guests", "pbs", "daily", BackupTarget{Kind: "node", ID: pbs.ID.String()}, pve.VirtualMachines[0].ID.String(), pve.VirtualMachines[1].ID.String())
	script := backupFile(t, configBundle(withBackups(build, job), nil).Backups, "pbs-guests.sh")
	for _, want := range []string{"--server 192.168.1.20", "--vmid 200,201", `--schedule "03:00"`, "keep-daily=7,keep-weekly=4,keep-monthly=6"} {
		if !strings.Contains(script, want) {
			t.Fatalf("script lacks %q:\n%s", want, script)
		}
	}
}

func TestValidateNetworkBackupIssuesOptIn(t *testing.T) {
	tx := testTx(t)
	builds := NewBuildService(tx)
	user := models.User{Email: uuid.NewString() + "@backups.test", GoogleID: uuid.NewString()}
	if err := tx.Create(&user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	build, err := builds.Create(user.ID, SyncGraphInput{Name: "Backups"})
	if err != nil {
		t.Fatalf("create build: %v", err)
	}
	if _, err := builds.UpdateAndCalculate(build.ID, user.ID, SyncGraphInput{
		Name: "Backups", Revision: build.Revision,
		Nodes: []NodeDTO{{ID: "nas", Type: "nas", Name: "NAS"}},
	}, newIPAMStub(t, tx)); err != nil {
		t.Fatalf("save: %v", err)
	}
	ipam := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"valid":true,"errors":[],"warnings":[]}`))
	}))
	defer ipam.Close()
	service := &IPService{db: tx, client: ipam.Client(), ipamURL: ipam.URL}
	raw, err := service.ValidateNetwork(build.ID)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if strings.Contains(string(raw), "backup_missing") {
		t.Fatalf("backups not planned, yet: %s", raw)
	}
	if err := tx.Model(&models.Build{}).Where("id = ?", build.ID).Update("settings", json.RawMessage(`{"backups":{"jobs":[]}}`)).Error; err != nil {
		t.Fatalf("settings: %v", err)
	}
	raw, err = service.ValidateNetwork(build.ID)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if !strings.Contains(string(raw), `"message":"NAS holds data and no backup job covers it.","code":"backup_missing"`) {
		t.Fatalf("missing backup_missing: %s", raw)
	}
}
