import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Edge } from '@xyflow/react';
import { useBuilderStore } from '../store/builder-store';
import { AdvancedHeaderButtons, HiddenSettingsNotice } from './canvas-header-actions';
import { withPowerCablesHidden } from '../lib/simple-mode';

const POWER: Edge = { id: 'p', source: 'ups', target: 'nas', sourceHandle: 'pwr-out-0', targetHandle: 'pwr-in-0' };
const LAN: Edge = { id: 'l', source: 'sw', target: 'nas', sourceHandle: 'eth0', targetHandle: 'target-0' };

afterEach(() => {
  useBuilderStore.setState({ simpleMode: false, edges: [], hardwareNodes: [], buildSettings: {} });
});

describe('simple mode on the canvas header', () => {
  it('leaves out Addresses, Traffic and Table', () => {
    useBuilderStore.setState({ simpleMode: true });
    render(<AdvancedHeaderButtons />);
    expect(screen.queryByRole('button', { name: /Addresses/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Traffic/ })).not.toBeInTheDocument();
  });

  it('shows Addresses in the full interface', () => {
    render(<AdvancedHeaderButtons />);
    expect(screen.getByRole('button', { name: /Addresses/ })).toBeInTheDocument();
  });

  it('says that settings are hidden when the build has a power cable', async () => {
    const onShowAll = vi.fn();
    useBuilderStore.setState({ simpleMode: true, edges: [LAN, POWER] });
    render(<HiddenSettingsNotice onShowAll={onShowAll} />);
    expect(screen.getByRole('status')).toHaveTextContent('Some settings are hidden.');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(onShowAll).toHaveBeenCalled();
  });

  it('shows no notice for a build without hidden features', () => {
    useBuilderStore.setState({ simpleMode: true, edges: [LAN] });
    render(<HiddenSettingsNotice onShowAll={vi.fn()} />);
    expect(screen.queryByText(/Some settings are hidden/)).not.toBeInTheDocument();
  });

  it('hides power cables and keeps every copy while nothing changes', () => {
    const edges = [LAN, POWER];
    const first = withPowerCablesHidden(edges);
    expect(first[0]).toBe(LAN);
    expect(first[1].hidden).toBe(true);
    expect(withPowerCablesHidden([...edges])[1]).toBe(first[1]);
    expect(withPowerCablesHidden([LAN])).toEqual([LAN]);
  });
});
