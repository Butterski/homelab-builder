import { useEffect } from 'react';
import { useAddressPlanPanel } from '../../address-plan/store/address-plan-panel';
import { useHistoryPanel } from '../../versions/store/history-panel';
import { useTrafficPanel } from '../../traffic/store/traffic-panel';
import { useTableViewPanel } from '../../table-view/store/table-view-panel';
import { useBackupsPanel } from '../../backups/store/backups-panel';
import { usePasteImportPanel } from '../../imports/store/paste-import-panel';
import { useRackView } from '../store/rack-view';

/**
 * Closes the builder's dialogs when the builder unmounts (leaving it, or
 * switching builds), so none opens again over another build. Here and not in
 * the dialogs: a dialog mounted only while open would close itself at once
 * under StrictMode's second run of its effects.
 */
export function useCloseDialogsOnLeave() {
  useEffect(
    () => () => {
      useAddressPlanPanel.getState().setOpen(false);
      useHistoryPanel.getState().setOpen(false);
      useTrafficPanel.getState().setOpen(false);
      useTableViewPanel.getState().setOpen(false);
      useBackupsPanel.getState().setOpen(false);
      usePasteImportPanel.getState().setOpen(false);
      useRackView.getState().close();
    },
    [],
  );
}
