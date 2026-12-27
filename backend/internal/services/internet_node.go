package services

import (
	"errors"
	"fmt"
)

const (
	maxInternetPorts  = 16
	maxUplinkMbps     = 100000
	maxSiteNameLength = 40
)

// deviceCategories are the kinds of a generic device; the canvas draws the
// category's icon on its card.
var deviceCategories = []string{
	"camera", "doorbell", "smart_plug", "tv", "speaker", "thermostat", "phone", "printer", "tablet", "other",
}

// internetPeerTypes may be cabled to the Internet node: the devices that
// dial out to the provider.
var internetPeerTypes = map[string]bool{"modem": true, "router": true, "firewall": true, "vps": true, "server_v2": true}

// internetLinkIssue explains why a link with an Internet end is refused, or
// returns "" when it is fine or has no Internet end.
func internetLinkIssue(source, target NodeDTO, connectionType string) string {
	peer := target
	switch {
	case source.Type == nodeTypeInternet:
	case target.Type == nodeTypeInternet:
		peer = source
	default:
		return ""
	}
	if !internetPeerTypes[peer.Type] {
		return fmt.Sprintf("%s cannot connect to the Internet directly; connect a modem, router, firewall or VPS", displayName(peer))
	}
	if connectionType != "" && connectionType != "ethernet" {
		return fmt.Sprintf("%s connects to the Internet with a cable (ethernet), not %s", displayName(peer), connectionType)
	}
	return ""
}

func checkInternetLink(source, target NodeDTO, connectionType string) error {
	if issue := internetLinkIssue(source, target, connectionType); issue != "" {
		return errors.New(issue)
	}
	return nil
}

func displayName(node NodeDTO) string {
	if node.Name != "" {
		return node.Name
	}
	return node.ID
}

func (ed *topologyEditor) hasNodeOfType(nodeType string) bool {
	for _, node := range ed.graph.Nodes {
		if node.Type == nodeType {
			return true
		}
	}
	return false
}
