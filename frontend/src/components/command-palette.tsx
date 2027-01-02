import { useMemo } from 'react';
import { Command } from 'cmdk';
import {
  AppWindow,
  BookOpen,
  CheckSquare,
  FileCode,
  Gamepad2,
  HardDrive,
  Heart,
  History,
  ScanSearch,
  LayoutDashboard,
  ArchiveRestore,
  LayoutGrid,
  LayoutTemplate,
  Maximize2,
  Network,
  Package,
  Route,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Table2,
  User,
  Server as RackIcon,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from './ui/dialog';
import { cn } from '../lib/utils';
import { useAuth } from '../features/auth/hooks/use-auth';
import { useBuilderStore } from '../features/builder/store/builder-store';
import { useRackView } from '../features/builder/store/rack-view';
import { isClassicRack } from '../features/builder/lib/rack/geometry';
import { redrawAllToScale } from '../features/builder/lib/rack/switch-view';
import { useFullInterface } from '../lib/interface-mode';
import { LAYOUT_STYLES } from '../features/builder/lib/layout';
import { polishCanvas } from '../features/builder/lib/polish';
import { saveErrorMessage } from '../features/builder/lib/save-state';
import { useAddressPlanPanel } from '../features/address-plan/store/address-plan-panel';
import { useHistoryPanel } from '../features/versions/store/history-panel';
import { useTrafficPanel } from '../features/traffic/store/traffic-panel';
import { useTableViewPanel } from '../features/table-view/store/table-view-panel';
import { useBackupsPanel } from '../features/backups/store/backups-panel';
import { usePasteImportPanel } from '../features/imports/store/paste-import-panel';

/** Entries simple mode leaves out of the palette. */
const SIMPLE_MODE_HIDDEN: Record<string, true> = {
  'address-plan': true,
  'traffic-matrix': true,
  'backup-plan': true,
  'table-view': true,
  'import-devices': true,
};

type CommandAction = {
  id: string;
  /** Actions on the open project are listed apart from the places one can go. */
  group?: 'builder';
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  keywords: string[];
  run: () => void | Promise<void>;
  disabled?: boolean;
};

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function ShortcutHint({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
      {children}
    </kbd>
  );
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const currentBuildId = useBuilderStore(s => s.currentBuildId);
  const projectName = useBuilderStore(s => s.projectName);
  // Which project is open survives a reload; its canvas has to be loaded before
  // anything can be calculated or saved for it.
  const canvasLoaded = useBuilderStore(s => !!s.currentBuildId && s.buildStatus === 'ready');
  const reassignAllIPs = useBuilderStore(s => s.reassignAllIPs);
  const validateNetwork = useBuilderStore(s => s.validateNetwork);
  // Racks made before the elevation can be switched to it, all at once.
  const hasClassicRack = useBuilderStore(s =>
    s.hardwareNodes.some(node => node.type === 'rack' && isClassicRack(node.details)),
  );
  const fullInterface = useFullInterface();
  // Arranging the canvas is only offered where it can be watched.
  const onCanvas = canvasLoaded && location.pathname.startsWith('/builder/');
  const openAddressPlan = useAddressPlanPanel(s => s.setOpen);
  const openHistory = useHistoryPanel(s => s.setOpen);
  const openTraffic = useTrafficPanel(s => s.setOpen);
  const openTableView = useTableViewPanel(s => s.setOpen);
  const openBackups = useBackupsPanel(s => s.setOpen);
  const openImport = usePasteImportPanel(s => s.setOpen);
  // One entry per rack opens it in the rack view; the list is read only while the palette is open.
  const rackList = useBuilderStore(s =>
    open ? JSON.stringify(s.hardwareNodes.filter(node => node.type === 'rack').map(node => [node.id, node.name])) : '[]',
  );

  const commands = useMemo<CommandAction[]>(() => {
    const go = (path: string) => () => {
      navigate(path);
      onOpenChange(false);
    };

    const items: CommandAction[] = [
      {
        id: 'projects',
        label: 'Open projects',
        hint: 'Project dashboard',
        icon: LayoutDashboard,
        keywords: ['home', 'dashboard', 'builds'],
        run: go('/'),
      },
      {
        id: 'active-project',
        label: currentBuildId ? `Open active project: ${projectName || 'Untitled project'}` : 'Open active project',
        hint: currentBuildId ? 'Current builder canvas' : 'No active project',
        icon: LayoutTemplate,
        keywords: ['builder', 'canvas', 'current'],
        disabled: !currentBuildId,
        run: go(currentBuildId ? `/builder/${currentBuildId}` : location.pathname),
      },
      {
        id: 'inventory',
        label: 'Open inventory',
        hint: user ? 'The hardware you own, and Proxmox' : 'Sign in required',
        icon: Package,
        keywords: ['owned', 'hardware', 'assets', 'spare', 'parts', 'proxmox', 'integrations', 'import'],
        disabled: !user,
        run: go('/inventory'),
      },
      {
        id: 'hardware',
        label: 'Open hardware catalog',
        hint: 'Compare devices',
        icon: HardDrive,
        keywords: ['catalog', 'parts', 'servers', 'nas'],
        run: go('/hardware'),
      },
      {
        id: 'services',
        label: 'Open service library',
        hint: 'Browse self-hosted apps',
        icon: AppWindow,
        keywords: ['apps', 'containers', 'services'],
        run: go('/services'),
      },
      {
        id: 'gallery',
        label: 'Open gallery',
        hint: 'Builds other people shared',
        icon: LayoutGrid,
        keywords: ['gallery', 'community', 'examples', 'shared', 'builds', 'inspiration'],
        run: go('/gallery'),
      },
      {
        id: 'config',
        label: 'Open config generator',
        hint: 'Generate network config',
        icon: FileCode,
        keywords: ['router', 'configuration', 'export'],
        run: go('/generate'),
      },
      {
        id: 'plan-homelab',
        label: 'Plan a homelab',
        hint: 'Goals, shape and budget',
        icon: Route,
        keywords: ['guided', 'planner', 'wizard', 'new', 'lab', 'start'],
        disabled: !user,
        run: go('/planner'),
      },
      {
        id: 'plan-lan-party',
        label: 'Plan a LAN party',
        hint: 'Seats, switches and power',
        icon: Gamepad2,
        keywords: ['gaming', 'lan', 'party', 'tables', 'planner', 'event'],
        disabled: !user,
        run: go('/planner?kind=lan_party'),
      },
      {
        id: 'plan-game-server',
        label: 'Plan a game server',
        hint: 'Sizing and port forwards',
        icon: Gamepad2,
        keywords: ['gaming', 'minecraft', 'valheim', 'server', 'planner', 'friends'],
        disabled: !user,
        run: go('/planner?kind=game_server'),
      },
      {
        id: 'guide',
        label: 'Open homelab guide',
        hint: 'Planning and Google SSO',
        icon: BookOpen,
        keywords: ['docs', 'help', 'sso', 'google'],
        run: go('/how-to-build-a-homelab'),
      },
      {
        id: 'checklist',
        label: 'Open setup guide',
        hint: 'Cables, addresses and what to install',
        icon: CheckSquare,
        keywords: ['tasks', 'steps', 'setup', 'checklist', 'cabling', 'runbook', 'print'],
        run: go('/checklist'),
      },
      {
        id: 'profile',
        label: 'Open profile',
        hint: user ? user.email : 'Sign in required',
        icon: User,
        keywords: ['account', 'sign out'],
        disabled: !user,
        run: go('/profile'),
      },
      {
        id: 'settings',
        label: 'Open settings',
        hint: 'Appearance and MCP access',
        icon: Settings,
        keywords: ['theme', 'mcp', 'tokens', 'assistant', 'ai', 'preferences'],
        disabled: !user,
        run: go('/settings'),
      },
      {
        id: 'donate',
        label: 'Support HLBuilder',
        hint: 'Funding page',
        icon: Heart,
        keywords: ['donate', 'sponsor'],
        run: go('/donate'),
      },
    ];

    if (user?.is_admin) {
      items.push({
        id: 'admin',
        label: 'Open admin',
        hint: 'Admin tools',
        icon: Settings,
        keywords: ['management', 'users'],
        run: go('/admin'),
      });
    }

    items.push(
      {
        id: 'save-project',
        group: 'builder',
        label: 'Save project',
        hint: canvasLoaded
          ? 'Save now; every save recalculates the addresses'
          : currentBuildId
            ? 'Open the project first'
            : 'Requires an active project',
        icon: Save,
        keywords: ['save', 'ip', 'assign', 'reassign', 'recalculate', 'addresses'],
        disabled: !canvasLoaded,
        run: async () => {
          if (!canvasLoaded) return;
          onOpenChange(false);
          await toast.promise(reassignAllIPs(), {
            loading: 'Saving…',
            success: 'Project saved',
            error: (err: unknown) => saveErrorMessage(err, 'Failed to save'),
          });
        },
      },
      {
        id: 'network-validate',
        group: 'builder',
        label: 'Validate network',
        hint: canvasLoaded
          ? 'Check topology issues'
          : currentBuildId
            ? 'Open the project first'
            : 'Requires an active project',
        icon: Search,
        keywords: ['issues', 'topology', 'warnings'],
        disabled: !canvasLoaded,
        run: async () => {
          if (!canvasLoaded) return;
          onOpenChange(false);
          await toast.promise(validateNetwork(), {
            loading: 'Validating network...',
            success: 'Network validation complete',
            error: 'Network validation failed',
          });
        },
      },
      {
        id: 'address-plan',
        group: 'builder',
        label: 'Open address plan',
        hint: onCanvas ? 'Address modes, ranges and reservations' : 'Open the canvas first',
        icon: Network,
        keywords: ['ip', 'address', 'dhcp', 'static', 'subnet', 'reservation', 'range', 'ipam'],
        // The panel belongs to the canvas, which mounts it.
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openAddressPlan(true);
        },
      },
      {
        id: 'version-history',
        group: 'builder',
        label: 'Open version history',
        hint: onCanvas ? 'Checkpoints, named versions, compare and restore' : 'Open the canvas first',
        icon: History,
        keywords: ['history', 'version', 'snapshot', 'restore', 'compare', 'undo'],
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openHistory(true);
        },
      },
      {
        id: 'traffic-matrix',
        group: 'builder',
        label: 'Open traffic matrix',
        hint: onCanvas ? 'Which network may reach which, on which ports' : 'Open the canvas first',
        icon: ShieldCheck,
        keywords: ['firewall', 'traffic', 'zone', 'vlan', 'rules', 'ports'],
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openTraffic(true);
        },
      },
      {
        id: 'table-view',
        group: 'builder',
        label: 'Open table view',
        hint: onCanvas ? 'Devices, interfaces, cables and guests in rows' : 'Open the canvas first',
        icon: Table2,
        keywords: ['table', 'sheet', 'spreadsheet', 'csv', 'ports', 'cables', 'list'],
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openTableView(true);
        },
      },
      {
        id: 'backup-plan',
        group: 'builder',
        label: 'Open backup plan',
        hint: onCanvas ? 'What is copied where, and the 3-2-1 checks' : 'Open the canvas first',
        icon: ArchiveRestore,
        keywords: ['backup', 'restore', '3-2-1', 'restic', 'pbs', 'copies'],
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openBackups(true);
        },
      },
      {
        id: 'import-devices',
        group: 'builder',
        label: 'Import devices from a scan or a config file',
        hint: onCanvas ? 'nmap, Docker Compose, OPNsense or pfSense' : 'Open the canvas first',
        icon: ScanSearch,
        keywords: ['import', 'nmap', 'scan', 'compose', 'opnsense', 'pfsense', 'config.xml'],
        disabled: !onCanvas,
        run: () => {
          if (!onCanvas) return;
          onOpenChange(false);
          openImport(true);
        },
      },
      ...(onCanvas && hasClassicRack
        ? [
            {
              id: 'switch-racks',
              group: 'builder',
              label: 'Redraw every rack to scale',
              hint: 'Classic racks drawn to scale, with front and rear; Undo takes it back',
              icon: RackIcon,
              keywords: ['rack', 'classic', 'elevation', 'migrate', 'redraw', 'scale', 'new view'],
              run: () => {
                onOpenChange(false);
                redrawAllToScale();
              },
            } satisfies CommandAction,
          ]
        : []),
      ...(JSON.parse(rackList) as Array<[string, string]>).map(([rackId, rackName]): CommandAction => {
        return {
          id: `rack-view-${rackId}`,
          group: 'builder',
          label: `Open rack view: ${rackName}`,
          hint: onCanvas ? 'The rack drawn large beside the canvas, to edit it there' : 'Open the canvas first',
          icon: Maximize2,
          keywords: ['rack', 'elevation', 'units', 'mount', 'zoom', 'split'],
          disabled: !onCanvas,
          run: () => {
            if (!onCanvas) return;
            onOpenChange(false);
            useRackView.getState().open(rackId);
          },
        };
      }),
      ...LAYOUT_STYLES.map(
        (style): CommandAction => ({
          id: `polish-${style.id}`,
          group: 'builder',
          label: `Polish layout: ${style.label}`,
          hint: onCanvas ? style.description : 'Open the canvas first',
          icon: LayoutGrid,
          keywords: ['arrange', 'tidy', 'organize', 'organise', 'auto layout', 'clean up'],
          disabled: !onCanvas,
          run: () => {
            if (!onCanvas) return;
            onOpenChange(false);
            void polishCanvas(style.id);
          },
        }),
      ),
    );

    return fullInterface ? items : items.filter(item => !SIMPLE_MODE_HIDDEN[item.id]);
  }, [canvasLoaded, currentBuildId, fullInterface, hasClassicRack, location.pathname, navigate, onCanvas, onOpenChange, openAddressPlan, openBackups, openHistory, openImport, openTableView, openTraffic, projectName, rackList, reassignAllIPs, user, validateNetwork]);

  const runCommand = (action: CommandAction) => {
    if (action.disabled) return;
    void action.run();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0 sm:max-w-2xl">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search navigation and common HLBuilder actions.
        </DialogDescription>
        <Command className="bg-popover text-popover-foreground" shouldFilter>
          <div className="flex items-center gap-3 border-b px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Command.Input
              autoFocus
              placeholder="Search pages and actions..."
              className="h-14 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            <div className="hidden items-center gap-1 sm:flex">
              <ShortcutHint>Ctrl</ShortcutHint>
              <ShortcutHint>K</ShortcutHint>
            </div>
          </div>

          <Command.List className="max-h-[min(520px,70vh)] overflow-y-auto p-2">
            <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
              No command found.
            </Command.Empty>
            {(
              [
                ['Navigation', commands.filter(action => !action.group)],
                ['Builder actions', commands.filter(action => action.group === 'builder')],
              ] as const
            ).map(([heading, actions]) => (
              <Command.Group key={heading} heading={heading} className="command-group">
                {actions.map(action => (
                  <Command.Item
                    key={action.id}
                    value={`${action.label} ${action.keywords.join(' ')}`}
                    disabled={action.disabled}
                    onSelect={() => runCommand(action)}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm outline-none transition-colors data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
                      action.disabled && 'cursor-not-allowed opacity-45',
                    )}
                  >
                    <action.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{action.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {action.hint}
                      </span>
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>

          <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
            <span>Type to search</span>
            <span>Enter to run</span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
