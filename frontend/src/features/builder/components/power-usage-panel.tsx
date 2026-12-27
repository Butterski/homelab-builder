import { useState, useMemo } from 'react';
import { useBuilderStore } from '../store/builder-store';
import { Card } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { Button } from '../../../components/ui/button';
import { buildPowerWatts, heatBtuPerHour, nodePowerWatts } from '../lib/power-totals';
import { useAuth } from '../../auth/hooks/use-auth';
import { CURRENCIES, DEFAULT_ENERGY, energyOf, formatMoney, monthlyCost as monthlyCostOf } from '../../../lib/energy';
import { Info, ChevronDown } from 'lucide-react';
import { isPowerSource } from '../../../lib/hardware-config';
import { hardwareTypeName } from '../../../lib/hardware-taxonomy';
import { cn } from '../../../lib/utils';
import { FIELD_LABEL } from './panel-styles';

type DevicePower = { id: string; name: string; power: number };

interface PieChartStats {
  totalPower: number;
  /** Only devices that draw power, largest first. */
  devicePowers: DevicePower[];
}

// The highest electricity rate per kWh accepted; it fits every offered currency (JPY is about 31).
const MAX_ENERGY_RATE = 100;

const PIE_COLORS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#6366f1', '#84cc16', '#f97316'];

/** Typical [idle, peak] draw in watts per device type. */
const POWER_TIPS: Record<string, [number, number]> = {
  router: [15, 150],
  switch: [5, 300],
  server: [300, 1200],
  nas: [30, 150],
  pc: [150, 400],
  minipc: [5, 50],
  sbc: [5, 25],
  access_point: [10, 30],
  ups: [50, 500],
  modem: [5, 20],
  iot: [1, 20],
  disk: [0, 0],
  gpu: [50, 350],
  hba: [10, 30],
  pcie: [0, 20],
  pdu: [10, 50],
  power_outlet: [0, 0],
  rack: [0, 0],
  console: [10, 220],
  device: [1, 80],
  lan_table: [800, 8000],
};

function PowerPieChart({ stats, colors }: { stats: PieChartStats; colors: string[] }) {
  if (stats.totalPower === 0) {
    return null;
  }

  const radius = 25;
  const cx = 40;
  const cy = 40;
  let currentAngle = -90;
  const slices: React.ReactNode[] = [];
  let colorIdx = 0;

  stats.devicePowers.forEach(device => {
    const slicePercent = device.power / stats.totalPower;
    const sliceAngle = slicePercent * 360;
    const startAngle = currentAngle;
    const endAngle = currentAngle + sliceAngle;

    const x1 = cx + radius * Math.cos((startAngle * Math.PI) / 180);
    const y1 = cy + radius * Math.sin((startAngle * Math.PI) / 180);
    const x2 = cx + radius * Math.cos((endAngle * Math.PI) / 180);
    const y2 = cy + radius * Math.sin((endAngle * Math.PI) / 180);

    const largeArc = sliceAngle > 180 ? 1 : 0;
    const pathData = [
      `M ${cx} ${cy}`,
      `L ${x1} ${y1}`,
      `A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2}`,
      'Z',
    ].join(' ');

    slices.push(
      <path 
        key={device.id} 
        d={pathData} 
        fill={colors[colorIdx % colors.length]} 
        opacity="0.85"
        stroke="rgba(0,0,0,0.1)"
        strokeWidth="0.5"
      />
    );

    colorIdx++;
    currentAngle = endAngle;
  });

  return (
    <div className="flex flex-col gap-2">
      <svg viewBox="0 0 80 80" className="size-20 mx-auto">
        {slices}
      </svg>
      
      {/* Legend - Compact */}
      <div className="w-full space-y-1 text-[9px]">
        {stats.devicePowers.map((device, idx) => (
          <div key={device.id} className="flex items-center gap-2">
            <div
              className="size-2 rounded-full shrink-0"
              style={{ backgroundColor: colors[idx % colors.length] }}
            />
            <div className="min-w-0 flex-1 flex justify-between">
              <p className="truncate">{device.name}</p>
              <p className="text-muted-foreground">{((device.power / stats.totalPower) * 100).toFixed(0)}%</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PowerUsagePanel() {
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const updateHardware = useBuilderStore(state => state.updateHardware);
  const { user, updatePreferences } = useAuth();
  const energy = energyOf(user?.preferences);
  // The typed rate, until it is committed on blur.
  const [rateDraft, setRateDraft] = useState<string | null>(null);
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [showChart, setShowChart] = useState(false);

  const stats = useMemo(() => {
    const devicePowers: DevicePower[] = [];
    hardwareNodes.forEach(node => {
      const nodePower = nodePowerWatts(node);
      if (nodePower > 0) devicePowers.push({ id: node.id, name: node.name, power: nodePower });
    });
    devicePowers.sort((a, b) => b.power - a.power);
    return { totalPower: buildPowerWatts(hardwareNodes), devicePowers };
  }, [hardwareNodes]);

  const heatBtu = heatBtuPerHour(stats.totalPower);
  const monthly = monthlyCostOf(stats.totalPower, energy.rate);

  const commitEnergy = (next: { rate: number; currency: string }) => {
    setRateDraft(null);
    if (next.rate === energy.rate && next.currency === energy.currency) return;
    void updatePreferences({ energy: next });
  };

  const commitRate = () => {
    if (rateDraft === null) return;
    const rate = Number(rateDraft);
    if (rateDraft.trim() === '' || !Number.isFinite(rate) || rate < 0 || rate > MAX_ENERGY_RATE) {
      setRateDraft(null);
      return;
    }
    commitEnergy({ rate, currency: energy.currency });
  };

  const powerSources = useMemo(
    () => hardwareNodes.filter(node => isPowerSource(node.type)),
    [hardwareNodes],
  );

  const handlePowerUpdate = (nodeId: string, newPower: number) => {
    const node = hardwareNodes.find(n => n.id === nodeId);
    if (!node) return;
    
    updateHardware(nodeId, {
      ...node,
      power_draw: Math.max(0, newPower),
    });
  };

  const figure = 'font-mono text-foreground';

  // One scroll area, the library's own: a second one inside it cut off its last lines.
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold">Power usage</h2>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border p-2.5 text-xs">
        <dt className="text-muted-foreground">Total</dt>
        <dd className={cn('text-right', figure)}>{stats.totalPower} W</dd>
        <dt className="text-muted-foreground">A month</dt>
        <dd className={cn('text-right', figure)}>{formatMoney(monthly, energy.currency)}</dd>
        <dt className="text-muted-foreground">A year</dt>
        <dd className={cn('text-right', figure)}>{formatMoney(monthly * 12, energy.currency)}</dd>
        <dt className="text-muted-foreground">Heat</dt>
        <dd className={cn('text-right', figure)}>{heatBtu} BTU/h</dd>
      </dl>

      {/* Power sources, right under the totals they feed: their load is written by the server on save.
          One short row each, so the list stays in view in a short library. */}
      {powerSources.length > 0 && (
        <section className="space-y-1.5" aria-label="Power sources">
          <h3 className="text-xs font-semibold">Power sources</h3>
          <ul className="divide-y rounded-lg border text-xs">
            {powerSources.map(node => {
              const load = node.details?.power_load;
              const capacity = load?.capacity_w ?? null;
              const over = !!load && capacity !== null && load.load_w > capacity;
              const percent =
                load && capacity ? Math.min(100, Math.round((load.load_w / capacity) * 100)) : 0;
              return (
                <li key={node.id} className="space-y-1 px-2.5 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate font-medium">{node.name}</span>
                    <span className={cn('shrink-0 font-mono', over ? 'text-destructive' : 'text-foreground')}>
                      {load ? `${load.load_w}${capacity !== null ? ` / ${capacity}` : ''} W` : '—'}
                    </span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn('h-full rounded-full', over ? 'bg-destructive' : 'bg-primary')}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {hardwareTypeName(node.type)},{' '}
                    {load ? `${load.sockets_used} of ${load.sockets} sockets used` : 'load appears after the next save'}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="power-energy-rate" className={FIELD_LABEL}>
          Rate per kWh
        </Label>
        <div className="flex gap-1.5">
          <Input
            id="power-energy-rate"
            type="number"
            value={rateDraft ?? String(energy.rate)}
            onChange={e => setRateDraft(e.target.value)}
            onBlur={commitRate}
            onKeyDown={e => {
              if (e.key === 'Enter') commitRate();
            }}
            step={0.01}
            min={0}
            max={MAX_ENERGY_RATE}
            className="h-7 flex-1 font-mono text-xs"
          />
          <select
            aria-label="Currency"
            value={energy.currency}
            onChange={e => commitEnergy({ rate: energy.rate, currency: e.target.value })}
            className="h-7 rounded-md border border-input bg-background px-1 text-xs"
          >
            {(CURRENCIES as readonly string[]).includes(energy.currency) ? null : (
              <option value={energy.currency}>{energy.currency}</option>
            )}
            {CURRENCIES.map(code => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => commitEnergy(DEFAULT_ENERGY)}
            className="h-7 px-2 text-xs"
            title="Back to 0.15 USD per kWh"
          >
            Reset
          </Button>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">
          Typical: 0.12–0.14 in the US, 0.20–0.30 in the EU, 0.25–0.35 in Australia.
        </p>
      </div>

      {stats.totalPower > 0 && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowChart(!showChart)}
          aria-expanded={showChart}
          className="h-7 w-full text-xs"
        >
          {showChart ? 'Hide distribution' : 'Show distribution'}
        </Button>
      )}

      {showChart && stats.totalPower > 0 && (
        <Card className="border p-2">
          <PowerPieChart stats={stats} colors={PIE_COLORS} />
        </Card>
      )}

      <section className="space-y-1.5" aria-label="Devices">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold">Devices</h3>
          <span
            className="inline-flex text-muted-foreground"
            title="A power supply's rating times 0.3 to 0.5 is a typical draw."
            aria-label="A power supply's rating times 0.3 to 0.5 is a typical draw."
          >
            <Info className="size-3.5" aria-hidden="true" />
          </span>
        </div>

        {hardwareNodes.length === 0 ? (
          <p className="text-xs text-muted-foreground">Add devices to plan their power.</p>
        ) : (
          <div className="space-y-1">
            {hardwareNodes.map(node => {
              const currentPower = node.power_draw || 0;
              const isExpanded = expandedNodeId === node.id;
              const tip = POWER_TIPS[node.type];
              const [minTip, maxTip] = tip || [0, 0];
              const avgTip = tip ? Math.round((minTip + maxTip) / 2) : 0;

              return (
                <div key={node.id} className="rounded-lg border">
                  <button
                    type="button"
                    onClick={() => setExpandedNodeId(isExpanded ? null : node.id)}
                    aria-expanded={isExpanded}
                    className="flex w-full items-center justify-between rounded-lg p-2 text-left text-xs transition-colors hover:bg-muted/50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{node.name}</p>
                      <p className="text-[11px] text-muted-foreground">{hardwareTypeName(node.type)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={cn('font-mono', currentPower > 0 ? 'text-foreground' : 'text-muted-foreground')}>
                        {currentPower} W
                      </span>
                      <ChevronDown
                        className={`size-3.5 text-muted-foreground ${isExpanded ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="space-y-2 border-t p-2">
                      <div className="space-y-1">
                        <Label htmlFor={`power-draw-${node.id}`} className={FIELD_LABEL}>
                          Draw (W)
                        </Label>
                        <Input
                          id={`power-draw-${node.id}`}
                          type="number"
                          value={currentPower}
                          onChange={e =>
                            handlePowerUpdate(node.id, Math.max(0, parseInt(e.target.value, 10) || 0))
                          }
                          step={5}
                          min={0}
                          className="h-7 font-mono text-xs"
                        />
                      </div>

                      <input
                        type="range"
                        aria-label={`Draw of ${node.name}`}
                        min={0}
                        max={Math.max(300, (maxTip || 0) * 2)}
                        value={currentPower}
                        onChange={e => handlePowerUpdate(node.id, parseFloat(e.target.value))}
                        className="h-1.5 w-full cursor-pointer accent-primary"
                      />

                      {tip && tip[0] > 0 && (
                        <>
                          <div className="flex flex-wrap gap-1">
                            {([['Idle', minTip], ['Typical', avgTip], ['Peak', maxTip]] as const).map(([label, watts]) => (
                              <Button
                                key={label}
                                variant="outline"
                                size="sm"
                                onClick={() => handlePowerUpdate(node.id, watts)}
                                className="h-6 min-w-fit flex-1 px-2 text-[11px]"
                              >
                                {label} {watts} W
                              </Button>
                            ))}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Typically about {minTip} W idle and {maxTip} W at its peak.
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {stats.devicePowers.length > 0 && (
        <section className="space-y-1 border-t pt-2 text-xs" aria-label="Top draw">
          <h3 className="font-semibold">Top draw</h3>
          {stats.devicePowers.slice(0, 3).map(item => (
            <div key={item.id} className="flex items-center justify-between gap-2">
              <span className="flex-1 truncate">{item.name}</span>
              <span className="font-mono">{item.power} W</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
