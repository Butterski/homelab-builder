import { useRef, useState, type KeyboardEvent } from 'react';

// What is in each port of the selected device, one row per cabled handle
// ("eth24 → Camera 1 eth0 · 1 GbE · VLAN 20", from portInfoOf). The list is
// one Tab stop; the arrow keys, Home and End move between rows. Hovering or
// focusing a row lights that cable and its far end in the elevation.

interface CableListProps {
  /** The tooltips of the device's cabled handles, by handle. */
  labels: Readonly<Record<string, string>>;
  onHot: (handle: string | null) => void;
}

/** Uplink and extra NICs first, then the ports in number order, then power in and out. */
function handleOrder(handle: string): [number, number] {
  const number = Number(handle.replace(/^\D+/, '')) || 0;
  if (handle === 'target-0') return [0, 0];
  if (handle.startsWith('nic-')) return [1, number];
  if (handle === 'bmc') return [2, 0];
  if (handle.startsWith('eth')) return [3, number];
  if (handle.startsWith('pwr-in')) return [4, number];
  if (handle.startsWith('pwr-out')) return [5, number];
  return [6, 0];
}

/** The device's cabled handles in the list's order. */
function cableHandles(labels: Readonly<Record<string, string>>): string[] {
  return Object.keys(labels).sort((a, b) => {
    const [ga, na] = handleOrder(a);
    const [gb, nb] = handleOrder(b);
    return ga - gb || na - nb || a.localeCompare(b);
  });
}

export function RackCableList({ labels, onHot }: CableListProps) {
  const handles = cableHandles(labels);
  const [active, setActive] = useState(0);
  const rows = useRef<Array<HTMLLIElement | null>>([]);
  const current = Math.min(active, Math.max(0, handles.length - 1));
  if (handles.length === 0) return <p className="text-xs text-muted-foreground">No cables.</p>;

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const last = handles.length - 1;
    const next =
      event.key === 'ArrowDown'
        ? Math.min(last, current + 1)
        : event.key === 'ArrowUp'
          ? Math.max(0, current - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    setActive(next);
    rows.current[next]?.focus();
  };

  return (
    <ul className="rack-view-cable-list" aria-label="Cables of the selected device" onMouseLeave={() => onHot(null)} onKeyDown={onKeyDown}>
      {handles.map((handle, i) => (
        <li
          key={handle}
          ref={element => {
            rows.current[i] = element;
          }}
          tabIndex={i === current ? 0 : -1}
          onMouseEnter={() => onHot(handle)}
          onFocus={() => {
            setActive(i);
            onHot(handle);
          }}
          onBlur={() => onHot(null)}
        >
          {labels[handle]}
        </li>
      ))}
    </ul>
  );
}
