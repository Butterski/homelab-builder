import type { AddressMode } from '@/lib/address-mode';
import type { IPv6Mode } from '@/types';

export const IPV6_MODES: ReadonlyArray<{ value: IPv6Mode; label: string }> = [
  { value: 'static', label: 'Static (mirrors IPv4)' },
  { value: 'slaac', label: 'SLAAC' },
  { value: 'dhcpv6', label: 'DHCPv6' },
  { value: 'none', label: 'None' },
];

/**
 * The IPv6 mode a device has when none is set, from its IPv4 mode; a container
 * that publishes its ports on its host has none, as on the server.
 */
export function defaultIPv6Mode(mode: AddressMode, onHostPorts = false): IPv6Mode {
  if (onHostPorts || mode === 'none') return 'none';
  return mode === 'dhcp' ? 'slaac' : 'static';
}

/** The eight 16-bit groups of an IPv6 address, or null when it does not parse. */
function groupsOf(text: string): number[] | null {
  const value = text.trim().toLowerCase();
  if (!/^[0-9a-f:]+$/.test(value)) return null;
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const part = (s: string) => (s === '' ? [] : s.split(':'));
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (all.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map(g => parseInt(g, 16));
}

/** A global or unique local IPv6 address (not link-local, loopback or unspecified). */
export function isIPv6Address(text: string): boolean {
  const groups = groupsOf(text);
  if (!groups) return false;
  if (groups.every(g => g === 0)) return false;
  if (groups.slice(0, 7).every(g => g === 0) && groups[7] === 1) return false;
  if ((groups[0] & 0xffc0) === 0xfe80) return false;
  return (groups[0] & 0xff00) !== 0xff00;
}

/** The /64 an IPv6 address lies in, written short ("fd12:3456:789a:1::/64"); "" when it does not parse. */
export function net64Of(address: string): string {
  const groups = groupsOf(address);
  if (!groups) return '';
  const head = groups.slice(0, 4);
  while (head.length > 0 && head[head.length - 1] === 0) head.pop();
  return `${head.map(g => g.toString(16)).join(':')}::/64`;
}

/**
 * Why `text` is not a prefix the plan takes (an IPv6 network of 1-64 bits,
 * written with its host bits zero), or null when it is.
 */
export function ipv6PrefixError(text: string): string | null {
  const match = /^([^/]+)\/(\d{1,3})$/.exec(text.trim());
  const groups = match ? groupsOf(match[1]) : null;
  const bits = match ? Number(match[2]) : 0;
  if (!groups || bits < 1 || bits > 64) {
    return 'Type an IPv6 network such as fd12:3456:789a::/48 (64 bits at most)';
  }
  const hostBitsSet = groups.some((group, i) => {
    const kept = Math.min(16, Math.max(0, bits - i * 16));
    return (group & (0xffff >> kept)) !== 0;
  });
  return hostBitsSet ? 'The address part has bits set beyond the prefix length' : null;
}

/** A random unique local /48 (RFC 4193): fd + 40 random bits. */
export function generatePrivatePrefix(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const hex = (a: number, b: number) => ((a << 8) | b).toString(16);
  return `fd${bytes[0].toString(16).padStart(2, '0')}:${hex(bytes[1], bytes[2])}:${hex(bytes[3], bytes[4])}::/48`;
}
