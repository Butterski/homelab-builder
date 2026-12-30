import { useEffect } from 'react';
import { toast } from 'sonner';
import { useBuilderStore } from '../../store/builder-store';
import { useRackView } from '../../store/rack-view';

/**
 * The rack the view opens on without being told which: the selected rack, the
 * rack of the selected device or accessory, else the build's only rack.
 * Null with the reason when there is none to pick.
 */
export function rackToOpen(): { rackId: string } | { reason: string } {
  const state = useBuilderStore.getState();
  if (state.selectedRackItem) return { rackId: state.selectedRackItem.rackId };
  const selected = state.selectedNodeId ? state.hardwareNodes.find(node => node.id === state.selectedNodeId) : undefined;
  if (selected?.type === 'rack') return { rackId: selected.id };
  if (selected?.parent_id && state.hardwareNodes.some(node => node.id === selected.parent_id && node.type === 'rack')) {
    return { rackId: selected.parent_id };
  }
  const racks = state.hardwareNodes.filter(node => node.type === 'rack');
  if (racks.length === 1) return { rackId: racks[0].id };
  return { reason: racks.length === 0 ? 'This project has no rack yet.' : 'Select a rack to open it in the rack view.' };
}

/**
 * R, on the canvas or in the rack view, opens the rack view on the selected (or
 * only) rack, and closes it again. Not while typing, not in a dialog or a menu,
 * and not with a modifier: the browser keeps its own shortcuts.
 */
export function useRackViewShortcut() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'r' && event.key !== 'R') return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="dialog"], [role="alertdialog"], [role="menu"]')
      ) {
        return;
      }
      event.preventDefault();
      if (useBuilderStore.getState().buildStatus !== 'ready') return;
      const view = useRackView.getState();
      if (view.rackId) {
        view.close();
        return;
      }
      const pick = rackToOpen();
      if ('rackId' in pick) view.open(pick.rackId);
      else toast.info(pick.reason);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
