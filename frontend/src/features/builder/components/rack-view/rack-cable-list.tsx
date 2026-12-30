// What is in each port of the selected device, one row per cabled handle
// ("eth24 → Camera 1 eth0 · 1 GbE · VLAN 20", from portInfoOf), under the
// selection strip. Hovering or focusing a row lights that cable and its far
// end in the elevation.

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

export function RackCableList({ labels, onHot }: CableListProps) {
  const handles = Object.keys(labels).sort((a, b) => {
    const [ga, na] = handleOrder(a);
    const [gb, nb] = handleOrder(b);
    return ga - gb || na - nb || a.localeCompare(b);
  });
  if (handles.length === 0) return null;
  return (
    <section className="rack-view-cable-list" aria-labelledby="rack-view-cables-heading">
      <h3 id="rack-view-cables-heading" className="rack-view-tray-heading">
        Cables ({handles.length})
      </h3>
      <ul onMouseLeave={() => onHot(null)}>
        {handles.map(handle => (
          <li
            key={handle}
            tabIndex={0}
            onMouseEnter={() => onHot(handle)}
            onFocus={() => onHot(handle)}
            onBlur={() => onHot(null)}
          >
            {labels[handle]}
          </li>
        ))}
      </ul>
    </section>
  );
}
