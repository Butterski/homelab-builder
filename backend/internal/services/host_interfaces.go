package services

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/Butterski/homelab-builder/backend/internal/inventory"
	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
)

// multiNICNodeTypes take extra network interfaces and a management port.
// NIC 1 is the uplink (target-0); NIC k ≥ 2 is the top handle nic-<k-1>, and
// the management port (BMC) is the handle bmc. Mirrors MULTI_NIC_TYPES in
// frontend/src/features/builder/lib/host-interfaces.ts.
var multiNICNodeTypes = map[string]bool{"server": true, "server_v2": true, "nas": true, "pc": true, "minipc": true, "sbc": true}

const (
	bmcHandle       = "bmc"
	maxNICCount     = 4
	maxBonds        = 4
	maxIfaceComment = 80
)

var (
	secondaryHandlePattern = regexp.MustCompile(`^nic-\d+$`)
	bondNamePattern        = regexp.MustCompile(`^bond[0-7]$`)
	hostIfaceRoles         = map[string]bool{"data": true, "storage": true, "mgmt": true}
	bondModeLabels         = map[string]string{"802.3ad": "LACP", "active-backup": "active-backup", "balance-alb": "ALB"}
)

// isSecondaryHandle reports whether a handle is an extra interface of a host:
// nic-N or the management port.
func isSecondaryHandle(handle string) bool {
	return handle == bmcHandle || secondaryHandlePattern.MatchString(handle)
}

// secondaryHandleOf is the nic-N or bmc handle at either end of a cable, else
// "". Two cables between one pair of devices differ by it.
func secondaryHandleOf(sourceHandle, targetHandle string) string {
	if isSecondaryHandle(sourceHandle) {
		return sourceHandle
	}
	if isSecondaryHandle(targetHandle) {
		return targetHandle
	}
	return ""
}

func secondaryHandle(edge EdgeDTO) string {
	return secondaryHandleOf(edge.SourceHandle, edge.TargetHandle)
}

// nicCount reads details.nic_count: the data NICs of a host, 1 to 4.
func nicCount(details map[string]any) int {
	n, ok := asNumber(details["nic_count"])
	if !ok || n < 1 || n != math.Trunc(n) {
		return 1
	}
	return int(math.Min(n, maxNICCount))
}

func hasBMC(details map[string]any) bool {
	on, _ := details["bmc"].(bool)
	return on
}

// secondaryHandles lists the extra interfaces of a node: nic-1.., then bmc.
func secondaryHandles(nodeType string, details map[string]any) []string {
	if !multiNICNodeTypes[nodeType] {
		return nil
	}
	count := nicCount(details)
	handles := make([]string, 0, count)
	for i := 1; i < count; i++ {
		handles = append(handles, "nic-"+strconv.Itoa(i))
	}
	if hasBMC(details) {
		handles = append(handles, bmcHandle)
	}
	return handles
}

// nicNumber is the number a person gives an interface: target-0 is NIC 1,
// nic-N is NIC N+1; 0 for any other handle.
func nicNumber(handle string) int {
	if handle == TargetHandle {
		return 1
	}
	if !secondaryHandlePattern.MatchString(handle) {
		return 0
	}
	n, _ := strconv.Atoi(strings.TrimPrefix(handle, "nic-"))
	return n + 1
}

// interfaceType is the hlbIPAM zone of an extra interface: "bmc" or "nic".
func interfaceType(handle string) string {
	if handle == bmcHandle {
		return "bmc"
	}
	return "nic"
}

// interfaceName names an interface as the address plan shows it.
func interfaceName(hostName, handle string) string {
	if handle == bmcHandle {
		return hostName + " · BMC"
	}
	return fmt.Sprintf("%s · NIC %d", hostName, nicNumber(handle))
}

// interfaceLabel is the DNS label of an interface: <host label>-bmc or
// <host label>-nic<k>.
func interfaceLabel(hostLabel, handle string) string {
	if handle == bmcHandle {
		return hostLabel + "-bmc"
	}
	return fmt.Sprintf("%s-nic%d", hostLabel, nicNumber(handle))
}

// endpointID is the id hlbIPAM knows one end of a cable by: an extra
// interface of a host is a node of its own, "<node>:<handle>".
func endpointID(nodeID, nodeType, handle string) string {
	if multiNICNodeTypes[nodeType] && isSecondaryHandle(handle) {
		return nodeID + ":" + handle
	}
	return nodeID
}

// hostIface is what the owner set for one extra interface (details.host_ifaces).
type hostIface struct {
	Mode, IP, MAC string
}

// hostIfaceOf reads the settings of one interface; the mode defaults to auto.
func hostIfaceOf(details map[string]any, handle string) hostIface {
	ifaces, _ := details["host_ifaces"].(map[string]any)
	entry, _ := ifaces[handle].(map[string]any)
	mode, _ := entry["mode"].(string)
	ip, _ := entry["ip"].(string)
	mac, _ := entry["mac"].(string)
	return hostIface{Mode: normalizeAddressMode(mode), IP: strings.TrimSpace(ip), MAC: strings.TrimSpace(mac)}
}

// hostBond is one bond of a host. Members are in NIC order, so the first is
// target-0 whenever the uplink is bonded.
type hostBond struct {
	Name, Mode string
	Members    []string
}

// readBonds reads details.bonds, leaving out entries that cannot be read.
func readBonds(details map[string]any) []hostBond {
	list, _ := details["bonds"].([]any)
	bonds := make([]hostBond, 0, len(list))
	for _, item := range list {
		entry, ok := item.(map[string]any)
		if !ok {
			continue
		}
		bond := hostBond{}
		bond.Name, _ = entry["name"].(string)
		bond.Mode, _ = entry["mode"].(string)
		members, _ := entry["members"].([]any)
		for _, member := range members {
			if handle, ok := member.(string); ok && nicNumber(handle) > 0 {
				bond.Members = append(bond.Members, handle)
			}
		}
		if len(bond.Members) == 0 {
			continue
		}
		sort.SliceStable(bond.Members, func(i, j int) bool { return nicNumber(bond.Members[i]) < nicNumber(bond.Members[j]) })
		bonds = append(bonds, bond)
	}
	return bonds
}

// bondLeads maps every bonded handle of a host to the first member of its
// bond: the one interface the bond's traffic is addressed on.
func bondLeads(details map[string]any) map[string]string {
	leads := map[string]string{}
	for _, bond := range readBonds(details) {
		for _, member := range bond.Members {
			leads[member] = bond.Members[0]
		}
	}
	return leads
}

// ── Save validation ─────────────────────────────────────────────────────────

// validateHostInterfaces checks the extra interfaces, management ports and
// bonds a save carries.
func validateHostInterfaces(nodes []NodeDTO) error {
	for _, node := range nodes {
		if err := validateNodeInterfaces(node); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidTopology, err)
		}
	}
	return nil
}

func validateNodeInterfaces(node NodeDTO) error {
	name, details := node.Name, node.Details
	present := false
	for _, key := range []string{"nic_count", "bmc", "host_ifaces", "bonds"} {
		if _, ok := details[key]; ok {
			present = true
		}
	}
	if !present {
		return nil
	}
	if !multiNICNodeTypes[node.Type] {
		return fmt.Errorf("%s: only servers, NAS, PCs, mini PCs and SBCs take extra network interfaces", name)
	}
	if value, ok := details["nic_count"]; ok {
		n, isNumber := asNumber(value)
		if !isNumber || n != math.Trunc(n) || n < 1 || n > maxNICCount {
			return fmt.Errorf("%s: nic_count must be a whole number from 1 to %d", name, maxNICCount)
		}
	}
	if value, ok := details["bmc"]; ok {
		if _, isBool := value.(bool); !isBool {
			return fmt.Errorf("%s: bmc must be true or false", name)
		}
	}
	exists := map[string]bool{}
	for _, handle := range secondaryHandles(node.Type, details) {
		exists[handle] = true
	}
	if value, ok := details["host_ifaces"]; ok {
		ifaces, isMap := value.(map[string]any)
		if !isMap {
			return fmt.Errorf("%s: host_ifaces must map each interface to its settings", name)
		}
		handles := make([]string, 0, len(ifaces))
		for handle := range ifaces {
			handles = append(handles, handle)
		}
		sort.Strings(handles)
		for _, handle := range handles {
			if !exists[handle] {
				return fmt.Errorf("%s: %s is not an interface of this device", name, handle)
			}
			entry, isMap := ifaces[handle].(map[string]any)
			if !isMap {
				return fmt.Errorf("%s: the settings of interface %s must be an object", name, handle)
			}
			if err := validateIfaceEntry(name, handle, entry); err != nil {
				return err
			}
		}
	}
	if value, ok := details["bonds"]; ok {
		if err := validateBonds(name, value, exists); err != nil {
			return err
		}
	}
	return nil
}

// ifaceText reads an optional text setting; ok is false for a value that is
// not text.
func ifaceText(entry map[string]any, key string) (string, bool) {
	value, present := entry[key]
	if !present || value == nil {
		return "", true
	}
	text, ok := value.(string)
	return strings.TrimSpace(text), ok
}

func validateIfaceEntry(name, handle string, entry map[string]any) error {
	mode, ok := ifaceText(entry, "mode")
	if !ok || (mode != "" && !addressModes[mode]) {
		return fmt.Errorf("%s: interface %s has an unknown address mode", name, handle)
	}
	ip, ok := ifaceText(entry, "ip")
	if mode == addressModeStatic && (!ok || !isIPv4(ip)) {
		return fmt.Errorf("%s: interface %s is static and needs an IPv4 address", name, handle)
	}
	if !ok || (ip != "" && !isIPv4(ip)) {
		return fmt.Errorf("%s: interface %s has an invalid IPv4 address", name, handle)
	}
	mac, ok := ifaceText(entry, "mac")
	if ok && mac != "" {
		_, ok = inventory.NormalizeMAC(mac)
	}
	if !ok {
		return fmt.Errorf("%s: interface %s has an invalid MAC address", name, handle)
	}
	role, ok := ifaceText(entry, "role")
	if !ok || (role != "" && !hostIfaceRoles[role]) {
		return fmt.Errorf("%s: interface %s has an unknown role", name, handle)
	}
	comment, ok := ifaceText(entry, "comment")
	if !ok {
		return fmt.Errorf("%s: the comment of %s must be text", name, handle)
	}
	if utf8.RuneCountInString(comment) > maxIfaceComment {
		return fmt.Errorf("%s: the comment of %s is longer than %d characters", name, handle, maxIfaceComment)
	}
	return nil
}

func validateBonds(name string, value any, exists map[string]bool) error {
	list, ok := value.([]any)
	if !ok {
		return fmt.Errorf("%s: bonds must be a list", name)
	}
	if len(list) > maxBonds {
		return fmt.Errorf("%s: at most %d bonds", name, maxBonds)
	}
	names := map[string]bool{}
	bonded := map[string]bool{}
	for _, item := range list {
		entry, ok := item.(map[string]any)
		if !ok {
			return fmt.Errorf("%s: each bond must be an object", name)
		}
		bondName, _ := entry["name"].(string)
		label := bondName
		if label == "" {
			label = "a bond"
		}
		if !bondNamePattern.MatchString(bondName) || names[bondName] {
			return fmt.Errorf("%s: %s needs a name bond0 to bond7, used once", name, label)
		}
		names[bondName] = true
		if mode, _ := entry["mode"].(string); bondModeLabels[mode] == "" {
			return fmt.Errorf("%s: %s has an unknown mode", name, label)
		}
		members, ok := entry["members"].([]any)
		if !ok || len(members) < 2 || len(members) > 4 {
			return fmt.Errorf("%s: %s needs 2 to 4 members from its own NICs", name, label)
		}
		seen := map[string]bool{}
		for _, member := range members {
			handle, ok := member.(string)
			if !ok || seen[handle] || (handle != TargetHandle && (!exists[handle] || handle == bmcHandle)) {
				return fmt.Errorf("%s: %s needs 2 to 4 members from its own NICs", name, label)
			}
			seen[handle] = true
			if bonded[handle] {
				return fmt.Errorf("%s: %s is in two bonds", name, handle)
			}
			bonded[handle] = true
		}
	}
	return nil
}

// handleExists reports whether a cable may end on an extra interface of a
// node: nic-N below nic_count, or bmc with details.bmc on.
func handleExists(node NodeDTO, handle string) bool {
	for _, existing := range secondaryHandles(node.Type, node.Details) {
		if existing == handle {
			return true
		}
	}
	return false
}

// ── Warnings ────────────────────────────────────────────────────────────────

// hostInterfaceWarnings reports bonds whose cables cannot work: an LACP bond
// split over two devices, and a member without a cable.
func hostInterfaceWarnings(nodes []models.Node, edges []models.Edge) []validationIssue {
	nameByID := make(map[string]string, len(nodes))
	for _, node := range nodes {
		nameByID[node.ID.String()] = node.Name
	}
	farEnds := map[string][]string{}
	for _, edge := range edges {
		if edge.Type == "vpn" || edge.Type == "wireless" || edge.Type == wiring.EdgeTypePower {
			continue
		}
		source, target := edge.SourceNodeID.String(), edge.TargetNodeID.String()
		sourceKey := source + "\x00" + defaultString(edge.SourceHandle, "eth0")
		targetKey := target + "\x00" + defaultString(edge.TargetHandle, TargetHandle)
		farEnds[sourceKey] = append(farEnds[sourceKey], target)
		farEnds[targetKey] = append(farEnds[targetKey], source)
	}
	var issues []validationIssue
	for _, node := range nodes {
		if !multiNICNodeTypes[node.Type] {
			continue
		}
		details, _ := detailsMap(node.Details)
		nid := node.ID.String()
		for _, bond := range readBonds(details) {
			var ends []string
			seen := map[string]bool{}
			for _, member := range bond.Members {
				far := farEnds[nid+"\x00"+member]
				if len(far) == 0 {
					issues = append(issues, validationIssue{NodeID: nid, Code: "bond_member_uncabled",
						Message: fmt.Sprintf("%s of %s: NIC %d has no cable.", bond.Name, node.Name, nicNumber(member))})
					continue
				}
				for _, id := range far {
					if !seen[id] {
						seen[id] = true
						ends = append(ends, id)
					}
				}
			}
			if bond.Mode == "802.3ad" && len(ends) >= 2 {
				issues = append(issues, validationIssue{NodeID: nid, Code: "bond_lacp_split",
					Message: fmt.Sprintf("%s of %s uses LACP, but its cables end on %s and %s; LACP needs both on one switch.", bond.Name, node.Name, nameByID[ends[0]], nameByID[ends[1]])})
			}
		}
	}
	return issues
}
