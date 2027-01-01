package services

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/Butterski/homelab-builder/backend/internal/models"
	"github.com/Butterski/homelab-builder/backend/internal/wiring"
)

// Site is one network behind a line of its own. Sites are derived from the
// graph, never stored.
type Site struct {
	ID, Name, AnchorID string
	NodeIDs            []string
}

// siteGatewayTypes are the types that make a connected group of devices a site.
var siteGatewayTypes = map[string]bool{"router": true, "firewall": true, "modem": true, "vps": true, "server_v2": true}

// sitesOf drops the Internet node and every vpn and power edge; each connected
// component over the remaining edges that holds a router, firewall, modem, vps
// or server_v2 is a site. A rack and what is in it (parent_id) stand in one
// place, so they are connected whether they are cabled or not. AnchorID: the
// component's node cabled to the Internet node, else its first router by name,
// else its first gateway type by name. ID = AnchorID. Name: the anchor's
// details.site_name, else "Site N", where N is the site's place in the list.
// The list is sorted by anchor name, then anchor id.
func sitesOf(nodes []models.Node, edges []models.Edge) []Site {
	parent := make(map[string]string, len(nodes))
	byID := make(map[string]models.Node, len(nodes))
	internet := map[string]bool{}
	for _, node := range nodes {
		id := node.ID.String()
		byID[id] = node
		if node.Type == nodeTypeInternet {
			internet[id] = true
			continue
		}
		parent[id] = id
	}
	var find func(string) string
	find = func(id string) string {
		for parent[id] != id {
			parent[id] = parent[parent[id]]
			id = parent[id]
		}
		return id
	}
	onLine := map[string]bool{}
	for _, edge := range edges {
		if edge.Type == "vpn" || edge.Type == wiring.EdgeTypePower {
			continue
		}
		source, target := edge.SourceNodeID.String(), edge.TargetNodeID.String()
		if internet[source] {
			onLine[target] = true
			continue
		}
		if internet[target] {
			onLine[source] = true
			continue
		}
		if _, ok := parent[source]; !ok {
			continue
		}
		if _, ok := parent[target]; !ok {
			continue
		}
		parent[find(source)] = find(target)
	}
	for _, node := range nodes {
		if node.ParentID == nil {
			continue
		}
		id, rack := node.ID.String(), node.ParentID.String()
		if _, ok := parent[id]; !ok {
			continue
		}
		if _, ok := parent[rack]; !ok {
			continue
		}
		parent[find(id)] = find(rack)
	}

	groups := map[string][]models.Node{}
	for _, node := range nodes {
		id := node.ID.String()
		if _, ok := parent[id]; ok {
			root := find(id)
			groups[root] = append(groups[root], node)
		}
	}
	less := func(a, b models.Node) bool {
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID.String() < b.ID.String()
	}
	var sites []Site
	for _, members := range groups {
		sort.Slice(members, func(i, j int) bool { return less(members[i], members[j]) })
		var anchor *models.Node
		for _, pick := range []func(models.Node) bool{
			func(n models.Node) bool { return onLine[n.ID.String()] },
			func(n models.Node) bool { return n.Type == "router" },
			func(n models.Node) bool { return siteGatewayTypes[n.Type] },
		} {
			for i := range members {
				if pick(members[i]) {
					anchor = &members[i]
					break
				}
			}
			if anchor != nil {
				break
			}
		}
		hasGateway := false
		for _, member := range members {
			hasGateway = hasGateway || siteGatewayTypes[member.Type]
		}
		if !hasGateway || anchor == nil {
			continue
		}
		ids := make([]string, len(members))
		for i, member := range members {
			ids[i] = member.ID.String()
		}
		sort.Strings(ids)
		sites = append(sites, Site{ID: anchor.ID.String(), AnchorID: anchor.ID.String(), NodeIDs: ids})
	}
	sort.Slice(sites, func(i, j int) bool { return less(byID[sites[i].AnchorID], byID[sites[j].AnchorID]) })
	for i := range sites {
		var details struct {
			SiteName string `json:"site_name"`
		}
		_ = json.Unmarshal(byID[sites[i].AnchorID].Details, &details)
		sites[i].Name = strings.TrimSpace(details.SiteName)
		if sites[i].Name == "" {
			sites[i].Name = fmt.Sprintf("Site %d", i+1)
		}
	}
	return sites
}

// siteOfNode maps each node id to the site that holds it.
func siteOfNode(sites []Site) map[string]*Site {
	out := map[string]*Site{}
	for i := range sites {
		for _, id := range sites[i].NodeIDs {
			out[id] = &sites[i]
		}
	}
	return out
}
