import { toast } from 'sonner';
import { useBuilderStore } from '../store/builder-store';
import { LAYOUT_STYLES, type LayoutStyle } from './layout';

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
 * Arranges the open canvas and says what happened. Works from anywhere (the
 * toolbar, the command palette): the positions are written in the store, the
 * canvas animates on its own.
 */
export async function polishCanvas(style: LayoutStyle = lastPolishStyle()): Promise<void> {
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
  // Counting crossings takes the cable router, which the canvas has loaded and other pages do not need.
  const { describeCables } = await import('./cables/describe');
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
