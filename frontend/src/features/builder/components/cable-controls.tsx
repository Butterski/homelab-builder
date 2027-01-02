import type { CSSProperties } from 'react';
import { useReactFlow, type Edge } from '@xyflow/react';
import { Cable, LockKeyhole, Radio, Settings2, X } from 'lucide-react';
import type { HardwareType } from '../../../types';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select';
import { CABLE_BADGE_KEY } from '../lib/cable-badges';
import { cableFacts } from '../lib/cables/look';
import { requiredConnectionType } from '../lib/connection-rules';
import { LINK_SPEEDS, WIRELESS_COLORS, WIRELESS_STANDARDS } from '../lib/link-speeds';
import { RACK_CABLE_KEY } from '../lib/rack/cables';
import { useBuilderStore } from '../store/builder-store';

const ROUND_BUTTON = 'size-6 rounded-full border bg-background text-muted-foreground';

type CableProps = { id: string; data: Edge['data'] };

/** Changes what is stored with a cable. */
function useCablePatch({ id, data }: CableProps) {
  const updateEdge = useBuilderStore(s => s.updateEdge);
  return (patch: Record<string, string>) => {
    // The badge and the racks are drawn from the graph, not stored with the cable.
    const stored = { ...data };
    delete stored[CABLE_BADGE_KEY];
    delete stored[RACK_CABLE_KEY];
    updateEdge(id, { data: { ...stored, ...patch } });
  };
}

const keepOnCanvas = { onPointerDown: stop, onClick: stop };
function stop(event: { stopPropagation: () => void }) {
  event.stopPropagation();
}

type CableSettingsProps = CableProps & {
  source: string;
  target: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The button that opens a cable's speed, medium, NAT direction and subnet label. */
export function CableSettings({ id, data, source, target, open, onOpenChange }: CableSettingsProps) {
  const patch = useCablePatch({ id, data });
  const { kind, speed, standard, direction, subnet } = cableFacts(data);
  // A Wi-Fi client is always wireless and a LAN table always cabled.
  const isLocked = useBuilderStore(state => {
    const typeOf = (device: string): HardwareType | undefined => state.hardwareNodes.find(node => node.id === device)?.type;
    return open && !!requiredConnectionType(typeOf(source), typeOf(target));
  });
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`${ROUND_BUTTON} hover:bg-muted hover:text-foreground`}
          title="Connection settings"
          aria-label="Connection settings"
        >
          <Settings2 className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="nodrag nopan w-60 p-3" side="top" align="center" {...keepOnCanvas}>
        <div className="space-y-3">
          <h4 className="text-sm font-medium">Connection</h4>
          <div className="space-y-2">
            <Label className="text-xs">Speed</Label>
            <Select value={speed} onValueChange={value => patch({ speed: value })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Select speed" />
              </SelectTrigger>
              <SelectContent>
                {LINK_SPEEDS.map(option => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-xs">Medium</Label>
            <Select value={kind} disabled={isLocked} onValueChange={value => patch({ connection_type: value })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Select medium" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ethernet">
                  <span className="inline-flex items-center gap-2">
                    <Cable className="size-3" /> Cable
                  </span>
                </SelectItem>
                <SelectItem value="wireless">
                  <span className="inline-flex items-center gap-2">
                    <Radio className="size-3" /> Wireless
                  </span>
                </SelectItem>
                <SelectItem value="vpn">
                  <span className="inline-flex items-center gap-2">
                    <LockKeyhole className="size-3" /> Site-to-site VPN
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {kind === 'wireless' && (
            <div className="space-y-2">
              <Label className="text-xs">Wireless type</Label>
              <Select value={standard} onValueChange={value => patch({ wireless_standard: value })}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select wireless type" />
                </SelectTrigger>
                <SelectContent>
                  {WIRELESS_STANDARDS.map(option => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label className="text-xs">NAT direction</Label>
            <Select value={direction} onValueChange={value => patch({ direction: value })}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Select direction" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto</SelectItem>
                <SelectItem value="wan">WAN / Upstream</SelectItem>
                <SelectItem value="lan">LAN / Downstream</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-xs">Subnet label (optional)</Label>
            <Input
              placeholder="e.g. 192.168.2.0/24"
              className="h-8 text-xs"
              value={subnet}
              onChange={event => patch({ subnet: event.target.value })}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DeleteCable({ id }: { id: string }) {
  const { deleteElements } = useReactFlow();
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`${ROUND_BUTTON} hover:bg-destructive hover:text-destructive-foreground`}
      onClick={event => {
        event.stopPropagation();
        void deleteElements({ edges: [{ id }] });
      }}
      title="Delete connection"
      aria-label="Delete connection"
    >
      <X className="size-3" />
    </Button>
  );
}

/** The wheel a middle click opens: cable, VPN, or one of the wireless standards. */
export function MediumWheel({ id, data, onDone }: CableProps & { onDone: () => void }) {
  const patch = useCablePatch({ id, data });
  const choose = (change: Record<string, string>) => {
    patch(change);
    onDone();
  };
  return (
    <div className="edge-radial-menu nodrag nopan" onMouseDown={stop} {...keepOnCanvas}>
      <button type="button" className="edge-radial-center" onClick={() => choose({ connection_type: 'ethernet' })} title="Cable">
        <Cable className="size-3.5" />
      </button>
      <button
        type="button"
        className="edge-radial-item edge-radial-vpn"
        style={{ transform: 'translate(0px, 88px)', '--wireless-color': '#14b8a6' } as CSSProperties}
        onClick={() => choose({ connection_type: 'vpn', direction: 'auto' })}
        title="Site-to-site VPN"
      >
        VPN
      </button>
      {WIRELESS_STANDARDS.map((standard, index) => {
        const angle = (Math.PI * 2 * index) / WIRELESS_STANDARDS.length - Math.PI / 2;
        return (
          <button
            type="button"
            key={standard}
            className="edge-radial-item"
            style={
              {
                transform: `translate(${Math.cos(angle) * 58}px, ${Math.sin(angle) * 58}px)`,
                '--wireless-color': WIRELESS_COLORS[standard],
              } as CSSProperties
            }
            onClick={() => choose({ connection_type: 'wireless', wireless_standard: standard })}
            title={standard}
          >
            {standard.replace('Wi-Fi ', '')}
          </button>
        );
      })}
    </div>
  );
}
