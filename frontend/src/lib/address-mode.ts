/**
 * How a device or a guest gets its address. The owner picks it; hlbIPAM
 * follows it. Routers have none: their address is the gateway of their network.
 */
export type AddressMode = 'auto' | 'static' | 'dhcp' | 'none';

export const ADDRESS_MODES: ReadonlyArray<{ value: AddressMode; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: 'The address plan gives it a fixed address.' },
  { value: 'static', label: 'Static', hint: 'You type the address; it is kept.' },
  { value: 'dhcp', label: 'DHCP', hint: 'It takes a lease from the pool and has no fixed address.' },
  { value: 'none', label: 'None', hint: 'It has no address but still passes traffic.' },
];

const MODES = new Set<string>(ADDRESS_MODES.map(mode => mode.value));

/** The address mode stored in a device's or guest's details; absent or unknown is auto. */
export function addressModeOf(
  details?: { address_mode?: unknown } | Record<string, unknown>,
): AddressMode {
  const mode = details?.address_mode;
  return typeof mode === 'string' && MODES.has(mode) ? (mode as AddressMode) : 'auto';
}

/** What the canvas shows instead of an address for a mode that has none, or null. */
export function addressModeLabel(mode: AddressMode): string | null {
  if (mode === 'dhcp') return 'DHCP';
  if (mode === 'none') return 'No address';
  return null;
}

/** Whether text is a plain IPv4 address, as the server reads one (no leading zeros). */
export function isIPv4Address(text: string): boolean {
  const parts = text.trim().split('.');
  return (
    parts.length === 4 &&
    parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
  );
}