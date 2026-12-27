import { expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAddressPlanPanel } from '../../address-plan/store/address-plan-panel';
import { useHistoryPanel } from '../../versions/store/history-panel';
import { useTrafficPanel } from '../../traffic/store/traffic-panel';
import { useTableViewPanel } from '../../table-view/store/table-view-panel';
import { useBackupsPanel } from '../../backups/store/backups-panel';
import { usePasteImportPanel } from '../../imports/store/paste-import-panel';
import { useCloseDialogsOnLeave } from './use-close-dialogs-on-leave';

const panels = [useAddressPlanPanel, useHistoryPanel, useTrafficPanel, useTableViewPanel, useBackupsPanel, usePasteImportPanel];

it('closes a dialog left open when the builder unmounts, and not before', () => {
  const { unmount } = renderHook(() => useCloseDialogsOnLeave());
  for (const panel of panels) panel.getState().setOpen(true);
  expect(panels.every(panel => panel.getState().open)).toBe(true);

  unmount();
  expect(panels.map(panel => panel.getState().open)).toEqual(panels.map(() => false));
});
