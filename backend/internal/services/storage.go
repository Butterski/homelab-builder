package services

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/inventory"
	"github.com/Butterski/homelab-builder/backend/internal/models"
)

// storagePool is one entry of details.storage_pools on a component host.
type storagePool struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Layout string   `json:"layout"`
	Disks  []string `json:"disks"`
}

// storageDisk is a disk component of a host, as pools see it.
type storageDisk struct {
	Name     string
	SizeGB   float64
	Quantity int
}

const maxStoragePools = 16

var poolLayoutLabels = map[string]string{
	"single": "Single disk", "stripe": "Stripe (no redundancy)", "mirror": "Mirror",
	"raidz1": "RAIDZ1", "raidz2": "RAIDZ2", "raidz3": "RAIDZ3", "raid10": "RAID 10",
}

var capacityPattern = regexp.MustCompile(`(?i)^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(TB|T|GB|G)?\s*$`)

// capacityGB reads a storage size: a number is GB; a string such as "4TB", "500 GB" or "2x 2TB"
// is parsed with TB = 1000 GB; anything else is 0.
func capacityGB(value any) float64 {
	switch v := value.(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case json.Number:
		f, _ := v.Float64()
		return f
	case string:
		m := capacityPattern.FindStringSubmatch(v)
		if m == nil {
			return 0
		}
		size, err := strconv.ParseFloat(m[2], 64)
		if err != nil {
			return 0
		}
		if unit := strings.ToUpper(m[3]); unit == "TB" || unit == "T" {
			size *= 1000
		}
		if m[1] != "" {
			count, _ := strconv.Atoi(m[1])
			size *= float64(count)
		}
		return size
	}
	return 0
}

// diskSizes lists the sizes of a pool's disks; a component placed with inventory_quantity N counts N times.
func diskSizes(disks map[string]storageDisk, pool storagePool) []float64 {
	var sizes []float64
	for _, id := range pool.Disks {
		disk, ok := disks[id]
		if !ok {
			continue
		}
		for range max(1, disk.Quantity) {
			sizes = append(sizes, disk.SizeGB)
		}
	}
	return sizes
}

func minPoolDisks(layout string) int {
	switch layout {
	case "single":
		return 1
	case "stripe", "mirror":
		return 2
	case "raidz1":
		return 3
	case "raidz2", "raid10":
		return 4
	case "raidz3":
		return 5
	}
	return 0
}

func raidzParity(layout string) int {
	switch layout {
	case "raidz1":
		return 1
	case "raidz2":
		return 2
	case "raidz3":
		return 3
	}
	return 0
}

func smallest(sizes []float64) float64 {
	if len(sizes) == 0 {
		return 0
	}
	low := sizes[0]
	for _, s := range sizes[1:] {
		low = math.Min(low, s)
	}
	return low
}

func poolUsableGB(layout string, sizes []float64) float64 {
	n := len(sizes)
	if n == 0 {
		return 0
	}
	switch layout {
	case "single", "stripe":
		sum := 0.0
		for _, s := range sizes {
			sum += s
		}
		return sum
	case "mirror":
		return smallest(sizes)
	case "raidz1", "raidz2", "raidz3":
		k := raidzParity(layout)
		if n <= k {
			return 0
		}
		return float64(n-k) * smallest(sizes)
	case "raid10":
		return float64(n/2) * smallest(sizes)
	}
	return 0
}

// poolTolerance is how many failed disks a pool survives.
func poolTolerance(layout string, disks int) int {
	switch layout {
	case "mirror":
		return max(0, disks-1)
	case "raidz1", "raidz2", "raidz3":
		return raidzParity(layout)
	case "raid10":
		return 1
	}
	return 0
}

// poolWastedGB is the space lost because a redundant pool's disks differ in size.
func poolWastedGB(layout string, sizes []float64) float64 {
	switch layout {
	case "mirror", "raidz1", "raidz2", "raidz3", "raid10":
		sum := 0.0
		for _, s := range sizes {
			sum += s
		}
		return sum - float64(len(sizes))*smallest(sizes)
	}
	return 0
}

func intOf(value any) int {
	switch v := value.(type) {
	case float64:
		return int(v)
	case int:
		return v
	case json.Number:
		n, _ := v.Int64()
		return int(n)
	}
	return 0
}

func storageDiskOf(name string, details map[string]any) storageDisk {
	return storageDisk{Name: name, SizeGB: capacityGB(details["storage"]), Quantity: intOf(details[inventory.DetailQuantity])}
}

// readStoragePools decodes details.storage_pools; ok is false when the value is not a list of pools.
func readStoragePools(details map[string]any) ([]storagePool, bool) {
	raw, present := details["storage_pools"]
	if !present || raw == nil {
		return nil, true
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return nil, false
	}
	var pools []storagePool
	if err := json.Unmarshal(data, &pools); err != nil {
		return nil, false
	}
	return pools, true
}

// validateStoragePools checks every host's storage pools and the pool of each guest.
func validateStoragePools(nodes []NodeDTO) error {
	for _, node := range nodes {
		if err := validateNodeStoragePools(node); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
	}
	return nil
}

func validateNodeStoragePools(node NodeDTO) error {
	host := node.Name
	pools, ok := readStoragePools(node.Details)
	if !ok {
		return fmt.Errorf("%s: storage_pools must be a list of pools", host)
	}
	disks := map[string]storageDisk{}
	if componentHostNodeTypes[node.Type] {
		for _, component := range node.InternalComponents {
			if component.Type == "disk" {
				disks[component.ID] = storageDiskOf(component.Name, component.Details)
			}
		}
	}
	if len(pools) > 0 && len(disks) == 0 {
		return fmt.Errorf("%s: storage pools are only planned on hosts with disks", host)
	}
	if len(pools) > maxStoragePools {
		return fmt.Errorf("%s: at most %d storage pools", host, maxStoragePools)
	}
	names := map[string]bool{}
	poolIDs := map[string]bool{}
	pooled := map[string]bool{}
	for _, pool := range pools {
		name := strings.TrimSpace(pool.Name)
		key := strings.ToLower(name)
		if name == "" || utf8.RuneCountInString(name) > 40 || names[key] {
			return fmt.Errorf("%s: pool names must be 1-40 characters and used once", host)
		}
		names[key] = true
		label, known := poolLayoutLabels[pool.Layout]
		if !known {
			return fmt.Errorf("%s: pool %s has an unknown layout", host, name)
		}
		for _, id := range pool.Disks {
			disk, isDisk := disks[id]
			if !isDisk {
				return fmt.Errorf("%s: pool %s uses %s, which is not a disk of this host", host, name, id)
			}
			if pooled[id] {
				return fmt.Errorf("%s: disk %s is in two pools", host, disk.Name)
			}
			pooled[id] = true
		}
		count := len(diskSizes(disks, pool))
		if pool.Layout == "single" {
			if count != 1 {
				return fmt.Errorf("%s: a single-disk pool holds exactly one disk", host)
			}
		} else if need := minPoolDisks(pool.Layout); count < need {
			return fmt.Errorf("%s: pool %s needs at least %d disks for %s", host, name, need, label)
		}
		if pool.Layout == "raid10" && count%2 != 0 {
			return fmt.Errorf("%s: pool %s needs an even number of disks", host, name)
		}
		if pool.ID != "" {
			poolIDs[pool.ID] = true
		}
	}
	for _, vm := range node.VMs {
		pool, _ := vm.Details["pool"].(string)
		if _, present := vm.Details["pool"]; present && (pool == "" || !poolIDs[pool]) {
			return fmt.Errorf("%s on %s: its pool is not a pool of this host", vm.Name, host)
		}
	}
	return nil
}

// storageWarnings reports pools planned near full and pools without redundancy that hold data.
func storageWarnings(nodes []models.Node) []validationIssue {
	sorted := append([]models.Node(nil), nodes...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Name < sorted[j].Name })
	var issues []validationIssue
	for _, node := range sorted {
		pools, ok := readStoragePools(readNodeDetails(node))
		if !ok || len(pools) == 0 {
			continue
		}
		disks := map[string]storageDisk{}
		for _, component := range node.InternalComponents {
			if component.Type != "disk" {
				continue
			}
			componentDetails, _ := detailsMap(component.Details)
			disks[component.ID.String()] = storageDiskOf(component.Name, componentDetails)
		}
		for _, pool := range pools {
			usable := poolUsableGB(pool.Layout, diskSizes(disks, pool))
			used := 0.0
			stateful := false
			for _, vm := range node.VirtualMachines {
				vmDetails := readGuestDetails(vm)
				if id, _ := vmDetails["pool"].(string); id == "" || id != pool.ID {
					continue
				}
				size := capacityGB(vmDetails[guestDiskKey])
				if _, set := vmDetails[guestDiskKey]; !set {
					size = 10
				}
				used += size
				if service, found := guestService(vm); found && service.Stateful {
					stateful = true
				}
			}
			nodeID := node.ID.String()
			if usable > 0 && used > 0.9*usable {
				issues = append(issues, validationIssue{NodeID: nodeID, Code: "pool_full", Message: fmt.Sprintf(
					"Pool %s of %s is planned at %d%% (%s of %s GB)", pool.Name, node.Name,
					int(math.Round(used/usable*100)), formatGB(used), formatGB(usable))})
			}
			if (pool.Layout == "single" || pool.Layout == "stripe") && (node.Type == "nas" || stateful) {
				issues = append(issues, validationIssue{NodeID: nodeID, Code: "pool_no_redundancy", Message: fmt.Sprintf(
					"Pool %s of %s survives no failed disk", pool.Name, node.Name)})
			}
		}
	}
	return issues
}

func formatGB(value float64) string {
	return strconv.FormatFloat(math.Round(value*10)/10, 'f', -1, 64)
}

// jsonHasKey reports whether a JSON object has the top-level key, as
// Postgres jsonb_exists does.
func jsonHasKey(raw json.RawMessage, key string) bool {
	if !bytes.Contains(raw, []byte(`"`+key+`"`)) {
		return false
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return false
	}
	_, ok := fields[key]
	return ok
}

// poolHosts are the nodes of a build that plan storage pools.
func poolHosts(nodes []models.Node) []models.Node {
	var hosts []models.Node
	for _, node := range nodes {
		if jsonHasKey(node.Details, "storage_pools") {
			hosts = append(hosts, node)
		}
	}
	return hosts
}
