import { useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { useAddressPlan } from '@/features/address-plan/api/address-plan';
import { CELL_EDITOR_ATTRIBUTE, useTableViewPanel } from '../store/table-view-panel';
import { TableViewBody } from './table-view-body';

function TableViewContent() {
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  const reviewing = useBuilderStore(state => state.proposalPreview !== null);
  const unsaved = useBuilderStore(state => state.hasUnsavedChanges());
  const { isLoading, isError, data } = useAddressPlan();
  // A review never touches the live build, and a build that is not loaded is not saved.
  const locked = reviewing || !ready;

  return (
    <>
      <DialogHeader className="border-b px-6 py-4">
        <DialogTitle>Table view</DialogTitle>
        <DialogDescription>
          Every device, interface, cable and guest of the project in rows. Edits are saved with the
          build.
        </DialogDescription>
        {reviewing && (
          <p className="text-sm text-muted-foreground">
            A proposal or a comparison of versions is on the canvas. Close it to edit the tables.
          </p>
        )}
        {!ready && (
          <p className="text-sm text-muted-foreground">
            The build is not loaded yet. Its devices show once it is.
          </p>
        )}
        {ready && unsaved && (
          <p className="text-sm text-muted-foreground">
            Saving your changes. Networks and addresses update when they are saved.
          </p>
        )}
        {ready && isLoading && !data && (
          <p className="text-sm text-muted-foreground">Reading the address plan...</p>
        )}
        {ready && isError && !data && (
          <p className="text-sm text-destructive">
            The address plan could not be loaded, so networks are not shown. Save the build and
            open the table again.
          </p>
        )}
      </DialogHeader>
      <TableViewBody locked={locked} />
    </>
  );
}

/**
 * The devices, interfaces, cables and guests of the open build as tables over
 * the canvas. The canvas stays mounted behind it, so the autosave keeps running.
 */
export function TableViewPanel() {
  const open = useTableViewPanel(state => state.open);
  const setOpen = useTableViewPanel(state => state.setOpen);

  // Leaving the builder closes it, so it does not open again with another build.
  useEffect(() => () => setOpen(false), [setOpen]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="flex h-[90vh] max-w-[96vw] flex-col gap-0 p-0"
        onEscapeKeyDown={event => {
          // Escape in a cell editor puts the cell's value back; the table stays open.
          if (event.target instanceof Element && event.target.closest(`[${CELL_EDITOR_ATTRIBUTE}]`)) {
            event.preventDefault();
          }
        }}
      >
        {open && <TableViewContent />}
      </DialogContent>
    </Dialog>
  );
}
