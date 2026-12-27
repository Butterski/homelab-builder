import type { HardwareType, VirtualMachine } from '@/types';

// Mirrors the holds-data rule of services/backups.go. The service list is the
// registry's Stateful services and their aliases (internal/stacks/data.go);
// holds-data.test.ts fails when the two differ.
export const STATEFUL_SERVICE_NAMES: readonly string[] = [
  'Plex', 'Jellyfin', 'Sonarr', 'Radarr', 'Prowlarr', 'qBittorrent', 'Portainer',
  'Nginx Proxy Manager', 'Traefik', 'Grafana', 'Prometheus', 'Home Assistant', 'Nextcloud',
  'Vaultwarden', 'Gitea', 'Pi-hole', 'AdGuard Home', 'Uptime Kuma', 'Immich', 'Paperless-ngx',
  'Authentik', 'BookStack', 'Frigate', 'Mealie', 'MinIO', 'Mosquitto', 'Node-RED',
  'Open WebUI', 'Syncthing', 'WireGuard Easy',
  // aliases
  'NPM', 'HomeAssistant', 'Pihole', 'AdGuard', 'Paperless', 'wg-easy',
];
const STATEFUL_SERVICES = new Set(STATEFUL_SERVICE_NAMES.map(name => name.toLowerCase()));

function explicit(details: unknown): boolean | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const value = (details as Record<string, unknown>).holds_data;
  return typeof value === 'boolean' ? value : undefined;
}

/** Whether a node holds data: details.holds_data, else true for a NAS. */
export function nodeHoldsData(type: HardwareType, details: unknown): boolean {
  return explicit(details) ?? type === 'nas';
}

/** Whether a guest holds data: details.holds_data, else a stateful service, else a vm or lxc. */
export function guestHoldsData(vm: Pick<VirtualMachine, 'name' | 'type' | 'details'>): boolean {
  const set = explicit(vm.details);
  if (set !== undefined) return set;
  const catalog = vm.details?.catalog_service_name;
  const names = [vm.name, typeof catalog === 'string' ? catalog : ''];
  if (names.some(name => STATEFUL_SERVICES.has(name.trim().toLowerCase()))) return true;
  return vm.type === 'vm' || vm.type === 'lxc';
}
