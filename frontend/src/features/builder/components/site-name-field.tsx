import { memo, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { useBuilderStore } from '../store/builder-store';
import { computeSites } from '../lib/sites';
import { FIELD_LABEL } from './panel-styles';

/** The name of a site, set on its anchor; shown only when the build has two or more sites. */
export const SiteNameField = memo(function SiteNameField({ nodeId }: { nodeId: string }) {
  const { hardwareNodes, edges, updateHardware } = useBuilderStore(
    useShallow(state => ({
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      updateHardware: state.updateHardware,
    })),
  );
  const sites = useMemo(() => computeSites(hardwareNodes, edges), [hardwareNodes, edges]);
  const site = sites.length >= 2 ? sites.find(candidate => candidate.anchorId === nodeId) : undefined;
  const stored = hardwareNodes.find(node => node.id === nodeId)?.details?.site_name ?? '';
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);

  if (!site) return null;

  const commit = () => {
    const next = draft.trim().slice(0, 40);
    const current = useBuilderStore.getState().hardwareNodes.find(node => node.id === nodeId);
    if (!current || next === (current.details?.site_name ?? '')) return;
    const details = { ...current.details };
    if (next) details.site_name = next;
    else delete details.site_name;
    updateHardware(current.id, { details });
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="site-name" className={FIELD_LABEL}>
        Site name
      </Label>
      <Input
        id="site-name"
        value={draft}
        maxLength={40}
        placeholder={site.name}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
        }}
      />
    </div>
  );
});
