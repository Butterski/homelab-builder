import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { useFullInterface, useSetInterfaceMode } from '@/lib/interface-mode';
import { errorMessage } from '@/lib/utils';
import type { EdgePreferences } from '@/types';

const MODES = [
  {
    mode: 'simple',
    label: 'Simple: the essentials',
    note: 'Devices, cables, guests and the files they turn into.',
  },
  {
    mode: 'full',
    label: 'Full: every setting',
    note: 'Adds addresses, traffic rules, power wiring, network interfaces, storage pools, backups and the table view.',
  },
] as const;

const CARDS = [
  {
    style: 'panel',
    label: 'Front panel',
    note: 'A device as the rack draws it: its name, address and load, and its ports along the edge.',
  },
  {
    style: 'classic',
    label: 'Classic',
    note: 'The larger cards of versions up to 1.7.0, with every detail on a line of its own.',
  },
] as const;

/** Simple or full, and how a device is drawn: what the canvas offers and how it looks. */
export function InterfaceSettingsCard() {
  const fullInterface = useFullInterface();
  const setInterfaceMode = useSetInterfaceMode();
  const cards = useBuilderStore(state => state.edgePreferences.cards);
  const setCards = useSetCards();
  return (
    <Card>
      <CardHeader>
        <CardTitle id="interface-title" className="text-base">
          Interface
        </CardTitle>
        <CardDescription>
          How much the canvas offers. What a project holds stays whichever you choose; the canvas says
          when a project uses something the simple interface hides.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <fieldset aria-labelledby="interface-title" className="grid gap-3">
          {MODES.map(({ mode, label, note }) => (
            <Option
              key={mode}
              name="interface-mode"
              value={mode}
              label={label}
              note={note}
              checked={fullInterface === (mode === 'full')}
              onChoose={() => void setInterfaceMode(mode)}
            />
          ))}
        </fieldset>
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-sm font-medium">Devices on the canvas</legend>
          {CARDS.map(({ style, label, note }) => (
            <Option
              key={style}
              name="card-style"
              value={style}
              label={label}
              note={note}
              checked={cards === style}
              onChoose={() => void setCards(style)}
            />
          ))}
        </fieldset>
      </CardContent>
    </Card>
  );
}

/** Saves the style of the cards to the account; a failure puts the old one back and says why. */
function useSetCards(): (cards: EdgePreferences['cards']) => Promise<void> {
  const { updatePreferences } = useAuth();
  return async cards => {
    const before = useBuilderStore.getState().edgePreferences;
    const { setEdgePreferences } = useBuilderStore.getState();
    setEdgePreferences({ cards });
    try {
      await updatePreferences({ edgePreferences: { ...before, cards } });
    } catch (error) {
      setEdgePreferences({ cards: before.cards });
      toast.error(errorMessage(error, 'The cards could not be switched.'));
    }
  };
}

type OptionProps = {
  name: string;
  value: string;
  label: string;
  note: string;
  checked: boolean;
  onChoose: () => void;
};

function Option({ name, value, label, note, checked, onChoose }: OptionProps) {
  const id = `${name}-${value}`;
  return (
    <div className="flex items-start gap-3 text-sm">
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        className="mt-1 accent-primary"
        aria-describedby={`${id}-note`}
        checked={checked}
        onChange={onChoose}
      />
      <div>
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <p id={`${id}-note`} className="text-muted-foreground">
          {note}
        </p>
      </div>
    </div>
  );
}
