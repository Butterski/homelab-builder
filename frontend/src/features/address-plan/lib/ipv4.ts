import { isIPv4Address } from '@/lib/address-mode';

// IPv4 arithmetic for the address plan. Addresses are plain numbers here,
// 0 to 2^32 - 1; JavaScript's bit operators are signed 32-bit, so none is used.

/** An address as a number, or null when the text is not a plain IPv4 address. */
export function ipToNumber(text: string): number | null {
  if (!isIPv4Address(text)) return null;
  return text
    .trim()
    .split('.')
    .reduce((value, part) => value * 256 + Number(part), 0);
}

export function numberToIp(value: number): string {
  return [3, 2, 1, 0].map(byte => Math.floor(value / 256 ** byte) % 256).join('.');
}

const maskValue = (prefix: number) => (prefix === 0 ? 0 : 2 ** 32 - 2 ** (32 - prefix));

/** The prefix length of a mask typed as "255.255.255.0" or "24"; null when it is not one. */
export function prefixOf(mask: string): number | null {
  const text = mask.trim();
  if (/^\d{1,2}$/.test(text)) {
    const prefix = Number(text);
    return prefix <= 32 ? prefix : null;
  }
  const value = ipToNumber(text);
  if (value === null) return null;
  for (let prefix = 0; prefix <= 32; prefix++) {
    if (maskValue(prefix) === value) return prefix;
  }
  return null;
}

/** The dotted form of a prefix length: 24 is "255.255.255.0". */
export function maskOfPrefix(prefix: number): string {
  return numberToIp(maskValue(prefix));
}

export interface Subnet {
  network: number;
  broadcast: number;
  prefix: number;
  /** The first and last address a device can have. */
  first: number;
  last: number;
}

/** A subnet written as "192.168.1.0/24" or "192.168.1.1/255.255.255.0"; null when it is neither. */
export function parseSubnet(text: string | null | undefined): Subnet | null {
  if (!text) return null;
  const [address, mask, extra] = text.trim().split('/');
  if (mask === undefined || extra !== undefined) return null;
  const ip = ipToNumber(address);
  const prefix = prefixOf(mask);
  if (ip === null || prefix === null) return null;
  const size = 2 ** (32 - prefix);
  const network = Math.floor(ip / size) * size;
  const broadcast = network + size - 1;
  // A /31 and a /32 have no network or broadcast address to leave out.
  const spare = prefix >= 31 ? 0 : 1;
  return { network, broadcast, prefix, first: network + spare, last: broadcast - spare };
}

/** Whether an address can be given to a device of the subnet. */
export function isUsable(subnet: Subnet, ip: number): boolean {
  return ip >= subnet.first && ip <= subnet.last;
}

/** The address an offset from the network address points at, or null when it is not usable. */
export function addressAt(subnet: Subnet, offset: number): string | null {
  const ip = subnet.network + offset;
  return isUsable(subnet, ip) ? numberToIp(ip) : null;
}
