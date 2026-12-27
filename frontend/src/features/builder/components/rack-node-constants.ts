// ─── Rack Node Constants ──────────────────────────────────────────────────

export const RACK_U_HEIGHT_PX = 90; // pixels per U slot
export const RACK_WIDTH_PX = 280;   // rack width in pixels
export const RACK_HEADER_PX = 40;   // header height
export const RACK_FOOTER_PX = 8;    // bottom padding
export const RACK_RAIL_WIDTH = 28;  // left rail for U numbers
export const RACK_DEVICE_GAP_PX = 6; // room between two devices mounted one above the other

/** The height of a rack card with `rackSize` units (24 when unknown). */
export const rackHeightPx = (rackSize: number | undefined) =>
  RACK_HEADER_PX + (rackSize || 24) * RACK_U_HEIGHT_PX + RACK_FOOTER_PX;

// Default U-heights for device types
export const DEFAULT_DEVICE_U: Record<string, number> = {
  server: 2,
  server_v2: 2,
  firewall: 1,
  vps: 1,
  switch: 1,
  router: 2,
  nas: 2,
  pc: 4,
  minipc: 1,
  sbc: 1,
  access_point: 1,
  ups: 4,
  pdu: 1,
  hba: 1,
  gpu: 2,
  cpu: 1,
  disk: 1,
  pcie: 1,
  iot: 1,
  modem: 1,
};
