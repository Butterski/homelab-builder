package models

// ── Request DTOs ──

// AllocateRequest is the input for POST /api/v1/allocate and POST /api/v1/validate.
type AllocateRequest struct {
	Routers     []RouterDTO             `json:"routers"`
	Nodes       []NodeDTO               `json:"nodes"`
	CustomZones map[string]ZoneOverride `json:"custom_zones,omitempty"`
}

type RouterDTO struct {
	ID          string `json:"id"`
	GatewayIP   string `json:"gateway_ip,omitempty"`
	Subnet      string `json:"subnet,omitempty"`
	DHCPEnabled bool   `json:"dhcp_enabled,omitempty"`
	// Plan holds the owner's settings for this network; nil keeps the defaults.
	Plan *NetworkPlan `json:"plan,omitempty"`
}

// NetworkPlan is what the owner set for one network. Every field is optional;
// an empty plan allocates exactly like no plan.
type NetworkPlan struct {
	// Ranges maps an infrastructure type to the offsets its devices take.
	Ranges map[string]RoleRange `json:"ranges,omitempty"`
	// HostStart is the offset where compute-host blocks start; 0 = default.
	HostStart int `json:"host_start,omitempty"`
	// HostBlock is the number of addresses per compute host (the host and its
	// guests); 0 = the dynamic step.
	HostBlock int `json:"host_block,omitempty"`
	// DHCPStart and DHCPEnd replace the computed pool when both are set and
	// DHCP is on.
	DHCPStart    string        `json:"dhcp_start,omitempty"`
	DHCPEnd      string        `json:"dhcp_end,omitempty"`
	Reservations []Reservation `json:"reservations,omitempty"`
}

// RoleRange is an inclusive range of offsets from the network address.
// End 0 is open-ended: the search runs to the top of the subnet, then wraps.
type RoleRange struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// Reservation keeps an address free for something that is not on the canvas.
type Reservation struct {
	IP    string `json:"ip"`
	Label string `json:"label"`
}

// Address modes of a node or guest. "" and unknown values mean ModeAuto.
const (
	ModeAuto   = "auto"
	ModeStatic = "static"
	ModeDHCP   = "dhcp"
	ModeNone   = "none"
)

type NodeDTO struct {
	ID          string   `json:"id"`
	Type        string   `json:"type"`
	Connections []string `json:"connections"`
	ExistingIP  string   `json:"existing_ip,omitempty"`
	VMs         []VMDTO  `json:"vms,omitempty"`
	// DHCPClients is the number of leases this node needs for devices behind it
	// that are not listed themselves: seats at a LAN table, Wi-Fi clients.
	DHCPClients int `json:"dhcp_clients,omitempty"`
	// Mode is the address mode; "" = auto. A static node sends ExistingIP.
	Mode string `json:"mode,omitempty"`
	// MirrorOf names the host of a second network interface: the interface
	// takes the host's host number in its own subnet when that one is free.
	MirrorOf string `json:"mirror_of,omitempty"`
}

type VMDTO struct {
	ID         string `json:"id"`
	ExistingIP string `json:"existing_ip,omitempty"`
	// Mode is the address mode; "" = auto. A static guest sends ExistingIP.
	Mode string `json:"mode,omitempty"`
}

type ZoneOverride struct {
	BaseOffset int  `json:"base_offset"`
	Step       int  `json:"step"`
	CanHostVMs bool `json:"can_host_vms"`
}

// ── Response DTOs ──

type AllocateResponse struct {
	Routers   []RouterResult `json:"routers"`
	Nodes     []NodeResult   `json:"nodes"`
	Conflicts []Issue        `json:"conflicts"`
	Warnings  []Issue        `json:"warnings"`
}

type RouterResult struct {
	ID        string `json:"id"`
	GatewayIP string `json:"gateway_ip"`
	Subnet    string `json:"subnet"`
	// The DHCP pool carved out of the subnet; empty when DHCP is off.
	DHCPStart string `json:"dhcp_start,omitempty"`
	DHCPEnd   string `json:"dhcp_end,omitempty"`
	DHCPSize  int    `json:"dhcp_size,omitempty"`
	// DHCPClients is the lease demand announced by the nodes of this subnet.
	DHCPClients int `json:"dhcp_clients,omitempty"`
	// Capacity is the number of usable host addresses of the subnet.
	Capacity int `json:"capacity"`
	// Assigned counts the fixed addresses taken: gateways, devices, guests
	// and reservations.
	Assigned int `json:"assigned"`
	// HostStart and HostBlock are the effective offset of the first
	// compute-host block and the addresses per block.
	HostStart int `json:"host_start"`
	HostBlock int `json:"host_block"`
}

type NodeResult struct {
	ID         string `json:"id"`
	Type       string `json:"type"`
	AssignedIP string `json:"assigned_ip"`
	// RouterID is the network the node belongs to; a gateway node names its
	// own network. Empty when the node is not reachable from a gateway.
	RouterID string     `json:"router_id,omitempty"`
	VMs      []VMResult `json:"vms,omitempty"`
}

type VMResult struct {
	ID         string `json:"id"`
	AssignedIP string `json:"assigned_ip"`
}

type ValidateResponse struct {
	Valid    bool    `json:"valid"`
	Errors   []Issue `json:"errors"`
	Warnings []Issue `json:"warnings"`
}

type Issue struct {
	NodeID  string `json:"node_id"`
	Message string `json:"message"`
}

// ZonesResponse is the answer of GET /api/v1/zones: the default allocation
// zones per device type and the default offset of the compute-host blocks.
type ZonesResponse struct {
	Zones     map[string]ZoneOverride `json:"zones"`
	HostStart int                     `json:"host_start"`
}
