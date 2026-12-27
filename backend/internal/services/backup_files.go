package services

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

var (
	resticCalendar = map[string]string{"hourly": "hourly", "daily": "*-*-* 03:00:00", "weekly": "Sun *-*-* 03:00:00", "monthly": "*-*-01 03:00:00"}
	pbsSchedule    = map[string]string{"hourly": "hourly", "daily": "03:00", "weekly": "sun 03:00", "monthly": "*-*-01 03:00"}
)

// backupFiles writes the files of every backup job: restic units per run
// location, a Proxmox Backup Server script, or a one-line README.
func backupFiles(build *models.Build, deployments []HostDeployment, labels map[string]string, plan *AddressPlan) []GeneratedFile {
	settings := ReadBackupSettings(build.Settings)
	files := []GeneratedFile{}
	if settings == nil || len(settings.Jobs) == 0 {
		return files
	}
	names := make([]string, len(settings.Jobs))
	fallbacks := make([]string, len(settings.Jobs))
	for i, job := range settings.Jobs {
		names[i], fallbacks[i] = job.Name, "backup"
	}
	folders := uniqueLabels(names, fallbacks)
	items := backupItems(build)
	planned := map[string]string{}
	if plan != nil {
		for _, entry := range plan.Entries {
			planned[entry.ID] = entry.IP
		}
	}
	for i, job := range settings.Jobs {
		switch job.Tool {
		case "restic":
			files = append(files, resticFiles(job, folders[i], items, deployments, labels, planned)...)
		case "pbs":
			files = append(files, pbsFile(build, job, folders[i], items, labels, planned))
		default:
			files = append(files, GeneratedFile{Path: "backup/" + folders[i] + "/README.md", Title: job.Name, Content: otherBackupReadme(job, items)})
		}
	}
	return files
}

// backupAddress is the address an item answers on: a non-macvlan container on its host's.
func backupAddress(item backupItem, planned map[string]string) string {
	node, id, ip := item.node, "", ""
	if item.vm != nil {
		if item.vm.Type == "container" && !isMacvlanGuest(*item.vm) {
			node = item.host
		} else {
			id, ip = item.vm.ID.String(), item.vm.IP
		}
	}
	if id == "" {
		id, ip = node.ID.String(), node.IP
	}
	if address := planned[id]; address != "" {
		return address
	}
	return ip
}

func resticFiles(job BackupJob, folder string, items map[string]backupItem, deployments []HostDeployment, labels map[string]string, planned map[string]string) []GeneratedFile {
	type location struct {
		label, name string
		paths       map[string]bool
	}
	locations := map[string]*location{}
	var leftOut []string
	add := func(id, name string, paths ...string) {
		loc := locations[id]
		if loc == nil {
			loc = &location{label: labels[id], name: name, paths: map[string]bool{}}
			locations[id] = loc
		}
		for _, path := range paths {
			loc.paths[path] = true
		}
	}
	for _, source := range job.Sources {
		item, found := items[source]
		switch {
		case !found:
			continue
		case item.vm == nil:
			add(source, item.node.Name, "/etc", "/home", "/srv")
		case item.vm.Type == "container":
			if paths := containerBackupPaths(source, deployments); len(paths) > 0 {
				add(item.host.ID.String(), item.host.Name, paths...)
			} else {
				leftOut = append(leftOut, fmt.Sprintf("%s on %s was left out: it is not a container of the service library in a host's compose file, so its data folders are unknown.\n",
					oneLine(item.vm.Name), oneLine(item.host.Name)))
			}
		default:
			add(source, item.vm.Name, "/etc", "/home", "/srv", "/var/lib")
		}
	}
	ids := make([]string, 0, len(locations))
	for id := range locations {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return locations[ids[i]].label < locations[ids[j]].label })

	unit := "restic-" + folder
	env := resticEnvExample(job, folder, items, planned)
	files := make([]GeneratedFile, 0, 3*len(ids))
	for _, id := range ids {
		loc := locations[id]
		paths := make([]string, 0, len(loc.paths))
		for path := range loc.paths {
			paths = append(paths, path)
		}
		sort.Strings(paths)
		dir := "backup/" + folder + "/" + loc.label + "/"
		service := fmt.Sprintf(`[Unit]
Description=restic backup "%s" of %s
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
EnvironmentFile=/etc/restic/%s.env
ExecStart=/usr/bin/restic backup %s
ExecStart=/usr/bin/restic forget --prune --retry-lock 10m %s
`, unitText(job.Name), unitText(loc.name), folder, strings.Join(paths, " "), resticKeep(job.Keep))
		timer := fmt.Sprintf(`[Unit]
Description=Run %s.service

[Timer]
OnCalendar=%s
RandomizedDelaySec=15m
Persistent=true

[Install]
WantedBy=timers.target
`, unit, resticCalendar[job.Schedule])
		files = append(files,
			GeneratedFile{Path: dir + unit + ".service", Title: job.Name, Content: service},
			GeneratedFile{Path: dir + unit + ".timer", Title: job.Name, Content: timer},
			GeneratedFile{Path: dir + unit + ".env.example", Title: job.Name, Content: env},
		)
	}
	if len(leftOut) > 0 {
		files = append(files, GeneratedFile{Path: "backup/" + folder + "/README.md", Title: job.Name,
			Content: fmt.Sprintf("# Backup job \"%s\"\n%s", oneLine(job.Name), strings.Join(leftOut, ""))})
	}
	return files
}

// unitText writes stored text into a systemd unit line: one line, the
// specifier sign doubled, and no trailing backslash that would join the next line.
func unitText(text string) string {
	return strings.TrimRight(strings.ReplaceAll(oneLine(text), "%", "%%"), "\\ ")
}

// containerBackupPaths: the stack folder and the named volumes of a deployed container.
func containerBackupPaths(guestID string, deployments []HostDeployment) []string {
	for _, dep := range deployments {
		for _, guest := range dep.Guests {
			if guest.GuestID != guestID {
				continue
			}
			paths := []string{"/opt/hlbuilder/" + dep.Folder}
			volumes := guestVolumes(guest, guest.Service.Volumes)
			for _, companion := range guest.Service.Companions {
				volumes = append(volumes[:len(volumes):len(volumes)], guestVolumes(guest, companion.Volumes)...)
			}
			for _, volume := range volumes {
				if volume.Name != "" {
					paths = append(paths, "/var/lib/docker/volumes/"+dep.Folder+"_"+volume.Name+"/_data")
				}
			}
			return paths
		}
	}
	return nil
}

func resticKeep(keep BackupKeep) string {
	var parts []string
	for _, k := range []struct {
		flag  string
		value float64
	}{{"--keep-daily", keep.Daily}, {"--keep-weekly", keep.Weekly}, {"--keep-monthly", keep.Monthly}} {
		if k.value > 0 {
			parts = append(parts, k.flag+" "+strconv.Itoa(int(k.value)))
		}
	}
	if len(parts) == 0 {
		return "--keep-last 10"
	}
	return strings.Join(parts, " ")
}

func resticEnvExample(job BackupJob, folder string, items map[string]backupItem, planned map[string]string) string {
	var b strings.Builder
	b.WriteString("# Copy to /etc/restic/" + folder + ".env, put the repository password in /etc/restic/" + folder + ".password,\n")
	b.WriteString("# then create the repository once: set -a; . /etc/restic/" + folder + ".env; restic init\n")
	b.WriteString("RESTIC_PASSWORD_FILE=/etc/restic/" + folder + ".password\n")
	if job.Target.Kind == "external" {
		fmt.Fprintf(&b, "# the repository of %s, e.g. s3:…, b2:<bucket>:<path>, rest:https://…\nRESTIC_REPOSITORY=\n", oneLine(job.Target.Label))
		return b.String()
	}
	item, found := items[job.Target.ID]
	address := ""
	if found {
		address = backupAddress(item, planned)
	}
	if address == "" {
		name := job.Target.ID
		if found {
			name = item.name()
		}
		fmt.Fprintf(&b, "# %s has no address yet\nRESTIC_REPOSITORY=\n", oneLine(name))
		return b.String()
	}
	fmt.Fprintf(&b, "RESTIC_REPOSITORY=sftp:backup@%s:/srv/restic/%s\n", address, folder)
	return b.String()
}

func pbsFile(build *models.Build, job BackupJob, folder string, items map[string]backupItem, labels map[string]string, planned map[string]string) GeneratedFile {
	storage, server := DNSLabel(job.Target.Label, "external"), job.Target.Label
	if job.Target.Kind != "external" {
		storage, server = labels[job.Target.ID], job.Target.ID
		if item, found := items[job.Target.ID]; found {
			if address := backupAddress(item, planned); address != "" {
				server = address
			} else {
				server = item.name()
			}
		}
	}
	vmids := plannedVMIDs(build, labels)
	seen := map[int]bool{}
	var ids []int
	for id, item := range items {
		if item.vm == nil {
			continue
		}
		if vmid, ok := vmids[id]; ok && !seen[vmid] && backupJobCovers(job, item) {
			seen[vmid] = true
			ids = append(ids, vmid)
		}
	}
	sort.Ints(ids)
	var b strings.Builder
	fmt.Fprintf(&b, "#!/bin/sh\n# Proxmox Backup Server job \"%s\". Run it once on one node of the cluster.\n", oneLine(job.Name))
	b.WriteString("# Replace <FINGERPRINT> with the fingerprint on the PBS dashboard; the first command asks for the password.\n")
	fmt.Fprintf(&b, "pvesm add pbs pbs-%s --server %s --datastore store1 --username backup@pbs --fingerprint <FINGERPRINT> --password\n", storage, shellWord(server))
	if len(ids) == 0 {
		b.WriteString("# No virtual machine or container is covered by this job.\n")
	} else {
		list := make([]string, len(ids))
		for i, id := range ids {
			list[i] = strconv.Itoa(id)
		}
		fmt.Fprintf(&b, "pvesh create /cluster/backup --schedule %q --storage pbs-%s --vmid %s --mode snapshot --enabled 1 --prune-backups %s\n",
			pbsSchedule[job.Schedule], storage, strings.Join(list, ","), pbsKeep(job.Keep))
	}
	return GeneratedFile{Path: "backup/" + folder + "/pbs-" + folder + ".sh", Title: job.Name, Content: b.String()}
}

// shellWord writes an address or a label as one shell word: bare when it is
// plainly safe, quoted otherwise.
func shellWord(value string) string {
	if value != "" && strings.Trim(value, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.:-_") == "" {
		return value
	}
	return shellQuote(oneLine(value))
}

func pbsKeep(keep BackupKeep) string {
	var parts []string
	for _, k := range []struct {
		key   string
		value float64
	}{{"keep-daily", keep.Daily}, {"keep-weekly", keep.Weekly}, {"keep-monthly", keep.Monthly}} {
		if k.value > 0 {
			parts = append(parts, k.key+"="+strconv.Itoa(int(k.value)))
		}
	}
	if len(parts) == 0 {
		return "keep-last=10"
	}
	return strings.Join(parts, ",")
}

func otherBackupReadme(job BackupJob, items map[string]backupItem) string {
	var sources []string
	for _, source := range job.Sources {
		if item, found := items[source]; found {
			sources = append(sources, item.name())
		}
	}
	target := job.Target.Label
	if job.Target.Kind != "external" {
		target = "a device that is no longer in the plan"
		if item, found := items[job.Target.ID]; found {
			target = item.name()
		}
	}
	return fmt.Sprintf("%s: %s to %s, %s, keeping %d daily, %d weekly and %d monthly copies.\n",
		oneLine(job.Name), oneLine(strings.Join(sources, ", ")), oneLine(target), job.Schedule, int(job.Keep.Daily), int(job.Keep.Weekly), int(job.Keep.Monthly))
}
