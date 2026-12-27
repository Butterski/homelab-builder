// The handles of a host's extra network interfaces, as the canvas, its layout
// and its connection rules need them. A leaf: these rules ride in the script
// every page loads, the rest of host-interfaces.ts does not.

/** Whether a handle is a host's extra NIC (`nic-N`) or its BMC port. */
export function isSecondaryHandle(handle?: string | null): boolean {
  return !!handle && (handle === 'bmc' || /^nic-\d+$/.test(handle));
}

/** Where a top handle sits, in percent of the card width. */
export function topHandleLeft(handle: string): number {
  if (handle === 'bmc') return 8;
  const match = /^nic-(\d+)$/.exec(handle);
  if (match) return 10 + 10 * Number(match[1]);
  return 50;
}
