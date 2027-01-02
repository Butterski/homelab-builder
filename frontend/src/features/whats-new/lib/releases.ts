import type { HardwareType } from '@/types';

/** Where "Show me" takes the user: a page, or the open project's canvas on devices of some types. */
export type ShowTarget = { kind: 'route'; to: string } | { kind: 'canvas'; types: HardwareType[] };

export type ReleaseEntry = {
  id: string;
  title: string;
  /** One paragraph. A command between backticks is set in the monospace face. */
  body: string;
  show?: ShowTarget;
};

export type Release = {
  /** MAJOR.MINOR.PATCH */
  version: string;
  title: string;
  /** One sentence under the title. */
  lead: string;
  entries: ReleaseEntry[];
};

/** The release notes, newest first. */
export const RELEASES: Release[] = [
  {
    version: '1.7.2',
    title: "What's new in 1.7.2",
    lead: 'Many cables, one thick one.',
    entries: [
      {
        id: 'cable-bundles',
        title: 'Cables tied together',
        body: 'Choose Tied together in bundles under View, and the cables of a device run as one thick cable and come out of it one by one. The more cables, the thicker it is; power stays apart from data. Point at a bundle to see where its cables lead, click it to select them all, or pull one cable out by hand.',
        show: { kind: 'canvas', types: ['switch'] },
      },
    ],
  },
  {
    version: '1.7.1',
    title: "What's new in 1.7.1",
    lead: 'Cables you can follow from end to end, and devices drawn as their front panels.',
    entries: [
      {
        id: 'cable-lanes',
        title: 'Every cable has a lane',
        body: 'Cables run side by side and go around the cards instead of under them. The width of a cable is its speed and its colour is its VLAN, and where two cross, one has a gap. A project you arranged earlier keeps its layout; run Polish once to make room for the lanes.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'cable-tracing',
        title: 'See where a cable leads',
        body: 'Point at a port, a cable or a device: its cables stay lit, the others step back, and a tag at each end names what is plugged in.',
        show: { kind: 'canvas', types: ['switch'] },
      },
      {
        id: 'cable-bends',
        title: 'Put a cable where you want it',
        body: 'Select a cable and pull it aside. It stays there, is saved with the project and moves along with its device. Polish gives every cable its own way again, and Ctrl+Z takes that back.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'cable-views',
        title: 'Lanes, direct or tags',
        body: 'View on the canvas chooses how cables are drawn: side by side in lanes, direct from port to port (curved, in right angles or straight), or as tags on the ports with no cables in the way.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'front-panels',
        title: 'Devices as front panels',
        body: 'A device shows its name, address, load and guests in a smaller card, with its ports along the edges. View chooses what the cards show. If you prefer the larger cards, choose Classic under Interface in Settings.',
        show: { kind: 'route', to: '/settings' },
      },
      {
        id: 'canvas-speed',
        title: 'Quicker with large projects',
        body: 'In our test with a thousand devices, a project opens in less than half the time it took in 1.7.0, and so does dragging a card. Moving the view takes about a sixth.',
        show: { kind: 'canvas', types: [] },
      },
    ],
  },
  {
    version: '1.7.0',
    title: "What's new in 1.7",
    lead: 'Racks drawn the way they are built, and a rack view to work on one up close.',
    entries: [
      {
        id: 'racks-to-scale',
        title: 'Racks drawn to scale',
        body: 'A rack is drawn unit by unit, 19-inch or 10-inch, with its rear beside the front when something is mounted at the back. Every device is a panel of its height with its ports; patch panels, shelves, blanking panels and cable managers take their units, two half-width devices share one, and a vertical PDU sits in a side channel. A 19-inch device does not go into a 10-inch rack, and a rack that grows moves the cards it would cover.',
        show: { kind: 'canvas', types: ['rack'] },
      },
      {
        id: 'rack-view',
        title: 'The rack view',
        body: 'Rack view, above a rack or with `R`, opens it beside the canvas, zoomed in: the front, the rear or both. Drag devices in from the tray, or on a phone tap a device and then a free unit; the arrow keys and Enter work too. The Cables tab lists where every port of the selected device goes.',
        show: { kind: 'canvas', types: ['rack'] },
      },
      {
        id: 'classic-racks',
        title: 'Your racks stay as you left them',
        body: 'Racks drawn before 1.7 keep their old look and are marked Classic rack. Redraw to scale, above the rack or in its panel, redraws one with every device on the unit it had; Redraw every rack to scale in the command menu does them all, and Ctrl+Z takes it back.',
        show: { kind: 'canvas', types: ['rack'] },
      },
      {
        id: 'rack-cables',
        title: 'Cables you can follow in a rack',
        body: 'Cables inside a rack run down its side channels, and their labels wait until you point at a device: then each names its speed, its VLAN and where it goes. Power cables stay faint until you select a device, and the cable of a second power supply is dashed.',
        show: { kind: 'canvas', types: ['switch'] },
      },
      {
        id: 'rack-site',
        title: 'A rack is one place',
        body: 'Devices in one rack count as one site, so a backup to another machine in the same rack is no longer called off site.',
        show: { kind: 'canvas', types: [] },
      },
    ],
  },
  {
    version: '1.6.1',
    title: "What's new in 1.6.1",
    lead: 'A quicker canvas, and screens that read like the plan they belong to.',
    entries: [
      {
        id: 'speed',
        title: 'Quicker with large projects',
        body: 'A project of a thousand devices opens about a fifth faster than in 1.5, a dragged card costs about half the work, and dialogs open without stalling the canvas. Saving and checking a project reads it from the database once.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'readiness-document',
        title: 'A readiness report you can work through',
        body: 'The readiness report starts with what to do next, in order, then gives the scores and the single points of failure as tables. It fits on a phone.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'config-files',
        title: 'Every file in one list',
        body: 'The Config Generator lists the files of the export at the left, grouped by what they are for, and shows the one you choose with its path.',
        show: { kind: 'route', to: '/generate' },
      },
      {
        id: 'tables',
        title: 'Tables you edit in place',
        body: 'The table view and the address plan read like a spreadsheet: a cell becomes editable when you point at it, addresses show in full, and long lists stay quick.',
        show: { kind: 'canvas', types: [] },
      },
    ],
  },
  {
    version: '1.6.0',
    title: "What's new in 1.6",
    lead: 'Files that deploy as they are, a plan that knows what breaks, and hardware as it really is.',
    entries: [
      {
        id: 'deployment',
        title: 'Deployment files that run',
        body: "The Config Generator writes one Compose file per host with pinned image versions, the databases each app needs, free ports and an `.env` file that lists the secrets to fill in, and an Ansible playbook that copies and starts them. A container answers on its host's address unless you give it its own on the LAN (macvlan).",
        show: { kind: 'route', to: '/generate' },
      },
      {
        id: 'internet-sites',
        title: 'The Internet, lines and sites',
        body: "Draw the Internet as a device and give the modem or router cabled to it the speed of its line. Each network behind a line of its own is a site, outlined on the canvas. Path to another device, in a device's panel, shows every hop and the slowest link.",
        show: { kind: 'canvas', types: ['internet'] },
      },
      {
        id: 'interfaces',
        title: 'More network ports, BMC and bonds',
        body: 'A server, NAS or PC can have more network ports and a management port such as iDRAC, iLO or IPMI, each with its own cable and address. Ports can be bonded; a bond split over two switches is a warning.',
        show: { kind: 'canvas', types: ['server', 'nas'] },
      },
      {
        id: 'power',
        title: 'PoE, UPS runtime and heat',
        body: 'A switch has a PoE budget and each port may power the device on it. A UPS with its battery size says how long it lasts at the load it carries, and the power panel gives the heat in BTU/h.',
        show: { kind: 'canvas', types: ['switch', 'ups'] },
      },
      {
        id: 'storage',
        title: 'Storage pools',
        body: "Group a host's disks into pools, from a single disk to RAID-Z3, see the usable space, and put each guest on a pool. A full pool or one without redundancy is a warning.",
        show: { kind: 'canvas', types: ['nas', 'server'] },
      },
      {
        id: 'backups',
        title: 'Backup plan',
        body: 'Backups in the project menu says what is copied where and how often, checks three copies on two machines with one off site, and writes the restic and Proxmox Backup Server jobs.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'monitoring',
        title: 'Monitoring and a dashboard',
        body: 'The export carries a Gatus status page, a Prometheus configuration and a Homepage dashboard for everything in the plan.',
        show: { kind: 'route', to: '/generate' },
      },
      {
        id: 'blast-radius',
        title: 'What if this fails?',
        body: 'Ask what goes down with a device: the canvas marks what is cut off and what loses power. The readiness report lists every single point of failure.',
        show: { kind: 'canvas', types: ['switch'] },
      },
      {
        id: 'readiness',
        title: 'A readiness report that checks',
        body: 'The readiness report is scored on the real checks: addresses, power, ports, traffic, backups and single points of failure. Each finding takes you to the device it is about.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'imports',
        title: 'Import from a scan or a config file',
        body: 'Paste the output of nmap, a Compose file, or an OPNsense or pfSense configuration. What is not on the canvas yet becomes a proposal you review.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'opentofu',
        title: 'OpenTofu for Proxmox',
        body: 'The export writes OpenTofu files that create the planned virtual machines and containers on Proxmox and adopt the ones that already exist. A Proxmox connection can check every six hours whether the cluster still matches the plan.',
        show: { kind: 'route', to: '/inventory' },
      },
      {
        id: 'ipv6',
        title: 'IPv6',
        body: 'Turn IPv6 on in the address plan: each network gets a /64 and each device an address that mirrors its IPv4 one, by SLAAC, DHCPv6 or a static address. The network files carry the AAAA records and IPv6 firewall lines.',
        show: { kind: 'canvas', types: ['router'] },
      },
      {
        id: 'table',
        title: 'Table view',
        body: 'Table in the canvas header lists devices, interfaces, cables and guests in rows to sort, edit and export as CSV, and adds devices from a CSV file.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'device',
        title: 'Any device',
        body: 'A generic device with an icon of its choosing stands for whatever has no type of its own, such as a printer, a camera or a TV.',
        show: { kind: 'canvas', types: ['device'] },
      },
      {
        id: 'simple-mode',
        title: 'Simple mode',
        body: 'New accounts start with a simpler interface. Settings switches between Simple and Full, and the canvas says when a project uses something Simple hides.',
        show: { kind: 'route', to: '/settings' },
      },
      {
        id: 'gallery',
        title: 'Gallery and link previews',
        body: 'Publish a build to the gallery, where it appears once it is reviewed, and copy any published build into your projects. A shared link shows a picture of the build where it is posted.',
        show: { kind: 'route', to: '/gallery' },
      },
      {
        id: 'shopping-energy',
        title: 'Shopping list and electricity rate',
        body: 'The shopping list leaves out what you already own, which gets a file of its own, and the electricity rate you set is kept with your account.',
      },
    ],
  },
  {
    version: '1.5.0',
    title: "What's new in 1.5",
    lead: 'Addresses you decide, versions you can go back to, and configs for the router you have.',
    entries: [
      {
        id: 'address-plan',
        title: 'Address plan',
        body: 'Every device and guest gets its address the way you choose: automatic, static, by DHCP, or none, for an unmanaged switch or a bridged modem. Each network takes ranges per device type, a DHCP range of your own and reservations. A project you leave alone keeps the addresses it had. Open it with Addresses in the canvas header.',
        show: { kind: 'canvas', types: ['router'] },
      },
      {
        id: 'router-services',
        title: 'Services on the router',
        body: 'A router can carry services such as WireGuard or an ad blocker on OpenWrt. They answer on the router\'s own address and are set up as steps of the network in the Setup Guide.',
        show: { kind: 'canvas', types: ['router'] },
      },
      {
        id: 'versions',
        title: 'Version history',
        body: 'A version of the project is kept every 15 minutes while you work, before a proposal is applied and before a restore, and you can save named versions of your own. Compare any two on the canvas, and restore one with History in the project menu (click the project\'s name above the canvas); Ctrl+Z takes a restore back.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'network-configs',
        title: 'Configs for your router and DNS',
        body: 'The Config Generator writes the address plan as files for OpenWrt, MikroTik, Pi-hole, AdGuard Home, OPNsense and pfSense, and as a hosts file, with the local domain of the project. The export bundle carries them under `network/`.',
        show: { kind: 'route', to: '/generate' },
      },
      {
        id: 'traffic',
        title: 'Traffic between networks',
        body: 'Traffic in the canvas header sets which network may reach which, and on what ports. The checks warn about a game server whose ports are closed, a network that cannot reach its DNS server, and a DMZ open to the whole LAN.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'assistant',
        title: 'An assistant that asks',
        body: 'The assistant asks you a question when it should not guess, reads a message you send while it works, and draws its proposal on the canvas while it writes it. Apply only the changes you want, or let small, safe proposals apply by themselves.',
      },
      {
        id: 'icons',
        title: 'Icons for your services',
        body: 'Pick the icon of a guest from a searchable set of brand icons, from Jellyfin to Home Assistant.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'large-builds',
        title: 'Large builds',
        body: 'A project of a thousand devices opens and saves in a few seconds. Zoomed out, devices are drawn as plain cards with their names, and every page loads a quarter of the code it used to.',
      },
    ],
  },
  {
    version: '1.4.0',
    title: "What's new in 1.4",
    lead: 'Power, ports and the hardware you own are now part of a plan.',
    entries: [
      {
        id: 'power',
        title: 'Power cables',
        body: 'A UPS, a PDU and a wall outlet have sockets, and every device has a power input for each power supply. A power cable runs from a socket to an input, takes no network port, and each source shows its load against what it can deliver. The checks warn about an overloaded source, a source with every socket used, a power supply left unplugged, and two power supplies that hang off the same source.',
        show: { kind: 'canvas', types: ['ups', 'pdu', 'power_outlet'] },
      },
      {
        id: 'ports',
        title: 'Port settings and VLANs',
        body: 'A port of a router or firewall takes a role (WAN, LAN, DMZ, VPN or unused), an address, and DHCP. A LAN port with an address becomes a gateway of its own, and the devices behind it get addresses from its subnet. A switch defines VLANs and each port carries some of them; a cable takes the colour of the VLAN it carries and turns amber when its two ends share none.',
        show: { kind: 'canvas', types: ['router', 'firewall', 'switch'] },
      },
      {
        id: 'inventory',
        title: 'Inventory',
        body: 'Write down the hardware you own, once, for all your projects. An owned device dragged onto the canvas is that machine: it keeps its link to the item, and the inventory shows where each one is planned and what is spare. A host that is short of memory is offered the spare memory you have.',
        show: { kind: 'route', to: '/inventory' },
      },
      {
        id: 'proxmox',
        title: 'Proxmox import',
        body: 'Connect to Proxmox VE with a read-only token, or paste the output of `pvesh get /cluster/resources`. Hosts are matched to your inventory, a project is compared with what really runs, and the differences come in as a proposal you review on the canvas. Nothing is written to the cluster, and nothing is imported until you apply it.',
        // The Integrations section is on the inventory page.
        show: { kind: 'route', to: '/inventory' },
      },
      {
        id: 'devices',
        title: 'Notes, tags and smaller cards',
        body: 'A device takes notes, shown on its card, and tags you define per project, each with a colour. A card can be collapsed to its header. CPUs and PCIe cards are components of their own, and a guest has a disk size that is checked against its host.',
        show: { kind: 'canvas', types: [] },
      },
      {
        id: 'setup-guide',
        title: 'Setup Guide',
        body: 'The Setup Guide is written from the open project: the cable schedule, the address plan, and the steps for each host in the order the work is done. What you tick off is saved with the project, and the guide prints as a runbook to take to the rack.',
        show: { kind: 'route', to: '/checklist' },
      },
      {
        id: 'service-library',
        title: 'Service Library',
        body: 'The Service Library is a table: one line per service with what it needs at least, sortable by column, with the categories as filters. A row opens to the rest: recommended figures, ports, players of a game server, links.',
        show: { kind: 'route', to: '/services' },
      },
      {
        id: 'canvas',
        title: 'A quieter canvas',
        body: 'An open canvas no longer keeps the processor busy while nobody touches it, and dragging, panning and zooming a large build keep up with the pointer.',
      },
    ],
  },
];

/** Orders two MAJOR.MINOR.PATCH versions by their numbers; a missing or unreadable part counts as 0. */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) => version.split('.').map(part => Number.parseInt(part, 10) || 0);
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The releases whose notes are new to an account that last saw `seen`, newest
 * first: those after it, up to the running version. An account that never saw
 * any gets the notes of the running version only, not the whole history.
 */
export function releasesToShow(seen: string, appVersion: string, releases = RELEASES): Release[] {
  if (!seen) return releases.filter(release => compareVersions(release.version, appVersion) === 0);
  return releases.filter(
    release =>
      compareVersions(release.version, seen) > 0 &&
      compareVersions(release.version, appVersion) <= 0,
  );
}

/**
 * The notes opened by hand: those of the running version, or of the newest
 * release before it when a patch release brought no notes of its own.
 */
export function currentRelease(appVersion: string, releases = RELEASES): Release[] {
  const release = releases.find(entry => compareVersions(entry.version, appVersion) <= 0);
  return release ? [release] : [];
}
