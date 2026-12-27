import { useState, useMemo, type CSSProperties } from 'react';
import { useBuilderStore } from '../store/builder-store';
import { Card } from '../../../components/ui/card';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { Button } from '../../../components/ui/button';
import { buildPowerWatts, heatBtuPerHour, nodePowerWatts } from '../lib/power-totals';
import { useAuth } from '../../auth/hooks/use-auth';
import { CURRENCIES, DEFAULT_ENERGY, energyOf, formatMoney, monthlyCost as monthlyCostOf } from '../../../lib/energy';
import { Zap, Info, ChevronDown } from 'lucide-react';
import { isPowerSource } from '../../../lib/hardware-config';
import { hardwareTypeName } from '../../../lib/hardware-taxonomy';
import { cn } from '../../../lib/utils';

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

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* Header */}
      <div className="sticky top-0 z-10 p-3 border-b border-border/50 bg-background">
        <div className="flex items-center gap-2">
          <Zap className="size-4 text-primary shrink-0" />
          <div>
            <h2 className="text-sm font-bold">Power Usage</h2>
            <p className="text-[10px] text-muted-foreground leading-tight">Consumption</p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 space-y-2 p-3">
        {/* Quick Stats - Single Row */}
        <div className="bg-secondary/40 rounded-lg p-2.5 space-y-1.5 text-[11px]">
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Total:</span>
            <span className="font-bold text-primary">{stats.totalPower}W</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Month:</span>
            <span className="font-bold">{formatMoney(monthly, energy.currency)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Year:</span>
            <span className="font-bold">{formatMoney(monthly * 12, energy.currency)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Heat:</span>
            <span className="font-mono">{heatBtu} BTU/h</span>
          </div>
        </div>

        {/* Electricity Rate */}
        <div className="space-y-1.5">
          <Label htmlFor="power-energy-rate" className="text-[10px] font-semibold block">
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
              className="h-7 text-xs flex-1"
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
              className="text-[9px] h-7 px-2"
            >
              Reset
            </Button>
          </div>
          <p className="text-[9px] text-muted-foreground leading-tight">
            US: 0.12-0.14 · EU: 0.20-0.30 · AU: 0.25-0.35
          </p>
        </div>

        {/* Pie Chart Toggle */}
        {stats.totalPower > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowChart(!showChart)}
            className="w-full text-xs h-7"
          >
            {showChart ? 'Hide' : 'Show'} Distribution
          </Button>
        )}

        {/* Power Distribution Visualization - Optional */}
        {showChart && stats.totalPower > 0 && (
          <Card className="p-2 border">
            <PowerPieChart stats={stats} colors={PIE_COLORS} />
          </Card>
        )}

        {/* Power sources: their load is written by the server on save. */}
        {powerSources.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="px-1 text-[10px] font-bold uppercase tracking-wide">Power sources</h3>
            {powerSources.map(node => {
              const load = node.details?.power_load;
              const capacity = load?.capacity_w ?? null;
              const over = !!load && capacity !== null && load.load_w > capacity;
              const percent =
                load && capacity ? Math.min(100, Math.round((load.load_w / capacity) * 100)) : 0;
              return (
                <div
                  key={node.id}
                  className="rounded-lg border border-secondary/30 bg-secondary/20 p-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{node.name}</p>
                      <p className="text-[9px] text-muted-foreground">{hardwareTypeName(node.type)}</p>
                    </div>
                    <span className={cn('shrink-0 font-bold', over ? 'text-red-400' : 'text-primary')}>
                      {load ? `${load.load_w}${capacity !== null ? `/${capacity}` : ''} W` : '—'}
                    </span>
                  </div>
                  <div
                    className="node-resource-track"
                    style={{ '--node-accent': '#ef4444' } as CSSProperties}
                  >
                    <div
                      className={cn('node-resource-bar', over ? 'node-resource-over' : '')}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[9px] text-muted-foreground">
                    Sockets: {load ? `${load.sockets_used}/${load.sockets}` : '—'}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Device Assignment - Compact */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[10px] font-bold uppercase tracking-wide">Devices</h3>
            <Button
              variant="ghost"
              size="sm"
              className="size-4 p-0"
              title="PSU wattage × 0.3-0.5 = typical draw"
            >
              <Info className="size-3" />
            </Button>
          </div>

          {hardwareNodes.length === 0 ? (
            <p className="text-[9px] text-muted-foreground p-2 text-center">Add nodes to assign power</p>
          ) : (
            <div className="space-y-1">
              {hardwareNodes.map(node => {
                const currentPower = node.power_draw || 0;
                const isExpanded = expandedNodeId === node.id;
                const tip = POWER_TIPS[node.type];
                const [minTip, maxTip] = tip || [0, 0];
                const avgTip = tip ? Math.round((minTip + maxTip) / 2) : 0;

                return (
                  <div key={node.id}>
                    <button
                      type="button"
                      onClick={() => setExpandedNodeId(isExpanded ? null : node.id)}
                      className={`w-full p-2 flex items-center justify-between rounded-lg text-left text-[11px] transition-colors ${
                        currentPower > 0
                          ? 'bg-primary/10 border border-primary/30 hover:bg-primary/15'
                          : 'bg-secondary/20 border border-secondary/30 hover:bg-secondary/30'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold truncate">{node.name}</p>
                        <p className="text-[9px] text-muted-foreground capitalize">{node.type.replace('_', ' ')}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-bold ${currentPower > 0 ? 'text-primary' : 'text-muted-foreground'}`}>
                          {currentPower}W
                        </span>
                        <ChevronDown
                          className={`size-3.5 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                        />
                      </div>
                    </button>

                    {/* Expanded - Compact */}
                    {isExpanded && (
                      <div className="bg-secondary/20 rounded-b-lg p-2 border border-t-0 border-secondary/30 space-y-2">
                        {/* Input */}
                        <div>
                          <Label className="text-[9px] font-semibold">Draw (W)</Label>
                          <Input
                            type="number"
                            value={currentPower}
                            onChange={e =>
                              handlePowerUpdate(node.id, Math.max(0, parseInt(e.target.value, 10) || 0))
                            }
                            step={5}
                            min={0}
                            className="h-6 text-xs"
                          />
                        </div>

                        {/* Slider */}
                        <input
                          type="range"
                          min={0}
                          max={Math.max(300, (maxTip || 0) * 2)}
                          value={currentPower}
                          onChange={e =>
                            handlePowerUpdate(node.id, parseFloat(e.target.value))
                          }
                          className="w-full h-1.5 accent-primary cursor-pointer"
                        />

                        {/* Buttons - Stacked if needed */}
                        {tip && tip[0] > 0 && (
                          <div className="flex gap-1 flex-wrap">
                            {([['Min', minTip], ['Avg', avgTip], ['Max', maxTip]] as const).map(([label, watts]) => (
                              <Button
                                key={label}
                                variant="outline"
                                size="sm"
                                onClick={() => handlePowerUpdate(node.id, watts)}
                                className="flex-1 min-w-fit text-[9px] h-6 px-2"
                              >
                                {label}: {watts}W
                              </Button>
                            ))}
                          </div>
                        )}

                        {/* Inline Tips - Super compact */}
                        {tip && tip[0] > 0 && (
                          <div className="text-[9px] text-muted-foreground bg-background/60 rounded p-1.5 space-y-1">
                            <p className="font-semibold">Typical Range</p>
                            <div className="grid grid-cols-2 gap-1 text-[8px]">
                              <span>Idle: ~{minTip}W</span>
                              <span>Peak: ~{maxTip}W</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Top Consumers - One line each */}
        {stats.devicePowers.length > 0 && (
          <div className="text-[10px] space-y-1 pt-1 border-t border-border/30">
            <p className="font-semibold text-muted-foreground uppercase tracking-wide text-[9px]">Top Draw</p>
            {stats.devicePowers.slice(0, 3).map(item => (
              <div key={item.id} className="flex justify-between items-center text-[10px] px-1">
                <span className="truncate flex-1">{item.name}</span>
                <span className="font-bold text-primary">{item.power}W</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
