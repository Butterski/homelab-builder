import type { HardwareType } from '../../../types';
import { hardwareTypeName } from '../../../lib/hardware-taxonomy';
import { BellRing, Cctv, CircleDot, Plug, Printer, Smartphone, Speaker, Tablet, Thermometer, Tv } from 'lucide-react';

/** The kinds a generic device can be; details.category holds the id. Mirrors the enum in topology_ops.go. */
export const DEVICE_CATEGORIES = [
  { id: 'camera', label: 'Camera', icon: Cctv, watts: 6 },
  { id: 'doorbell', label: 'Video doorbell', icon: BellRing, watts: 4 },
  { id: 'smart_plug', label: 'Smart plug', icon: Plug, watts: 1 },
  { id: 'tv', label: 'TV', icon: Tv, watts: 80 },
  { id: 'speaker', label: 'Speaker', icon: Speaker, watts: 10 },
  { id: 'thermostat', label: 'Thermostat', icon: Thermometer, watts: 2 },
  { id: 'phone', label: 'Phone', icon: Smartphone, watts: 5 },
  { id: 'printer', label: 'Printer', icon: Printer, watts: 15 },
  { id: 'tablet', label: 'Tablet', icon: Tablet, watts: 5 },
  { id: 'other', label: 'Other', icon: CircleDot, watts: 5 },
] as const;

export type DeviceCategory = (typeof DEVICE_CATEGORIES)[number]['id'];

const OTHER = DEVICE_CATEGORIES[DEVICE_CATEGORIES.length - 1];

/** The category of a device's details; 'other' when unset or unknown. */
export function deviceCategoryOf(details: unknown): (typeof DEVICE_CATEGORIES)[number] {
  const id =
    details && typeof details === 'object' ? (details as { category?: unknown }).category : undefined;
  return DEVICE_CATEGORIES.find(category => category.id === id) ?? OTHER;
}

/** What a device is called when nobody said which model it is: "Camera", "Mini PC". */
export const deviceKind = (type: HardwareType, details: unknown): string =>
  type === 'device' ? deviceCategoryOf(details).label : hardwareTypeName(type);
