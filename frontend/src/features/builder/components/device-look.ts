import type { ElementType } from 'react';
import {
  Armchair,
  Battery,
  CircleDot,
  CircuitBoard,
  Cloud,
  Cpu,
  Earth,
  Gamepad2,
  Globe,
  HardDrive,
  Layers,
  Monitor,
  Plug,
  PlugZap,
  Printer,
  Router,
  Server,
  Shield,
  Wifi,
} from 'lucide-react';
import type { HardwareType } from '../../../types';
import type { PortRole } from '../lib/port-config';

// How a device looks on the canvas, on its card and on its panel in a rack:
// the icon and colour of its type, the colour of a power cable, and the
// colours of router and firewall ports by role.

// ─── Per-type icon + color ─────────────────────────────────────────────────────
export const TYPE_CONFIG: Partial<
  Record<HardwareType, { icon: ElementType; iconColor: string; color: string }>
> = {
  router: {
    icon: Router,
    iconColor: 'text-purple-400',
    color: '#a855f7',
  },
  switch: {
    icon: CircuitBoard,
    iconColor: 'text-blue-400',
    color: '#3b82f6',
  },
  server: {
    icon: Server,
    iconColor: 'text-orange-400',
    color: '#f97316',
  },
  server_v2: {
    icon: Server,
    iconColor: 'text-orange-400',
    color: '#f97316',
  },
  firewall: {
    icon: Shield,
    iconColor: 'text-red-400',
    color: '#ef4444',
  },
  vps: {
    icon: Cloud,
    iconColor: 'text-sky-400',
    color: '#38bdf8',
  },
  nas: {
    icon: HardDrive,
    iconColor: 'text-green-400',
    color: '#22c55e',
  },
  pc: {
    icon: Monitor,
    iconColor: 'text-cyan-400',
    color: '#06b6d4',
  },
  minipc: {
    icon: Monitor,
    iconColor: 'text-sky-400',
    color: '#0ea5e9',
  },
  sbc: {
    icon: Cpu,
    iconColor: 'text-lime-400',
    color: '#84cc16',
  },
  access_point: {
    icon: Wifi,
    iconColor: 'text-yellow-400',
    color: '#eab308',
  },
  gpu: {
    icon: Layers,
    iconColor: 'text-pink-400',
    color: '#ec4899',
  },
  cpu: {
    icon: Cpu,
    iconColor: 'text-amber-400',
    color: '#f59e0b',
  },
  hba: {
    icon: Plug,
    iconColor: 'text-indigo-400',
    color: '#6366f1',
  },
  disk: {
    icon: HardDrive,
    iconColor: 'text-gray-400',
    color: '#6b7280',
  },
  ups: {
    icon: Battery,
    iconColor: 'text-emerald-400',
    color: '#10b981',
  },
  pcie: {
    icon: Plug,
    iconColor: 'text-violet-400',
    color: '#8b5cf6',
  },
  pdu: {
    icon: Plug,
    iconColor: 'text-rose-400',
    color: '#f43f5e',
  },
  power_outlet: {
    icon: PlugZap,
    iconColor: 'text-red-400',
    color: '#ef4444',
  },
  iot: {
    icon: Printer,
    iconColor: 'text-yellow-600',
    color: '#ca8a04',
  },
  modem: {
    icon: Globe,
    iconColor: 'text-blue-600',
    color: '#2563eb',
  },
  rack: {
    icon: Server,
    iconColor: 'text-violet-400',
    color: '#7c3aed',
  },
  console: {
    icon: Gamepad2,
    iconColor: 'text-fuchsia-400',
    color: '#d946ef',
  },
  lan_table: {
    icon: Armchair,
    iconColor: 'text-amber-400',
    color: '#f59e0b',
  },
  device: {
    icon: CircleDot,
    iconColor: 'text-teal-400',
    color: '#14b8a6',
  },
  internet: {
    icon: Earth,
    iconColor: 'text-sky-300',
    color: '#0ea5e9',
  },
};
export const FALLBACK_CONFIG = {
  icon: Server,
  iconColor: 'text-gray-400',
  color: '#6b7280',
};

export const POWER_COLOR = '#ef4444';

export const ROLE_COLORS: Record<PortRole, string> = {
  wan: '#f59e0b',
  lan: '#10b981',
  dmz: '#f97316',
  vpn: '#14b8a6',
  unused: '#52525b',
};

