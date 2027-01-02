import type { Edge } from '@xyflow/react';
import { CABLE_BADGE_KEY, type CableBadge } from '../cable-badges';
import { cableVlan, readPortConfig, type PortNode } from '../port-config';
import { POWER_IN_PREFIX, powerHandleIndex } from '../power-ports';

// How a cable in a lane is drawn: its width says how fast it is, its colour
// which VLAN it carries, its dashes what it is. Everything else is neutral, so
// the one cable that needs attention stands out.

/** What a cable is, with the defaults of a cable nobody set anything on. */
export interface CableFacts {
  kind: 'ethernet' | 'wireless' | 'vpn' | 'power';
  speed: string;
  subnet: string;
  /** The Wi-Fi standard of a wireless link. */
  standard: string;
  direction: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function cableFacts(data: Edge['data']): CableFacts {
  const kind = text(data?.connection_type);
  return {
    kind: kind === 'wireless' || kind === 'vpn' || kind === 'power' ? kind : 'ethernet',
    speed: text(data?.speed) || '1 GbE',
    subnet: text(data?.subnet),
    standard: text(data?.wireless_standard) || 'Wi-Fi 6',
    direction: text(data?.direction) || 'auto',
  };
}

export interface CableLook {
  /** A theme token (cables.css), or the colour the owner gave a VLAN. */
  color: string;
  width: number;
  dash?: string;
  round?: boolean;
  power: boolean;
  /** Written beside the cable where it reaches its device; empty for a plain 1 GbE cable. */
  text: string;
  mismatch: boolean;
}

const WIDTHS: Record<string, number> = {
  '100 MbE': 1.25,
  '1 GbE': 1.75,
  '2.5 GbE': 2.25,
  '10 GbE': 3,
  '40 GbE': 3.5,
  '100 GbE': 4,
};

/** "2.5 GbE" as it is written beside a cable: "2.5G". */
const shortSpeed = (speed: string) => speed.replace(/ ?([MG])bE$/, '$1');

export function cableLook(
  edge: Pick<Edge, 'data' | 'sourceHandle' | 'targetHandle'>,
  source: PortNode | undefined,
  target: PortNode | undefined,
): CableLook {
  const { kind, speed, standard, subnet } = cableFacts(edge.data);
  const badge = edge.data?.[CABLE_BADGE_KEY] as CableBadge | undefined;
  const words = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' · ');
  if (kind === 'power') {
    // The second feed of a device is dashed, so feed A and feed B tell apart.
    const second = [edge.sourceHandle, edge.targetHandle].some(handle => powerHandleIndex(handle, POWER_IN_PREFIX) >= 1);
    return { color: 'var(--cable-power)', width: 1.5, dash: second ? '6 4' : undefined, power: true, text: '', mismatch: false };
  }
  const own = { power: false, mismatch: false };
  if (kind === 'vpn') return { ...own, color: 'var(--cable-vpn)', width: 2, dash: '12 5', text: words('VPN', subnet) };
  if (kind === 'wireless') {
    return { ...own, color: 'var(--cable-wireless)', width: 2.5, dash: '0.1 7', round: true, text: words(standard, subnet) };
  }
  const vlan = cableVlan(source, edge.sourceHandle, target, edge.targetHandle);
  return {
    power: false,
    mismatch: vlan.mismatch,
    color: vlan.mismatch ? 'var(--status-warn)' : (vlan.color ?? 'var(--cable)'),
    width: WIDTHS[speed] ?? WIDTHS['1 GbE'],
    text: words(
      vlan.mismatch ? 'VLAN mismatch' : '',
      badge?.line || (speed === '1 GbE' ? '' : shortSpeed(speed)),
      badge?.bondShown ? badge.bond : '',
      subnet,
    ),
  };
}

const ADDRESS_TYPES: Record<string, true> = { router: true, firewall: true };

/** The address set on a port of a router or firewall, or ''. */
export function portAddress(node: PortNode | undefined, handle: string): string {
  if (!node || typeof node.type !== 'string' || !ADDRESS_TYPES[node.type]) return '';
  return readPortConfig(node.details)[handle]?.address ?? '';
}
