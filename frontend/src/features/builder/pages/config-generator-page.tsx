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
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';

type Tab =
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

type TabMeta = { id: Tab; label: string; ext: string };

/** The DNS domain the server uses when the build names none. */
const DEFAULT_LOCAL_DOMAIN = 'home.arpa';

const TABS: TabMeta[] = [
  { id: 'docker-compose', label: 'Docker Compose', ext: 'docker-compose.yml' },
  { id: 'env', label: '.env', ext: '.env' },
  { id: 'ansible-inventory', label: 'Ansible Inventory', ext: 'inventory.ini' },
  { id: 'ansible-playbook', label: 'Ansible Playbook', ext: 'playbook.yml' },
  { id: 'nginx', label: 'Nginx Config', ext: 'nginx.conf' },
  { id: 'traefik', label: 'Traefik Labels', ext: 'traefik-labels.yml' },
  { id: 'ip-plan', label: 'IP Address Plan', ext: 'ip-plan.txt' },
  { id: 'game-servers', label: 'Game Servers', ext: 'game-servers.yml' },
];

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
function CodeBlock({ content, filename }: { content: string; filename: string }) {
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
      <div className="flex items-center justify-between border-b px-4 py-1.5">
        <span className="font-mono text-xs text-muted-foreground">{filename}</span>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={download}>
            Download
          </Button>
        </div>
      </div>
      <pre className="max-h-125 overflow-auto bg-muted/50 p-4 font-mono text-xs leading-relaxed text-foreground">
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
                  Lab Name
                </label>
                <Input
                  id="lab-name"
                  value={labName}
                  onChange={e => onLabNameChange(e.target.value)}
                  placeholder="my-homelab"
                  className="h-8 text-sm"
                />
                <p className="text-xs text-muted-foreground mt-1">Used for export filename</p>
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
  activeTab: Tab;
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

  // The web services placed on the canvas. Game servers are not web apps:
  // they have their own tab and no proxy labels. What runs on a router is a
  // package of the router, not a container.
  const allServices = useMemo(
    () =>
      hardwareNodes.flatMap(node =>
        node.type === 'router'
          ? []
          : (node.vms ?? []).filter(
              vm => !vm.details?.game && (vm.type === 'container' || vm.type === 'vm'),
            ),
      ),
    [hardwareNodes],
  );

  const hasContent = allServices.length > 0 || hardwareNodes.length > 0;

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

  function getContent(tab: Tab): string {
    const fallbacks = {
      'ansible-inventory': '# No hardware added.',
      nginx: '# Nginx not required.',
    };

    if (loadingCompose) return '# Generating from backend...';

    switch (tab) {
      case 'docker-compose':
        return deploymentContent(deployment?.compose ?? '');
      case 'env':
        return deploymentContent(deployment?.env ?? '');
      case 'ansible-inventory':
        return configBundle?.ansible_inventory || fallbacks['ansible-inventory'];
      case 'ansible-playbook':
        return configBundle?.ansible_playbook ?? '';
      case 'nginx':
        return configBundle?.nginx || fallbacks['nginx'];
      case 'traefik':
        return configBundle?.traefik ?? '';
      case 'ip-plan':
        return generateIpPlan(hardwareNodes);
      case 'game-servers':
        return gameServersContent(configBundle?.game_compose ?? undefined);
    }
    if (tab === 'provisioning') {
      return (
        configBundle?.provisioning?.find(entry => entry.path === 'provisioning/proxmox/main.tf')
          ?.content ??
        '# No Proxmox host with virtual machines or containers is planned. Mark a host as a hypervisor or import it from Proxmox.'
      );
    }
    if (tab === 'backups') {
      const files = configBundle?.backups ?? [];
      if (files.length === 0) {
        return '# No backup job is planned yet: add one under Backups in the project menu.';
      }
      return files.map(file => `# ==== ${file.path} ====\n${file.content.replace(/\n*$/, '\n')}`).join('\n');
    }
    const monitoring = monitoringTabs.find(entry => entry.id === tab);
    if (monitoring) return monitoring.file.content;
    const file = networkFiles.find(entry => `net-${entry.target}` === tab);
    return file?.content ?? '';
  }

  const monitoringFiles = configBundle?.monitoring ?? [];
  const monitoringTabs = MONITORING_TABS.flatMap(tab => {
    const file = monitoringFiles.find(entry => entry.path === tab.path);
    return file ? [{ id: tab.id, file }] : [];
  });

  // The game server tab only appears for builds that have game servers.
  const hasGameServers = (configBundle?.game_compose?.length ?? 0) > 0;
  const tabs: TabMeta[] = [
    ...TABS.filter(tab => tab.id !== 'game-servers' || hasGameServers),
    ...networkFiles.map(file => ({
      id: `net-${file.target}` as Tab,
      label: file.title,
      ext: file.path.split('/').pop() || file.path,
    })),
    ...monitoringTabs.map(({ id, file }) => ({
      id,
      label: file.title,
      ext: file.path.split('/').pop() || file.path,
    })),
    { id: 'provisioning', label: 'OpenTofu', ext: 'main.tf' },
    { id: 'backups', label: 'Backups', ext: 'backups.txt' },
  ];
  const activeTabMeta = tabs.find(t => t.id === activeTab) ?? tabs[0];
  const content = getContent(activeTabMeta.id);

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
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:w-56 sm:flex-none"
              value={selectedBuildId}
              onChange={e => handleSelectBuild(e.target.value)}
            >
              <option value="" disabled>
                Select Project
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
          {/* Stats bar */}
          <StatsBar servicesCount={allServices.length} hardwareNodesCount={hardwareNodes.length} />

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

          {/* IP Zone Legend removed */}

          {/* The files, one tab each */}
          <div
            className="flex gap-x-6 overflow-x-auto border-b text-sm"
            role="tablist"
            aria-label="Files"
          >
            {tabs.map(tab => {
              const selected = activeTabMeta.id === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => dispatch({ activeTab: tab.id })}
                  className={`-mb-px shrink-0 whitespace-nowrap border-b-2 pb-2.5 transition-colors hover:cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                    selected
                      ? 'border-foreground font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {(activeTabMeta.id === 'docker-compose' || activeTabMeta.id === 'env') &&
            deployments.length > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <label htmlFor="deploy-host" className="text-muted-foreground">
                  Host
                </label>
                <select
                  id="deploy-host"
                  className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  value={deployment?.host_id ?? ''}
                  onChange={e => setDeployHostId(e.target.value)}
                >
                  {deployments.map(d => (
                    <option key={d.host_id} value={d.host_id}>
                      {d.host} ({d.services} containers)
                    </option>
                  ))}
                </select>
              </div>
            )}

          {/* Code block */}
          <CodeBlock content={content} filename={activeTabMeta.ext} />

          {/* Download all */}
          <div className="flex items-center justify-between border-t pt-4 flex-wrap gap-3">
            <p className="text-sm text-muted-foreground">
              Download all configs as individual files, or export the full lab design as JSON.
            </p>
            <div className="flex flex-wrap gap-2">
              {tabs.map(tab => (
                <Button
                  key={tab.id}
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => {
                    const c = getContent(tab.id);
                    const blob = new Blob([c], { type: 'text/plain' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = tab.ext;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  {tab.ext}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
