import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrandIcon } from './brand-icon';
import { IconPicker } from './icon-picker';

function ControlledPicker() {
  const [value, setValue] = useState<string | undefined>('proxmox');
  return (
    <IconPicker
      value={value}
      onChange={setValue}
    />
  );
}

describe('BrandIcon', () => {
  it('renders a known brand with an accessible name and same-origin artwork', () => {
    render(<BrandIcon icon="docker" fallback={<span>Generic device</span>} />);
    expect(screen.getByRole('img', { name: 'Docker' })).toHaveAttribute('src', '/brand-icons/docker.svg');
    expect(screen.queryByText('Generic device')).not.toBeInTheDocument();
  });

  it.each(['unknown-brand', '__proto__', 'https://example.com/logo.svg', '<svg onload="alert(1)"/>', { id: 'docker' }])(
    'preserves the caller fallback for unrecognized input: %j',
    icon => {
      render(<BrandIcon icon={icon} fallback={<span>Generic device</span>} />);
      expect(screen.getByText('Generic device')).toBeInTheDocument();
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
    },
  );
});

describe('IconPicker', () => {
  // Label, placeholder and text queries: role queries over the open picker
  // compute the accessible name of every icon button and time out under a full run.
  it('searches, selects a brand, shows the selection on reopening and resets to default', async () => {
    const user = userEvent.setup();
    render(<ControlledPicker />);

    await user.click(screen.getByLabelText('Icon'));
    expect(screen.getByText('Choose an icon')).toBeInTheDocument();
    expect(screen.getByLabelText('Proxmox')).toHaveAttribute('aria-pressed', 'true');
    await user.type(screen.getByPlaceholderText('Search icons'), 'docker');
    await user.click(screen.getByLabelText('Docker'));
    expect(screen.queryByText('Choose an icon')).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Icon'));
    expect(screen.getByPlaceholderText('Search icons')).toHaveValue('');
    expect(screen.getByLabelText('Docker')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByText('Use default icon'));
    expect(screen.queryByText('Choose an icon')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Icon')).toHaveTextContent('Default');
  });

  it('preserves the choice when a filtered search is canceled or dismissed', async () => {
    const user = userEvent.setup();
    render(<ControlledPicker />);

    await user.click(screen.getByLabelText('Icon'));
    await user.type(screen.getByPlaceholderText('Search icons'), 'PVE');
    await user.click(screen.getByText('Hardware'));
    expect(screen.getByText(/No icons match your search/)).toBeInTheDocument();
    await user.click(screen.getByText('All'));
    expect(screen.getByLabelText('Proxmox')).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByText('Cancel'));
    expect(screen.getByLabelText('Icon')).toHaveTextContent('Proxmox');

    await user.click(screen.getByLabelText('Icon'));
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Choose an icon')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Icon')).toHaveTextContent('Proxmox');
  });
});
