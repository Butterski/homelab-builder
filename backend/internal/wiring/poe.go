package wiring

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// PoELoad is what a PoE switch, router or firewall supplies, stored as details.poe_load.
type PoELoad struct {
	LoadW   int  `json:"load_w"`
	BudgetW *int `json:"budget_w"`
	Ports   int  `json:"ports"` // powered devices fed
}

// poeDeviceLimitW is what a powered device may draw per PoE class.
var poeDeviceLimitW = map[string]float64{"af": 13, "at": 25.5, "bt": 71.3}

var poeClasses = map[string]bool{"off": true, "af": true, "at": true, "bt": true}

// PoEFeed is the port of a PSE that powers a device.
type PoEFeed = struct {
	PSE, Handle, Class string
}

// PoEBudgetW is details.poe_budget_w; a string such as "400W" is read with its trailing W removed.
func PoEBudgetW(details map[string]any) float64 {
	value := details["poe_budget_w"]
	if text, ok := value.(string); ok {
		value = strings.TrimSuffix(strings.TrimSpace(strings.ToUpper(text)), "W")
	}
	budget, ok := number(value)
	if !ok || budget < 0 {
		return 0
	}
	return budget
}

// PoEPowered reports whether a device takes its power over Ethernet.
func PoEPowered(details map[string]any) bool {
	powered, _ := details["poe_powered"].(bool)
	return powered
}

// PoEClass is the PoE class a port supplies: "off" for target-0, for any
// handle other than ethN and for nodes without a PoE budget; else the port's
// poe setting, "at" when unset.
func PoEClass(nodeType string, details map[string]any, handle string) string {
	if !hasPortSettings(nodeType) || portIndex(handle) < 0 || PoEBudgetW(details) <= 0 {
		return "off"
	}
	if class := ReadPortConfig(details)[handle].PoE; class != "" {
		return class
	}
	return "at"
}

// poeUplinkTypes are the devices an access point's uplink may end on.
var poeUplinkTypes = map[string]bool{"switch": true, "router": true, "firewall": true}

// dataEdge reports whether an edge is a network cable that can carry PoE:
// any edge that is neither power nor wireless, plus a wireless edge between
// an access_point and a switch, router or firewall, because the canvas draws
// an access point's uplink cable as wireless (pitfall 16).
func dataEdge(edge Edge, byID map[string]*Node) bool {
	if edge.Type == EdgeTypePower {
		return false
	}
	if edge.Type != "wireless" {
		return true
	}
	source, target := byID[edge.Source], byID[edge.Target]
	if source == nil || target == nil {
		return false
	}
	return (source.Type == "access_point" && poeUplinkTypes[target.Type]) || (target.Type == "access_point" && poeUplinkTypes[source.Type])
}

// PoEFeeds maps each PoE-powered device to the PSE port feeding it: the far
// end of its first data edge (dataEdge, edge order) whose far end is
// a PSE port with a class other than "off". A device with no such edge is
// absent from the map.
func PoEFeeds(nodes []Node, edges []Edge) map[string]PoEFeed {
	byID := make(map[string]*Node, len(nodes))
	for i := range nodes {
		byID[nodes[i].ID] = &nodes[i]
	}
	out := map[string]PoEFeed{}
	for _, edge := range edges {
		if !dataEdge(edge, byID) {
			continue
		}
		for _, end := range [2][3]string{{edge.Source, edge.Target, edge.TargetHandle}, {edge.Target, edge.Source, edge.SourceHandle}} {
			device, peer := byID[end[0]], byID[end[1]]
			if device == nil || peer == nil || !PoEPowered(device.Details) {
				continue
			}
			if _, fed := out[device.ID]; fed {
				continue
			}
			if class := PoEClass(peer.Type, peer.Details, end[2]); class != "off" {
				out[device.ID] = PoEFeed{PSE: peer.ID, Handle: end[2], Class: class}
			}
		}
	}
	return out
}

// PoELoads returns the PoE load of every PSE (a node with a PoE budget).
func PoELoads(nodes []Node, edges []Edge) map[string]PoELoad {
	return poeLoads(nodes, PoEFeeds(nodes, edges))
}

func poeLoads(nodes []Node, feeds map[string]PoEFeed) map[string]PoELoad {
	draw := map[string]float64{}
	ports := map[string]int{}
	byID := make(map[string]*Node, len(nodes))
	for i := range nodes {
		byID[nodes[i].ID] = &nodes[i]
	}
	for id, feed := range feeds {
		draw[feed.PSE] += byID[id].DrawW
		ports[feed.PSE]++
	}
	out := map[string]PoELoad{}
	for _, node := range nodes {
		if !hasPortSettings(node.Type) {
			continue
		}
		budget := PoEBudgetW(node.Details)
		if budget <= 0 {
			continue
		}
		rounded := int(math.Round(budget))
		out[node.ID] = PoELoad{LoadW: int(math.Round(draw[node.ID])), BudgetW: &rounded, Ports: ports[node.ID]}
	}
	return out
}

// poeWarnings lists the PoE findings: per PSE over budget, then per powered
// device in node order.
func poeWarnings(nodes []Node, edges []Edge, feeds map[string]PoEFeed) []Issue {
	byID := make(map[string]*Node, len(nodes))
	for i := range nodes {
		byID[nodes[i].ID] = &nodes[i]
	}
	loads := poeLoads(nodes, feeds)
	var issues []Issue
	for _, node := range nodes {
		if load, ok := loads[node.ID]; ok && load.LoadW > *load.BudgetW {
			issues = append(issues, Issue{node.ID, fmt.Sprintf("%s supplies %d W of PoE on a %d W budget", displayName(&node), load.LoadW, *load.BudgetW), "poe_budget_exceeded"})
		}
	}
	for _, node := range nodes {
		if !PoEPowered(node.Details) {
			continue
		}
		name := displayName(&node)
		if feed, ok := feeds[node.ID]; ok {
			if limit := poeDeviceLimitW[feed.Class]; node.DrawW > limit {
				issues = append(issues, Issue{node.ID, fmt.Sprintf("%s draws %s W, more than 802.3%s on %s %s delivers (%s W)",
					name, formatWatts(node.DrawW), feed.Class, displayName(byID[feed.PSE]), feed.Handle, formatWatts(limit)), "poe_class_low"})
			}
			continue
		}
		var cables []Edge
		for _, edge := range edges {
			if dataEdge(edge, byID) && (edge.Source == node.ID || edge.Target == node.ID) && byID[edge.Source] != nil && byID[edge.Target] != nil {
				cables = append(cables, edge)
			}
		}
		switch len(cables) {
		case 0:
			issues = append(issues, Issue{node.ID, fmt.Sprintf("%s is powered over Ethernet but has no cable", name), "poe_no_cable"})
		case 1:
			peer, handle := cables[0].Target, cables[0].TargetHandle
			if peer == node.ID {
				peer, handle = cables[0].Source, cables[0].SourceHandle
			}
			issues = append(issues, Issue{node.ID, fmt.Sprintf("%s is powered over Ethernet, but %s %s supplies no PoE", name, displayName(byID[peer]), handle), "poe_port_off"})
		}
	}
	return issues
}

// upsRuntimeMin estimates how long a UPS holds a load, nil when unknown.
func upsRuntimeMin(details map[string]any, load float64) *float64 {
	wh, _ := number(details["battery_wh"])
	if wh <= 0 {
		if va, _ := number(details["capacity_va"]); va > 0 {
			wh = va * 0.144
		}
	}
	if wh <= 0 || load <= 0 {
		return nil
	}
	f := 0.5
	if capacity := CapacityW("ups", details, 0); capacity > 0 {
		f = load / capacity
	}
	usable := math.Min(0.6, math.Max(0.2, 0.6-0.4*f))
	minutes := math.Round(wh*0.9*usable/load*60*10) / 10
	return &minutes
}

func formatWatts(watts float64) string {
	return strconv.FormatFloat(watts, 'f', -1, 64)
}
