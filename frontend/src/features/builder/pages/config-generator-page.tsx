import { useReducer, useMemo, useEffect, useEffectEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { BuildConflictError, useBuilderStore } from '../store/builder-store';
import { buildApi, type Build, type ConfigBundle } from '../api/builds';
import { ApiError } from '../../../lib/api';
import { gameServersContent } from '../../gaming/lib/game-compose';
import { generateIpPlan } from '../lib/config-generator';
import { Page, PageHeader } from '../../../components/layout/page';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { cn } from '../../../lib/utils';
import { plural } from '../../../lib/format';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';

/** A file the page can show. */
type FileId =
  | 'docker-compose'
  | 'env'
  | 'ansible-inventory'
  | 'ansible-playbook'
  | 'nginx'
  | 'traefik'
  | 'ip-plan'
  | 'game-servers'
  /** A network file from the server: `net-<target>`. */
  | `net-${string}`
  | MonitoringTab
  | 'provisioning'
  | 'backups';

type MonitoringTab = 'mon-prometheus' | 'mon-gatus' | 'mon-homepage';

/** The monitoring files of the bundle, by their path. */
const MONITORING_TABS: { id: MonitoringTab; path: string }[] = [
  { id: 'mon-prometheus', path: 'monitoring/prometheus.yml' },
  { id: 'mon-gatus', path: 'monitoring/gatus.yaml' },
  { id: 'mon-homepage', path: 'dashboard/services.yaml' },
];

type FileEntry = {
  id: FileId;
  label: string;
  /** Where the file sits in the export bundle; a folder for what is several files. */
  path: string;
  /** The name a download gets, when it is not the last part of the path. */
  download?: string;
};

/** Files that serve one purpose, under one heading of the rail. */
type FileGroup = { label: string; files: FileEntry[] };

/** The DNS domain the server uses when the build names none. */
const DEFAULT_LOCAL_DOMAIN = 'home.arpa';

/**
 * After a refused settings save, puts back only the one key the user changed,
 * so settings saved elsewhere meanwhile stay. On a conflict the store already
 * holds the server's build, so nothing is put back. Returns the key's value now.
 */
function restoreSetting(key: 'local_domain' | 'timezone', before: string | undefined, error: unknown) {
  if (!(error instanceof BuildConflictError)) {
    useBuilderStore.setState(state => {
      const settings = { ...state.buildSettings };
      if (before === undefined) delete settings[key];
      else settings[key] = before;
      return { buildSettings: settings };
    });
  }
  return useBuilderStore.getState().buildSettings[key];
}

// ─── Code Block ───────────────────────────────────────────────────────────────
function CodeBlock({ content, path, filename }: { content: string; path: string; filename: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const download = () => {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-1.5">
        <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">{path}</span>
        <div className="flex shrink-0 gap-1">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={download}>
            Download
          </Button>
        </div>
      </div>
      <pre className="max-h-[70vh] overflow-auto bg-muted/50 p-4 font-mono text-xs leading-relaxed text-foreground">
        <code>{content}</code>
      </pre>
    </div>
  );
}

// ─── Sub-Components ─────────────────────────────────────────────────────────────

function StatsBar({
  servicesCount,
  hardwareNodesCount,
}: {
  servicesCount: number;
  hardwareNodesCount: number;
}) {
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-2 border-b pb-4 text-sm">
      <div>
        <dt className="text-muted-foreground">Containers and VMs</dt>
        <dd className="app-figure text-lg">{servicesCount}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Hardware nodes</dt>
        <dd className="app-figure text-lg">{hardwareNodesCount}</dd>
      </div>
    </dl>
  );
}

function SettingsPanel({
  showSettings,
  labName,
  domain,
  domainError,
  timezone,
  timezoneError,
  onToggle,
  onLabNameChange,
  onDomainChange,
  onDomainCommit,
  onTimezoneChange,
  onTimezoneCommit,
}: {
  showSettings: boolean;
  labName: string;
  domain: string;
  domainError: string | null;
  onToggle: () => void;
  onLabNameChange: (value: string) => void;
  onDomainChange: (value: string) => void;
  /** The field was left: save the domain with the build if it changed. */
  onDomainCommit: () => void;
  timezone: string;
  timezoneError: string | null;
  onTimezoneChange: (value: string) => void;
  /** The field was left: save the time zone with the build if it changed. */
  onTimezoneCommit: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <button
        type="button"
        aria-expanded={showSettings}
        className="flex w-full items-center justify-between px-4 py-2.5 text-sm font-medium transition-colors hover:cursor-pointer hover:bg-muted/50"
        onClick={onToggle}
      >
        <span>Generator settings</span>
        {showSettings ? (
          <ChevronDown className="size-4 hover:cursor-pointer rotate-180 transition-transform duration-200" />
        ) : (
          <ChevronDown className="size-4 hover:cursor-pointer transition-transform duration-200" />
        )}
      </button>
      <div
        className="grid transition-all duration-300 ease-in-out"
        style={{ gridTemplateRows: showSettings ? '1fr' : '0fr' }}
      >
        <div className="overflow-hidden">
          <div className="border-t p-4 space-y-4">
            {/* Row 1: general */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="lab-name"
                  className="text-xs font-medium text-muted-foreground mb-1.5 block "
                >
                  Lab name
                </label>
                <Input
                  id="lab-name"
                  value={labName}
                  onChange={e => onLabNameChange(e.target.value)}
                  placeholder="my-homelab"
                  className="h-8 text-sm"
                />
                <p className="text-xs text-muted-foreground mt-1">Used for the export's file name</p>
              </div>
              <div>
                <label
                  htmlFor="domain"
                  className="text-xs font-medium text-muted-foreground mb-1.5 block"
                >
                  Local domain
                </label>
                <Input
                  id="domain"
                  value={domain}
                  onChange={e => onDomainChange(e.target.value)}
                  onBlur={onDomainCommit}
                  onKeyDown={e => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  placeholder={DEFAULT_LOCAL_DOMAIN}
                  aria-invalid={domainError ? true : undefined}
                  aria-describedby="domain-help"
                  className="h-8 font-mono text-sm"
                />
                {domainError ? (
                  <p id="domain-help" className="mt-1 text-xs text-destructive" role="alert">
                    {domainError}
                  </p>
                ) : (
                  <p id="domain-help" className="text-xs text-muted-foreground mt-1">
                    Used for DNS names, e.g. nas.{domain || DEFAULT_LOCAL_DOMAIN}
                  </p>
                )}
              </div>
              <div>
                <label
                  htmlFor="timezone"
                  className="text-xs font-medium text-muted-foreground mb-1.5 block"
                >
                  Time zone
                </label>
                <Input
                  id="timezone"
                  value={timezone}
                  onChange={e => onTimezoneChange(e.target.value)}
                  onBlur={onTimezoneCommit}
                  onKeyDown={e => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  placeholder={Intl.DateTimeFormat().resolvedOptions().timeZone}
                  aria-invalid={timezoneError ? true : undefined}
                  aria-describedby="timezone-help"
                  className="h-8 text-sm"
                />
                {timezoneError ? (
                  <p id="timezone-help" className="mt-1 text-xs text-destructive" role="alert">
                    {timezoneError}
                  </p>
                ) : (
                  <p id="timezone-help" className="text-xs text-muted-foreground mt-1">
                    Used in every .env file, e.g. Europe/Berlin
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

interface ConfigState {
  activeTab: FileId;
  labName: string;
  showSettings: boolean;
  builds: { id: string; name: string }[];
  selectedBuildId: string;
  loadingBuild: boolean;
  configBundle: ConfigBundle | null;
  loadingCompose: boolean;
}

export default function ConfigGeneratorPage() {
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const openBuild = useBuilderStore(state => state.openBuild);
  const clearCurrentBuild = useBuilderStore(state => state.clearCurrentBuild);

  const [state, dispatch] = useReducer(
    (state: ConfigState, newState: Partial<ConfigState>) => ({ ...state, ...newState }),
    {
      activeTab: 'docker-compose',
      labName: 'my-homelab',
      showSettings: false,
      builds: [],
      selectedBuildId: '',
      loadingBuild: false,
      configBundle: null,
      loadingCompose: false,
    },
  );
  const [downloadingBundle, setDownloadingBundle] = useState(false);

  // The local domain belongs to the build: it names every device in the
  // network files, so it is saved with the build like any edit.
  const storedDomain = useBuilderStore(state => state.buildSettings.local_domain);
  const localDomain = storedDomain || DEFAULT_LOCAL_DOMAIN;
  const [domainDraft, setDomainDraft] = useState(localDomain);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [shownDomain, setShownDomain] = useState(localDomain);
  if (shownDomain !== localDomain) {
    // Another project was opened, or the build was loaded again.
    setShownDomain(localDomain);
    setDomainDraft(localDomain);
  }

  const storedTimezone = useBuilderStore(state => state.buildSettings.timezone) ?? '';
  const [timezoneDraft, setTimezoneDraft] = useState(storedTimezone);
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [shownTimezone, setShownTimezone] = useState(storedTimezone);
  if (shownTimezone !== storedTimezone) {
    setShownTimezone(storedTimezone);
    setTimezoneDraft(storedTimezone);
  }
  const [deployHostId, setDeployHostId] = useState<string | null>(null);

  const {
    activeTab,
    labName,
    showSettings,
    builds,
    selectedBuildId,
    loadingBuild,
    configBundle,
    loadingCompose,
  } = state;

  // Load config bundle from backend
  const loadConfigBundle = async (id: string) => {
    dispatch({ loadingCompose: true });
    try {
      const res = await buildApi.generateConfig(id);
      dispatch({ configBundle: res });
    } catch (err) {
      console.error('Failed to generate compose', err);
      dispatch({ configBundle: null });
    } finally {
      dispatch({ loadingCompose: false });
    }
  };

  const downloadCompleteBundle = async () => {
    if (!selectedBuildId) {
      toast.error('Select a project first.');
      return;
    }
    setDownloadingBundle(true);
    try {
      const { blob, filename } = await buildApi.downloadExportBundle(selectedBuildId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success('Complete export bundle downloaded.');
    } catch (error) {
      console.error('Complete export failed', error);
      toast.error('Could not generate the complete export bundle.');
    } finally {
      setDownloadingBundle(false);
    }
  };

  const commitDomain = async () => {
    const next = domainDraft.trim().toLowerCase();
    if (!selectedBuildId || next === localDomain) {
      setDomainDraft(localDomain);
      return;
    }
    const store = useBuilderStore.getState();
    const before = store.buildSettings.local_domain;
    setDomainError(null);
    store.setLocalDomain(next);
    try {
      await useBuilderStore.getState().reassignAllIPs();
      await loadConfigBundle(selectedBuildId);
    } catch (error) {
      // Refused: the build keeps the domain it had.
      setDomainDraft(restoreSetting('local_domain', before, error) ?? '');
      setDomainError(
        error instanceof ApiError && error.status === 422
          ? error.message
          : 'The domain could not be saved.',
      );
    }
  };

  const commitTimezone = async () => {
    const next = timezoneDraft.trim();
    if (!selectedBuildId || next === storedTimezone) {
      setTimezoneDraft(storedTimezone);
      return;
    }
    const store = useBuilderStore.getState();
    const before = store.buildSettings.timezone;
    setTimezoneError(null);
    store.setTimezone(next);
    try {
      await useBuilderStore.getState().reassignAllIPs();
      await loadConfigBundle(selectedBuildId);
    } catch (error) {
      // Refused: the build keeps the time zone it had.
      setTimezoneDraft(restoreSetting('timezone', before, error) ?? '');
      setTimezoneError(
        error instanceof ApiError && error.status === 422
          ? error.message
          : 'The time zone could not be saved.',
      );
    }
  };

  // Opens a project here. It goes through the store's queue, so a save that is
  // still on its way from the builder lands before the configs are generated.
  const handleSelectBuild = async (id: string, announce = true) => {
    if (!id) return;
    dispatch({ loadingBuild: true, selectedBuildId: id });
    try {
      await openBuild(id);
      const name = useBuilderStore.getState().projectName;
      dispatch({ labName: name.toLowerCase().replace(/[^a-z0-9]/g, '-') });
      if (announce) toast.success(`Loaded project: ${name}`);
      await loadConfigBundle(id);
    } catch (e) {
      console.error('[ConfigGen] Failed to load build', e);
      toast.error('Failed to load project - it may have been deleted');
      clearCurrentBuild();
      dispatch({ selectedBuildId: '', configBundle: null });
    } finally {
      dispatch({ loadingBuild: false });
    }
  };

  // The page follows the project that is open. It never opens one by itself:
  // which project is "current" is the user's choice.
  const followOpenProject = useEffectEvent((list: Build[]) => {
    dispatch({ builds: list.map(b => ({ id: b.id, name: b.name })) });
    const current = useBuilderStore.getState().currentBuildId;
    if (current && list.some(build => build.id === current)) {
      void handleSelectBuild(current, false);
    } else if (current) {
      // It was deleted elsewhere.
      clearCurrentBuild();
    }
  });
  useEffect(() => {
    buildApi
      .list()
      .then(list => followOpenProject(list))
      .catch(err => console.error('Failed to list builds', err));
  }, []);

  // The machines and containers that run on the hardware: VMs, LXC and Docker
  // containers. Game servers are counted with the game files; what runs on a
  // router is a package of the router, not a guest.
  const guestCount = useMemo(
    () =>
      hardwareNodes.reduce(
        (count, node) =>
          node.type === 'router'
            ? count
            : count +
              (node.vms ?? []).filter(
                vm =>
                  !vm.details?.game &&
                  (vm.type === 'container' || vm.type === 'vm' || vm.type === 'lxc'),
              ).length,
        0,
      ),
    [hardwareNodes],
  );

  const hasContent = guestCount > 0 || hardwareNodes.length > 0;

  const networkFiles = configBundle?.network ?? [];
  const deployments = configBundle?.deployment ?? [];
  const deployment = deployments.find(d => d.host_id === deployHostId) ?? deployments[0];

  /** The host's file, followed by what was left out and why, as comment lines. */
  function deploymentContent(text: string): string {
    if (!deployment) return '# No container with a known image is planned yet.';
    const notes = [...(deployment.skipped ?? []), ...(deployment.warnings ?? [])];
    if (notes.length === 0) return text;
    return `${text.replace(/\n*$/, '\n')}\n${notes.map(note => `# ${note}`).join('\n')}\n`;
  }

  function getContent(id: FileId): string {
    if (loadingCompose) return '# Generating from backend...';

    switch (id) {
      case 'docker-compose':
        return deploymentContent(deployment?.compose ?? '');
      case 'env':
        return deploymentContent(deployment?.env ?? '');
      case 'ansible-inventory':
        return configBundle?.ansible_inventory || '# No hardware added.';
      case 'ansible-playbook':
        return configBundle?.ansible_playbook ?? '';
      case 'nginx':
        return configBundle?.nginx || '# Nginx not required.';
      case 'traefik':
        return configBundle?.traefik ?? '';
      case 'ip-plan':
        return generateIpPlan(hardwareNodes);
      case 'game-servers':
        return gameServersContent(configBundle?.game_compose ?? undefined);
      case 'provisioning':
        return (
          configBundle?.provisioning?.find(entry => entry.path === 'provisioning/proxmox/main.tf')
            ?.content ??
          '# No Proxmox host with virtual machines or containers is planned. Mark a host as a hypervisor or import it from Proxmox.'
        );
      case 'backups': {
        const files = configBundle?.backups ?? [];
        if (files.length === 0) {
          return '# No backup job is planned yet: add one under Backups in the project menu.';
        }
        return files
          .map(file => `# ==== ${file.path} ====\n${file.content.replace(/\n*$/, '\n')}`)
          .join('\n');
      }
    }
    const monitoring = monitoringFiles.find(entry => entry.id === id);
    if (monitoring) return monitoring.file.content;
    return networkFiles.find(entry => `net-${entry.target}` === id)?.content ?? '';
  }

  const monitoringFiles = MONITORING_TABS.flatMap(tab => {
    const file = configBundle?.monitoring?.find(entry => entry.path === tab.path);
    return file ? [{ id: tab.id, file }] : [];
  });

  // The files by what they are for. The game servers appear only for builds
  // that have some.
  const deployFolder = deployment ? `deployment/${deployment.folder}/` : '';
  const groups: FileGroup[] = [
    {
      label: 'Deploy',
      files: [
        { id: 'docker-compose', label: 'Docker Compose', path: `${deployFolder}docker-compose.yml` },
        { id: 'env', label: '.env', path: `${deployFolder}.env.example` },
        { id: 'ansible-inventory', label: 'Ansible inventory', path: 'automation/ansible-inventory.ini' },
        { id: 'ansible-playbook', label: 'Ansible playbook', path: 'automation/playbook.yml' },
        { id: 'provisioning', label: 'OpenTofu', path: 'provisioning/proxmox/main.tf' },
        ...((configBundle?.game_compose?.length ?? 0) > 0
          ? [{ id: 'game-servers' as const, label: 'Game servers', path: 'gaming/', download: 'game-servers.yml' }]
          : []),
      ],
    },
    {
      label: 'Network',
      files: [
        { id: 'ip-plan', label: 'IP address plan', path: 'ip-plan.txt' },
        ...networkFiles.map(file => ({
          id: `net-${file.target}` as const,
          label: file.title,
          path: file.path,
        })),
      ],
    },
    {
      label: 'Web',
      files: [
        { id: 'nginx', label: 'nginx', path: 'proxy/nginx.conf' },
        { id: 'traefik', label: 'Traefik labels', path: 'proxy/traefik-labels.yml' },
      ],
    },
    ...(monitoringFiles.length > 0
      ? [
          {
            label: 'Monitoring',
            files: monitoringFiles.map(({ id, file }) => ({ id, label: file.title, path: file.path })),
          },
        ]
      : []),
    {
      label: 'Backups',
      files: [{ id: 'backups', label: 'Backup jobs', path: 'backup/', download: 'backups.txt' }],
    },
  ];
  const files = groups.flatMap(group => group.files);
  const shown = files.find(file => file.id === activeTab) ?? files[0];
  const showsHostFile = shown.id === 'docker-compose' || shown.id === 'env';

  return (
    <Page className="space-y-6">
      <PageHeader
        title="Config Generator"
        lede="Deployment files written from your design on the canvas."
        actions={
          <>
            {loadingBuild && <span className="text-sm text-muted-foreground">Loading&hellip;</span>}
            <select
              aria-label="Project"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:w-56"
              value={selectedBuildId}
              onChange={e => handleSelectBuild(e.target.value)}
            >
              <option value="" disabled>
                Select a project
              </option>
              {builds.map(b => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <Button
              onClick={downloadCompleteBundle}
              disabled={!selectedBuildId || downloadingBundle}
            >
              {downloadingBundle ? 'Building bundle...' : 'Download the complete bundle'}
            </Button>
          </>
        }
      />

      {/* Empty states */}
      {!selectedBuildId && (
        <div className="app-empty-state px-6 py-10">
          <h2 className="font-semibold">Choose a project</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {builds.length > 0
              ? 'Pick a project above to generate its configs.'
              : 'Create a project first, then come back here to generate its configs.'}
          </p>
          {builds.length === 0 && (
            <Button variant="outline" className="mt-4" asChild>
              <Link to="/">Go to Projects</Link>
            </Button>
          )}
        </div>
      )}
      {selectedBuildId && !hasContent && !loadingBuild && (
        <div className="app-empty-state px-6 py-10">
          <h2 className="font-semibold">No lab design yet</h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Add services and hardware on the canvas, then come back here to generate configs.
          </p>
          <Button variant="outline" className="mt-4" asChild>
            <Link to={`/builder/${selectedBuildId}`}>Open the canvas</Link>
          </Button>
        </div>
      )}

      {hasContent && (
        <>
          <StatsBar servicesCount={guestCount} hardwareNodesCount={hardwareNodes.length} />

          <SettingsPanel
            showSettings={showSettings}
            labName={labName}
            domain={domainDraft}
            domainError={domainError}
            onToggle={() => dispatch({ showSettings: !showSettings })}
            onLabNameChange={value => dispatch({ labName: value })}
            onDomainChange={value => {
              setDomainDraft(value);
              setDomainError(null);
            }}
            onDomainCommit={() => void commitDomain()}
            timezone={timezoneDraft}
            timezoneError={timezoneError}
            onTimezoneChange={value => {
              setTimezoneDraft(value);
              setTimezoneError(null);
            }}
            onTimezoneCommit={() => void commitTimezone()}
          />

          <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
            {/* The files: a rail on a wide screen, a select on a narrow one. */}
            <nav aria-label="Files" className="hidden space-y-5 lg:sticky lg:top-6 lg:block lg:self-start">
              {groups.map(group => (
                <div key={group.label}>
                  <h2 className="px-2.5 pb-1 text-xs text-muted-foreground">{group.label}</h2>
                  <ul className="grid gap-0.5">
                    {group.files.map(file => {
                      const selected = file.id === shown.id;
                      return (
                        <li key={file.id}>
                          <button
                            type="button"
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => dispatch({ activeTab: file.id })}
                            className={cn(
                              'w-full rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                              selected
                                ? 'bg-muted font-medium text-foreground'
                                : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                            )}
                          >
                            {file.label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>

            <div className="min-w-0 space-y-3">
              <div className="grid gap-3 text-sm sm:flex sm:flex-wrap sm:items-center sm:gap-x-6">
                <div className="flex min-w-0 items-center gap-2 lg:hidden">
                  <label htmlFor="config-file" className="w-9 text-muted-foreground sm:w-auto">
                    File
                  </label>
                  <select
                    id="config-file"
                    className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:flex-none"
                    value={shown.id}
                    onChange={e => dispatch({ activeTab: e.target.value as FileId })}
                  >
                    {groups.map(group => (
                      <optgroup key={group.label} label={group.label}>
                        {group.files.map(file => (
                          <option key={file.id} value={file.id}>
                            {file.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                {showsHostFile && deployments.length > 0 && (
                  <div className="flex min-w-0 items-center gap-2">
                    <label htmlFor="deploy-host" className="w-9 text-muted-foreground sm:w-auto">
                      Host
                    </label>
                    <select
                      id="deploy-host"
                      className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:flex-none"
                      value={deployment?.host_id ?? ''}
                      onChange={e => setDeployHostId(e.target.value)}
                    >
                      {deployments.map(d => (
                        <option key={d.host_id} value={d.host_id}>
                          {d.host} ({plural(d.services, 'container')})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <CodeBlock
                content={getContent(shown.id)}
                path={shown.path}
                filename={shown.download ?? shown.path.split('/').pop() ?? shown.path}
              />
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
