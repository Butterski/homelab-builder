/**
 * Whether a key pressed on this target is for the canvas shortcuts: not typed
 * into a field, and not pressed inside a dialog (the table view, a panel),
 * whose keys are its own. Delete in a table cell must not remove the device
 * selected on the canvas.
 */
export function isCanvasKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  return !target.closest('[role="dialog"], [role="alertdialog"]');
}
