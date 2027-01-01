package services

import (
	"testing"

	"github.com/Butterski/homelab-builder/backend/internal/models"
)

func twoSites(nameA, nameB string) (models.Build, models.Node, models.Node) {
	internet := wanNode("internet", "Internet", nil)
	detailsA, detailsB := map[string]any{}, map[string]any{}
	if nameA != "" {
		detailsA["site_name"] = nameA
	}
	if nameB != "" {
		detailsB["site_name"] = nameB
	}
	routerA := wanNode("router", "Router A", detailsA)
	routerB := wanNode("router", "Router B", detailsB)
	switchA := wanNode("switch", "Switch A", nil)
	switchB := wanNode("switch", "Switch B", nil)
	outlet := wanNode("power_outlet", "Outlet", nil)
	return models.Build{
		Nodes: []models.Node{internet, routerA, routerB, switchA, switchB, outlet},
		Edges: []models.Edge{
			wanEdge(internet, routerA, "ethernet"), wanEdge(internet, routerB, "ethernet"),
			wanEdge(routerA, switchA, "ethernet"), wanEdge(routerB, switchB, "ethernet"),
			// A power cable joins nothing into one site.
			wanEdge(outlet, switchA, "power"), wanEdge(outlet, switchB, "power"),
		},
	}, routerA, routerB
}

func TestSitesOf(t *testing.T) {
	build, routerA, routerB := twoSites("", "")
	sites := sitesOf(build.Nodes, build.Edges)
	if len(sites) != 2 {
		t.Fatalf("expected two sites, got %+v", sites)
	}
	if sites[0].Name != "Site 1" || sites[0].AnchorID != routerA.ID.String() || sites[1].Name != "Site 2" || sites[1].ID != routerB.ID.String() {
		t.Fatalf("sites = %+v", sites)
	}
	if len(sites[0].NodeIDs) != 2 {
		t.Fatalf("site A holds its router and switch, got %v", sites[0].NodeIDs)
	}

	named, _, _ := twoSites("Home", "Cabin")
	sites = sitesOf(named.Nodes, named.Edges)
	if sites[0].Name != "Home" || sites[1].Name != "Cabin" {
		t.Fatalf("site_name names a site: %+v", sites)
	}
}

func TestSitesOf_RackIsOneSite(t *testing.T) {
	rack := wanNode("rack", "Rack", nil)
	first := wanNode("server_v2", "Server 1", nil)
	second := wanNode("server_v2", "Server 2", nil)
	first.ParentID, second.ParentID = &rack.ID, &rack.ID
	elsewhere := wanNode("server_v2", "Colo", nil)
	sites := sitesOf([]models.Node{second, rack, elsewhere, first}, nil)
	if len(sites) != 2 || sites[0].AnchorID != elsewhere.ID.String() || sites[1].AnchorID != first.ID.String() {
		t.Fatalf("a rack's uncabled servers are one site, the server elsewhere another: %+v", sites)
	}
	if len(sites[1].NodeIDs) != 3 {
		t.Fatalf("the rack's site holds the rack and both servers: %v", sites[1].NodeIDs)
	}

	// Two networks behind the Internet node, both routers in one rack: one place, one site.
	build, routerA, routerB := twoSites("", "")
	build.Nodes = append(build.Nodes, rack)
	for i := range build.Nodes {
		if build.Nodes[i].ID == routerA.ID || build.Nodes[i].ID == routerB.ID {
			build.Nodes[i].ParentID = &rack.ID
		}
	}
	if sites := sitesOf(build.Nodes, build.Edges); len(sites) != 1 {
		t.Fatalf("routers in one rack make one site, got %+v", sites)
	}
}

func TestTraffic_SitesPrefixZonesAndVPNOverlap(t *testing.T) {
	build, routerA, routerB := twoSites("Home", "Cabin")
	build.Edges = append(build.Edges, wanEdge(routerA, routerB, "vpn"))
	plan := &AddressPlan{Networks: []AddressNetwork{
		{ID: routerA.ID.String(), NodeID: routerA.ID.String(), Kind: "router", Name: "Router A", Subnet: "192.168.1.0/24"},
		{ID: routerB.ID.String(), NodeID: routerB.ID.String(), Kind: "router", Name: "Router B", Subnet: "192.168.1.0/24"},
	}}
	report := TrafficReportFor(&build, plan)
	if report.Zones[1].Name != "Home · Router A" || report.Zones[2].Name != "Cabin · Router B" {
		t.Fatalf("zones = %+v", report.Zones)
	}
	found := 0
	for _, issue := range report.Issues {
		if issue.Code == "vpn_subnet_overlap" {
			found++
			if issue.Level != "warning" || issue.Message != "Home and Cabin both use 192.168.1.0/24; traffic over the VPN between them cannot be routed." {
				t.Fatalf("issue = %+v", issue)
			}
		}
	}
	if found != 1 {
		t.Fatalf("expected one overlap warning, got %+v", report.Issues)
	}

	plan.Networks[1].Subnet = "192.168.2.0/24"
	for _, issue := range TrafficReportFor(&build, plan).Issues {
		if issue.Code == "vpn_subnet_overlap" {
			t.Fatalf("different subnets do not overlap: %+v", issue)
		}
	}
}
