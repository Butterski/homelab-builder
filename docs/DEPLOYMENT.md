# Deploying a plan

HLBuilder turns a project into files you can run: one Docker Compose stack per host, an Ansible
playbook that installs them, a reverse proxy, OpenTofu for the virtual machines and containers on
Proxmox, monitoring, a dashboard and backup jobs. This guide says what each file is and how to use
it.

- [What the export holds](#what-the-export-holds)
- [One host's stack](#one-hosts-stack)
- [The Ansible playbook](#the-ansible-playbook)
- [The reverse proxy](#the-reverse-proxy)
- [OpenTofu for Proxmox](#opentofu-for-proxmox)
- [Monitoring and the dashboard](#monitoring-and-the-dashboard)
- [Backups](#backups)
- [macvlan and its limits](#macvlan-and-its-limits)

Open the project, then *Config Generator* in the sidebar. The files are listed at the left, grouped
by what they are for (on a phone, in the *File* menu); open one to read, copy or download it.
*Download the complete bundle* gives all of them as one ZIP file. The files follow the saved
project: save first, and download again after a change.

## What the export holds

```
<project>-export.zip
├── README.md                       what is in the bundle, and the warnings to resolve
├── manifest.json                   project, revision, counts, the same warnings
├── topology.json                   the project as data
├── implementation-checklist.md
├── deployment/<host>/              one folder per host that runs containers
│   ├── docker-compose.yml
│   ├── .env.example
│   ├── prometheus.yml              only on the host that runs Prometheus
│   ├── gatus/config.yaml           only on the host that runs Gatus
│   └── homepage/services.yaml      only on the host that runs Homepage
├── automation/
│   ├── ansible-inventory.ini
│   └── playbook.yml
├── proxy/
│   ├── nginx.conf
│   └── traefik-labels.yml
├── monitoring/
│   ├── prometheus.yml
│   └── gatus.yaml
├── dashboard/services.yaml         for Homepage
├── backup/<job>/                   one folder per backup job, when the project has backup jobs
├── provisioning/proxmox/           when a Proxmox host has virtual machines or LXC containers
│   ├── main.tf
│   ├── terraform.tfvars.example
│   └── README.md
├── network/                        hosts file, OpenWrt, MikroTik, Pi-hole, AdGuard Home, OPNsense,
│                                   pfSense; ip-plan.csv, port-map.csv, traffic-matrix.csv
├── hardware/                       rack-plan.csv, power-budget.csv, shopping-list.csv
│                                   (what is still to buy), owned-hardware.csv (what you own)
└── gaming/                         game servers and party files (see GAMING.md)
```

`<host>` is the host's name as a folder name (`NAS` becomes `nas`); two hosts of the same name get
`nas-2`. The network files need the address plan: when it cannot be calculated they are left out
and the README says so. `traffic-matrix.csv` is there once the project has traffic rules (Traffic
in the canvas header). Game servers have their own compose files under `gaming/`, described in
[GAMING.md](./GAMING.md#files-you-get).

## One host's stack

A host gets a folder under `deployment/` when it runs at least one Docker container (a guest of
type *container*) that HLBuilder knows: one of the services of the service library. A container
whose service is not in the library is left out and named in the README's warnings. Virtual
machines and LXC containers are machines, not containers: they get no compose file (see
[OpenTofu](#opentofu-for-proxmox)). A service on a router is a package of the router and is not
in a compose file either.

`docker-compose.yml` holds, for each container:

- the image at an exact version (`jellyfin/jellyfin:12.4`, never `latest`);
- the companions the app needs, such as Nextcloud's MariaDB, Redis and cron, as services named
  `<container>-db`, `<container>-redis`; the app waits for the ones it needs first;
- its ports published on the host. A port another container of the same host already publishes
  moves to the first free port above it (Nextcloud's `8080` becomes `8081` next to qBittorrent).
  A port clients expect to find exactly where it is (DNS on 53, a torrent port) is never moved:
  the second container that wants it gets it as a comment, `left out: <other> already publishes it
  on this host`, and the README lists a warning. The ports of game servers on the same host are
  kept free;
- named volumes for its data, and folders beside the compose file (`./media`) for what you put
  there yourself;
- its environment: the time zone, user ids, the addresses it is reached at (`<name>.<local
  domain>`, from the project's *Local domain*) and the secrets it needs, as variables.

`.env.example` lists those variables:

```
TZ=Europe/Berlin
PUID=1000
PGID=1000
NEXTCLOUD_DB_PASSWORD=
NEXTCLOUD_DB_ROOT_PASSWORD=
```

`TZ` is the *Time zone* of the Config Generator (beside *Local domain*; `Etc/UTC` until you set
one). HLBuilder does not make up passwords: give every empty value a long random string, for
example the output of `openssl rand -hex 24`.

To run one host's stack by hand:

```bash
# on the host, from the unpacked bundle
sudo mkdir -p /opt/hlbuilder
sudo cp -r deployment/nas /opt/hlbuilder/
cd /opt/hlbuilder/nas
sudo cp .env.example .env
sudo nano .env            # fill in every empty value
sudo docker compose up -d
sudo docker compose ps    # every container should stay up
```

The top of each compose file and the notes above a service say what to do on the first start
(where Plex's claim token comes from, where a first admin password is printed). Each container
answers on the host's address at the port the file publishes; the network files give it the name
`<container>.<local domain>` on that address.

## The Ansible playbook

`automation/ansible-inventory.ini` lists the machines of the project that have an IPv4 address, in
these groups (a group with no member is left out):

| Group | Members |
|---|---|
| `proxmox_hosts` | Hosts marked as Proxmox: an imported host, a hypervisor server profile or hypervisor turned on. Ansible logs in as `root` there. |
| `docker_hosts` | The hosts that have a folder under `deployment/`. |
| `servers` | Other servers, NAS, PCs, mini PCs, single-board computers and VPS. |
| `vms` | Guests of type *vm*. |
| `lxc` | Guests of type *lxc*. |

Each line is `<name> ansible_host=<address>`, with the name as the DNS label of the device.

`automation/playbook.yml` installs Docker from Docker's own apt repository on `docker_hosts`
(Debian or Ubuntu), then, for each host, copies its folder from `deployment/` to
`/opt/hlbuilder/<host>/` and starts it with `docker compose`. Fill in every `.env` first: copy
each `deployment/<host>/.env.example` to `.env` in the same folder, so the playbook copies it
along. Then, from the `automation/` folder:

```bash
ansible-galaxy collection install community.docker
ansible-playbook -i ansible-inventory.ini playbook.yml
```

The playbook uses `become`, so the user Ansible logs in as needs `sudo` on the hosts (add `-K` to
be asked for its password).

## The reverse proxy

Every service with a web page is reachable at `<name>.<local domain>`, for example
`jellyfin.home.arpa`. Two files put a reverse proxy in front of them.

- **`proxy/nginx.conf`** has one `server` block per web service: it listens on port 80 for that
  name and passes requests on to the address and port the service answers on (for a container,
  its host and the published port). Put it on the machine that runs nginx, and point the names at
  that machine: the network files point each name at the machine that runs the service, so change
  those records to the proxy's address. Add certificates with certbot, or use Nginx Proxy Manager
  instead.
- **`proxy/traefik-labels.yml`** has, per host, the Docker labels that make Traefik route a name
  to a container: `traefik.enable`, a router with `Host(\`<name>\`)` on the `web` entrypoint, and
  the container's web port. Traefik only sees containers on its own Docker host, so these labels
  help on the host that runs Traefik: copy the `labels:` of each container into its service in
  that host's `docker-compose.yml`. The Traefik of the service library is started with the Docker
  provider on and nothing exposed unless labelled. Containers with an address of their own
  (macvlan) are left out.

## OpenTofu for Proxmox

`provisioning/proxmox/` creates the virtual machines and LXC containers planned on your Proxmox
hosts, with the [bpg/proxmox](https://registry.terraform.io/providers/bpg/proxmox/latest)
provider (`~> 0.127.0`). A Proxmox host is one imported from Proxmox, or a server with the
hypervisor profile or hypervisor turned on. Docker containers are not created here: they are
deployed with the compose files.

Each guest gets a resource with its node (the Proxmox node name of an imported host, else the
host's name), its Proxmox id, cores, memory and address: a static address with the prefix and
gateway of its network, DHCP, or none, from its address mode. A guest imported from Proxmox keeps
its id; every other guest takes the next free id from 200. A virtual machine is a clone of a
cloud-init template (`vm_template_id`); its cloud-init disk goes to `datastore_id`. An LXC
container is made from a template file (`lxc_template_file_id`) with its disk on `datastore_id`.
The planned disk size of a virtual machine is a comment: resize the clone's disk after the first
apply.

**Guests that already exist** (imported from Proxmox, so they carry their Proxmox id) get an
`import` block and `lifecycle { prevent_destroy = true, ignore_changes = all }`. OpenTofu adopts
them into its state and never replaces or changes them; only the guests that are new are created.

```bash
cd provisioning/proxmox
cp terraform.tfvars.example terraform.tfvars
nano terraform.tfvars     # endpoint, API token, templates, SSH keys
tofu init
tofu plan                 # read what it will create and import
tofu apply
```

This needs OpenTofu or Terraform 1.6 or later. `terraform.tfvars` takes:

| Variable | Meaning |
|---|---|
| `proxmox_endpoint` | `https://<host>:8006/` of a node of the cluster |
| `proxmox_api_token` | `user@realm!tokenid=secret` |
| `proxmox_insecure` | `true` while the node has a self-signed certificate |
| `vm_template_id` | Proxmox id of the cloud-init template to clone |
| `lxc_template_file_id` | the container template, e.g. `local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst` |
| `ssh_public_keys` | keys put into every guest |
| `datastore_id`, `bridge`, `vm_username` | default `local-lvm`, `vmbr0`, `admin` |

**The token** is not the read-only token of HLBuilder's Proxmox connection: this one creates
guests. Make a separate API token whose role may allocate, clone and configure guests and use the
datastores and the bridge, for example `PVEVMAdmin` on `/` and `PVEDatastoreUser` on the
datastores (on Proxmox VE 8 also `PVESDNUser` for the bridge). A token with privilege separation
has only the permissions granted to the token itself.

## Monitoring and the dashboard

| File | For | What it holds |
|---|---|---|
| `monitoring/prometheus.yml` | Prometheus | A `node` job with port 9100 of every server, NAS, PC, mini PC, SBC, VPS, VM and LXC container that has an address (install `node_exporter` on each), and one job per service that publishes Prometheus metrics (Grafana, Traefik, Loki, Netdata, Ollama, Prometheus itself) |
| `monitoring/gatus.yaml` | Gatus | Every device with an address pinged, every service checked on its health page or port, and every DNS server asked for a name of the project, once a minute |
| `dashboard/services.yaml` | Homepage | Every service with a web page under its category (Media, Network, Monitoring, ...), with its icon, its address and a status light; routers and firewalls under Network |

The checks reach a container on its host's address and published port, so the files match the
compose files. A host that runs Prometheus, Gatus or Homepage from the service library has its
copy of the matching file in its stack folder already (`prometheus.yml`, `gatus/config.yaml`,
`homepage/services.yaml`), where its compose file mounts it.

## Backups

Backup jobs are planned under *Backups* in the project menu (the project's name above the
canvas): what is copied, where to, with which tool, how often and how many copies are kept. The
plan checks every device and guest that holds data against three copies on two machines with one
off site. The Config Generator's *Backup jobs* file and the `backup/<job>/` folders of the bundle hold
the jobs:

- **restic.** One folder per machine the job runs on: the device itself, the host of a Docker
  container, or the virtual machine or LXC container itself. Each has `restic-<job>.service`,
  `restic-<job>.timer` and `restic-<job>.env.example`. A device is backed up at `/etc /home /srv`,
  a virtual machine or LXC container also at `/var/lib`, a Docker container at its stack folder
  and its named volumes. A target in the plan is reached over SFTP as
  `sftp:backup@<address>:/srv/restic/<job>`; for a target elsewhere you fill in the repository
  (S3, B2, a REST server). The timer runs hourly, daily at 03:00, on Sundays at 03:00 or on the
  first of the month at 03:00, within 15 minutes. After each backup, `restic forget --prune` keeps
  the daily, weekly and monthly copies you asked for.

  ```bash
  # on each machine of the job, as root
  install -m 600 restic-nightly.env.example /etc/restic/nightly.env   # fill in RESTIC_REPOSITORY
  openssl rand -hex 24 > /etc/restic/nightly.password && chmod 600 /etc/restic/nightly.password
  set -a; . /etc/restic/nightly.env; restic init                      # once per repository
  cp restic-nightly.service restic-nightly.timer /etc/systemd/system/
  systemctl daemon-reload && systemctl enable --now restic-nightly.timer
  ```

  The SFTP target needs a `backup` user that the machine can log into with an SSH key. Keep the
  password file somewhere else too: without it the copies cannot be read.
- **Proxmox Backup Server.** One script, `pbs-<job>.sh`, to run once on a node of the cluster: it
  adds the Backup Server as storage (fill in its fingerprint) and creates the backup job with the
  Proxmox ids of the guests it covers. A Proxmox Backup Server job covers virtual machines and LXC
  containers only, those it names and those on a host it names; never Docker containers or the
  host itself.
- **Other tools.** A `README.md` with one sentence: what goes where, how often, and how many
  copies are kept.

## macvlan and its limits

A Docker container answers on its host's address by default. Set its *Network* to *Own address on
the LAN (macvlan)* in the guest's form and it takes its planned address on the LAN instead (see
[VIRTUAL-NETWORKS.md](./VIRTUAL-NETWORKS.md#containers-with-an-address-of-their-own)). Its
compose file then:

- publishes none of its ports on the host: it is reached on its own address at the container's
  ports;
- joins a network `lan` with the `macvlan` driver on the subnet and gateway of the host's network,
  with its planned address and its MAC address when you gave it one;
- names the host's LAN interface as `LAN_INTERFACE` in `.env` (`eth0` until you change it).

When the address plan cannot be calculated, the container is written without the `lan` network
and the file says why.

Limits, all of them Docker's:

- macvlan works on a Linux Docker host only. Docker Desktop and rootless Docker cannot run it.
- The host cannot reach its own macvlan containers over the LAN interface, and they cannot reach
  it. Other machines can.
- Most Wi-Fi interfaces refuse the extra MAC addresses: use a wired interface.
- In a virtual machine, the hypervisor's switch must let the extra MAC addresses through (on
  VMware, promiscuous mode and forged transmits).
