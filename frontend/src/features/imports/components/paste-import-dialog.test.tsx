import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../api/paste-import', () => ({ importPaste: vi.fn() }));

import { useBuilderStore } from '@/features/builder/store/builder-store';
import { importPaste } from '../api/paste-import';
import { usePasteImportPanel } from '../store/paste-import-panel';
import { PasteImportDialog } from './paste-import-dialog';
import { Toaster } from 'sonner';

describe('PasteImportDialog', () => {
  beforeEach(() => {
    vi.mocked(importPaste).mockReset();
    useBuilderStore.setState({ currentBuildId: 'build-1', buildStatus: 'ready', proposalPreview: null, hardwareNodes: [] });
    usePasteImportPanel.setState({ open: true });
  });

  it('submits the paste and hands the proposal to the canvas', async () => {
    vi.mocked(importPaste).mockResolvedValue({ outcome: 'proposal', proposal_id: 'p-1', summary: 'Import from an nmap scan: 2 devices', notes: [] });
    const onProposal = vi.fn();
    render(<PasteImportDialog onProposal={onProposal} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Scan output (XML)' }));
    await user.paste('<nmaprun></nmaprun>');
    await user.click(screen.getByRole('button', { name: 'Create a proposal' }));

    await waitFor(() => expect(onProposal).toHaveBeenCalledWith('p-1'));
    expect(importPaste).toHaveBeenCalledWith('build-1', { format: 'nmap', text: '<nmaprun></nmaprun>' });
    expect(usePasteImportPanel.getState().open).toBe(false);
  });

  it('lists each note of the toast on a line of its own', async () => {
    vi.mocked(importPaste).mockResolvedValue({
      outcome: 'proposal',
      proposal_id: 'p-2',
      summary: 'Import from an nmap scan: 2 devices',
      notes: ['192.168.1.5: already in the plan as NAS', '192.168.1.9: already in the plan as Pi'],
    });
    render(
      <>
        <Toaster />
        <PasteImportDialog onProposal={vi.fn()} />
      </>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Scan output (XML)' }));
    await user.paste('<nmaprun></nmaprun>');
    await user.click(screen.getByRole('button', { name: 'Create a proposal' }));

    const first = await screen.findByText('192.168.1.5: already in the plan as NAS');
    const second = screen.getByText('192.168.1.9: already in the plan as Pi');
    expect(first).not.toBe(second);
    expect(first.parentElement).toBe(second.parentElement);
  });

  it('shows a refused paste as an alert', async () => {
    vi.mocked(importPaste).mockRejectedValue(new Error('This is not the XML output of nmap -oX'));
    const onProposal = vi.fn();
    render(<PasteImportDialog onProposal={onProposal} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Scan output (XML)' }));
    await user.paste('hello');
    await user.click(screen.getByRole('button', { name: 'Create a proposal' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This is not the XML output of nmap -oX.');
    expect(onProposal).not.toHaveBeenCalled();
  });
});
