import { memo, useState, useMemo, type ComponentType } from 'react';
import { useBuilderStore } from '../store/builder-store';
import { Card, CardContent } from '../../../components/ui/card';
import { Progress } from '../../../components/ui/progress';
import { Activity, ChevronDown, ChevronUp, Cpu, HardDrive, Package } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { isComputeNode } from '../../../lib/hardware-config';
import { getVmResourceUsage, hostStorageGb } from '../lib/resource-usage';
import { buildPowerWatts } from '../lib/power-totals';
import { useAuth } from '../../auth/hooks/use-auth';
import { energyOf, formatMoney, monthlyCost } from '../../../lib/energy';
import { formatMemory, formatStorage } from '../../../lib/format';

// Helper to safely parse strings like "16GB" to numbers
const parseSpec = (val?: string | number): number => {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  const matches = val.toString().match(/\d+/);
  return matches ? parseInt(matches[0], 10) : 0;
};

const getProgressColor = (percent: number) => {
  if (percent >= 90) return 'bg-destructive';
  if (percent >= 75) return 'bg-status-warn';
  return 'bg-primary';
};

interface ResourceBarProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  usage: string;
  percent: number;
}

function ResourceBar({ icon: Icon, label, usage, percent }: ResourceBarProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between items-center text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5" aria-hidden="true" /> {label}
        </span>
        <span className="font-mono">{usage}</span>
      </div>
      <Progress
        value={Math.min(percent, 100)}
        className="h-2"
        indicatorClassName={getProgressColor(percent)}
      />
    </div>
  );
}

export const LiveResourceDashboard = memo(function LiveResourceDashboard() {
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const propertiesOpen = useBuilderStore(state => state.selectedNodeId !== null);
  const [isExpanded, setIsExpanded] = useState(false);

  const stats = useMemo(() => {
    let totalRamMb = 0;
    let totalCpuThreads = 0;
    let totalStorageGb = 0;

    let usedRamMb = 0;
    let usedCpuThreads = 0;
    let usedStorageGb = 0;

    const totalPowerDraw = buildPowerWatts(hardwareNodes);

    hardwareNodes.forEach(node => {
      if (!isComputeNode(node.type)) return;

      // Capacity based on node details
      if (node.details) {
        totalCpuThreads += parseSpec(String(node.details.cpu));
        // Assume RAM is stored in GB if small number, else MB
        const ram = parseSpec(String(node.details.ram));
        totalRamMb += ram < 1024 ? ram * 1024 : ram;

        totalStorageGb += hostStorageGb(node.details, node.internal_components);
      } else {
        // Generous default if no details provided yet
        totalCpuThreads += 4;
        totalRamMb += 8192;
        totalStorageGb += 256 + hostStorageGb(undefined, node.internal_components);
      }

      // GPUs contribute VRAM as dedicated RAM
      if (node.internal_components) {
        node.internal_components.forEach(comp => {
          if (!comp.details) return;
          if (comp.type === 'gpu') {
            const vram = parseSpec(String(comp.details.ram));
            totalRamMb += vram < 1024 ? vram * 1024 : vram;
          }
        });
      }

      // Usage based on deployed VMs/Services
      if (node.vms) {
        const usage = getVmResourceUsage(node.vms);
        usedCpuThreads += usage.cpu;
        usedRamMb += usage.ramMb;
        usedStorageGb += usage.storageGb;
      }
    });

    const ramPercent = totalRamMb > 0 ? (usedRamMb / totalRamMb) * 100 : 0;
    const cpuPercent = totalCpuThreads > 0 ? (usedCpuThreads / totalCpuThreads) * 100 : 0;
    const storagePercent = totalStorageGb > 0 ? (usedStorageGb / totalStorageGb) * 100 : 0;

    return {
      totalRamMb,
      usedRamMb,
      ramPercent,
      totalCpuThreads,
      usedCpuThreads,
      cpuPercent,
      totalStorageGb,
      usedStorageGb,
      storagePercent,
      totalPowerDraw,
      hasCompute: totalRamMb > 0 || totalCpuThreads > 0,
    };
  }, [hardwareNodes]);

  const { user } = useAuth();
  const energy = energyOf(user?.preferences);

  if (!stats.hasCompute && stats.totalPowerDraw === 0) return null;

  const maxPercent = Math.max(stats.cpuPercent, stats.ramPercent, stats.storagePercent);
  const level = maxPercent >= 90 ? 'over' : maxPercent >= 75 ? 'high' : 'ok';

  return (
    // Placed by CanvasSideColumn, above the properties panel.
    <div
      className={cn(
        'pointer-events-auto shrink-0',
        // A phone has no room for both: the open properties panel takes the screen.
        propertiesOpen && 'max-md:hidden',
      )}
    >
      <Card
        className={cn(
          'overflow-hidden bg-card shadow-none',
          isExpanded ? 'w-[min(320px,calc(100vw-2rem))]' : 'w-max',
          level === 'over' ? 'border-destructive' : level === 'high' ? 'border-status-warn' : 'border-border',
        )}
      >
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 p-2 px-3 hover:bg-muted/50"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          title="Resource usage"
        >
          <span className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold">
            <Activity
              className={cn(
                'size-4',
                level === 'over' ? 'text-destructive' : level === 'high' ? 'text-status-warn' : 'text-primary',
              )}
              aria-hidden="true"
            />
            <span className="builder-resource-label">Resource usage</span>
            <span
              className={cn(
                'inline-flex size-2 shrink-0 rounded-full',
                level === 'over' ? 'bg-destructive' : level === 'high' ? 'bg-status-warn' : 'bg-status-ok',
              )}
              aria-hidden="true"
            />
          </span>
          <span className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground">
            {isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </span>
        </button>

        {isExpanded && (
          <CardContent className="space-y-4 p-4 pt-2">
            <ResourceBar
              icon={Cpu}
              label="CPU threads"
              usage={`${stats.usedCpuThreads} / ${stats.totalCpuThreads}`}
              percent={stats.cpuPercent}
            />
            <ResourceBar
              icon={Package}
              label="Memory"
              usage={`${formatMemory(stats.usedRamMb)} / ${formatMemory(stats.totalRamMb)}`}
              percent={stats.ramPercent}
            />
            <ResourceBar
              icon={HardDrive}
              label="Storage"
              usage={`${formatStorage(stats.usedStorageGb)} / ${formatStorage(stats.totalStorageGb)}`}
              percent={stats.storagePercent}
            />

            {stats.totalPowerDraw > 0 && (
              <div className="mt-2 space-y-2 border-t pt-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Activity className="size-3.5" aria-hidden="true" /> Power draw
                  </span>
                  <span className="font-mono">{stats.totalPowerDraw} W</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Est. monthly</span>
                  <span className="font-mono">
                    {formatMoney(monthlyCost(stats.totalPowerDraw, energy.rate), energy.currency)} a month
                  </span>
                </div>
              </div>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  );
});
