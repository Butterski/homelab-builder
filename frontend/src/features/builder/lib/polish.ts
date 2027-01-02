import { toast } from 'sonner';
import { plural } from '../../../lib/format';
import { useBuilderStore } from '../store/builder-store';
import { laneCrossings } from './cables/measure';
import { LAYOUT_STYLES, type CableMode, type LayoutMetrics, type LayoutStyle } from './layout';
import type { LayoutGraph } from './layout/types';

const STYLE_KEY = 'hlb-polish-style';

/** The style the Polish button applies: the one used last on this browser. */
export function lastPolishStyle(): LayoutStyle {
  try {
    const stored = localStorage.getItem(STYLE_KEY);
    if (LAYOUT_STYLES.some(style => style.id === stored)) return stored as LayoutStyle;
  } catch {
    // Storage can be unavailable (private mode); the default is fine then.
  }
  return 'hierarchy';
}

function rememberPolishStyle(style: LayoutStyle): void {
  try {
    localStorage.setItem(STYLE_KEY, style);
  } catch {
    // See above.
  }
}

/**
 * What an arranged canvas looks like, in a few words: "No crossings", "3
 * crossings, 1 cable over a card". Empty with tags, where no cable is drawn.
 */
export function describeCables(graph: LayoutGraph, metrics: LayoutMetrics, cables: CableMode): string {
  if (cables === 'tags') return '';
  // Lanes are kept clear of every card, and cross elsewhere than direct cables do.
  const crossings = cables === 'lanes' ? laneCrossings(graph) : metrics.treeCrossings + metrics.otherCrossings;
  const hits = cables === 'lanes' ? 0 : metrics.treeCableHits + metrics.otherCableHits;
  const parts = [crossings === 0 ? 'No crossings' : plural(crossings, 'crossing')];
  if (hits > 0) parts.push(plural(hits, 'cable over a card', 'cables over a card'));
  return parts.join(', ');
}

/**
 * Arranges the open canvas and says what happened. Works from anywhere (the
 * toolbar, the command palette): the positions are written in the store, the
 * canvas animates on its own.
 */
export function polishCanvas(style: LayoutStyle = lastPolishStyle()): void {
  const store = useBuilderStore.getState();
  if (store.proposalPreview) {
    toast.info('Finish reviewing the proposal before polishing the layout.');
    return;
  }
  const result = store.polishLayout(style);
  if (!result) {
    toast.error('Open a project before polishing its layout.');
    return;
  }
  rememberPolishStyle(style);
  if (result.positions.length === 0) {
    toast.info('Add hardware before polishing the layout.');
    return;
  }

  const label = LAYOUT_STYLES.find(entry => entry.id === style)?.label ?? style;
  const description = describeCables(result.arranged, result.metrics, store.edgePreferences.cables) || undefined;
  if (result.moved === 0) {
    toast.success(`Already tidy (${label})`, { description });
    return;
  }
  toast.success(`Layout polished: ${label}`, {
    description,
    action: { label: 'Undo', onClick: () => useBuilderStore.getState().undo() },
  });
}
