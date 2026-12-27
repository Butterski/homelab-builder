import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useFullInterface, useSetInterfaceMode } from '@/lib/interface-mode';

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

/** Simple or full: how much of HLBuilder the canvas offers. */
export function InterfaceSettingsCard() {
  const fullInterface = useFullInterface();
  const setInterfaceMode = useSetInterfaceMode();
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
      <CardContent>
        <fieldset aria-labelledby="interface-title" className="grid gap-3">
          {MODES.map(({ mode, label, note }) => (
            <div key={mode} className="flex items-start gap-3 text-sm">
              <input
                id={`interface-${mode}`}
                type="radio"
                name="interface-mode"
                value={mode}
                className="mt-1 accent-primary"
                aria-describedby={`interface-${mode}-note`}
                checked={fullInterface === (mode === 'full')}
                onChange={() => void setInterfaceMode(mode)}
              />
              <div>
                <label htmlFor={`interface-${mode}`} className="font-medium">
                  {label}
                </label>
                <p id={`interface-${mode}-note`} className="text-muted-foreground">
                  {note}
                </p>
              </div>
            </div>
          ))}
        </fieldset>
      </CardContent>
    </Card>
  );
}
