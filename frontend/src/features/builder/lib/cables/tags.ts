import type { HardwareType } from '../../../../types';
import { handleName } from '../interface-handles';

// A tag is the label that hangs from a port and says where its cable leads:
// the other device and the port there.

/** One character of a tag: 600/1000 em of its 9 px JetBrains Mono. */
const CHAR_PX = 5.4;
/** A tag ends in an ellipsis beyond this (`.cable-tag` in cables.css). */
export const TAG_MAX_PX = 150;
/** How far apart tags stand beside a rack: their height and a gap. */
export const TAG_PITCH = 15;
/** Its padding, and the gap to the port. */
const TAG_FRAME_PX = 13;

/** How far the tag with a device's name and port reaches from the port it hangs on. */
export function tagLength(device: { name: string; type: HardwareType }, handle: string): number {
  const text = device.name.length + 1 + handleName(device.type, handle).length;
  return Math.min(TAG_MAX_PX, text * CHAR_PX) + TAG_FRAME_PX;
}
