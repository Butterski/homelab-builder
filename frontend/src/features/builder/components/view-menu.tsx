import type { ComponentProps } from 'react';
import { CheckIcon, ChevronDown, Eye } from 'lucide-react';
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui';
import { Button } from '../../../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import type { EdgePreferences } from '../../../types';
import { CARD_ROWS } from '../lib/panel-card';

/** The zone overlays the View menu switches on and off. */
const ZONE_TOGGLES = [
  ['showNetworkZones', 'Zone overlays'],
  ['showNatZones', 'NAT and firewall zones'],
  ['showLanZones', 'Primary LAN outline'],
  ['showSiteZones', 'Site outlines'],
] as const;

const CABLES = [
  ['lanes', 'Side by side, in lanes'],
  ['bundles', 'Tied together in bundles'],
  ['direct', 'Direct, port to port'],
  ['tags', 'Tags on the ports'],
] as const;

const LINES = [
  ['bezier', 'Curved'],
  ['step', 'Right angles'],
  ['straight', 'Straight'],
] as const;

const ENDS = [
  ['strict', 'The port'],
  ['floating', 'The nearest side'],
] as const;

const GROUP_LABEL = 'text-xs font-normal text-muted-foreground';

/** A ticked item, its tick at the left where the radio items have their dot; the menu stays open. */
function CheckItem({ children, ...props }: ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      className="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground"
      onSelect={event => event.preventDefault()}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

type ChoiceProps<T extends string> = {
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
};

/** One of several; the menu stays open, so the canvas shows what each does. */
function Choice<T extends string>({ value, options, onChange }: ChoiceProps<T>) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={next => onChange(next as T)}>
      {options.map(([option, label]) => (
        <DropdownMenuRadioItem key={option} value={option} onSelect={event => event.preventDefault()}>
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

type ViewMenuProps = {
  /** The account's drawing preferences, with the zone defaults already filled in. */
  preferences: EdgePreferences;
  onChange: <K extends keyof EdgePreferences>(key: K, value: EdgePreferences[K]) => void;
  fullInterface: boolean;
  onFullInterfaceChange: (full: boolean) => void;
};

/** The canvas header's View menu: which overlays show, what the cards say and how cables are drawn. */
export function ViewMenu({ preferences, onChange, fullInterface, onFullInterfaceChange }: ViewMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          title="How the canvas is drawn"
          className="builder-control-button h-10 px-3"
        >
          <Eye className="size-4 shrink-0" />
          <span className="builder-action-label ml-2">View</span>
          <ChevronDown className="ml-1 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]">
        <CheckItem checked={fullInterface} onCheckedChange={checked => onFullInterfaceChange(checked === true)}>
          Full interface
        </CheckItem>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className={GROUP_LABEL}>Network zones</DropdownMenuLabel>
        {ZONE_TOGGLES.map(([key, label]) => (
          <CheckItem key={key} checked={preferences[key]} onCheckedChange={checked => onChange(key, checked === true)}>
            {label}
          </CheckItem>
        ))}
        <label className="block space-y-1 py-2 pr-2 pl-8">
          <span className="flex items-center justify-between text-sm">
            <span>Zone opacity</span>
            <span className="app-figure text-muted-foreground">{Math.round(preferences.zoneOpacity * 100)}%</span>
          </span>
          <input
            type="range"
            min="0.2"
            max="1"
            step="0.05"
            value={preferences.zoneOpacity}
            onChange={event => onChange('zoneOpacity', Number(event.target.value))}
            className="w-full accent-primary"
          />
        </label>

        {preferences.cards === 'panel' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className={GROUP_LABEL}>On the cards</DropdownMenuLabel>
            {CARD_ROWS.map(([row, label]) => (
              <CheckItem
                key={row}
                checked={!preferences.hiddenCardRows.includes(row)}
                onCheckedChange={checked =>
                  onChange(
                    'hiddenCardRows',
                    CARD_ROWS.map(([id]) => id).filter(id => (id === row ? checked !== true : preferences.hiddenCardRows.includes(id))),
                  )
                }
              >
                {label}
              </CheckItem>
            ))}
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className={GROUP_LABEL}>Cables</DropdownMenuLabel>
        <Choice value={preferences.cables} options={CABLES} onChange={value => onChange('cables', value)} />
        {preferences.cables === 'direct' && (
          <>
            <DropdownMenuLabel className={GROUP_LABEL}>Line</DropdownMenuLabel>
            <Choice value={preferences.lineStyle} options={LINES} onChange={value => onChange('lineStyle', value)} />
            <DropdownMenuLabel className={GROUP_LABEL}>Ends at</DropdownMenuLabel>
            <Choice value={preferences.connectionStyle} options={ENDS} onChange={value => onChange('connectionStyle', value)} />
          </>
        )}
        {fullInterface && (
          <CheckItem
            checked={preferences.showPowerCables}
            onCheckedChange={checked => onChange('showPowerCables', checked === true)}
          >
            Power cables
          </CheckItem>
        )}
        <CheckItem
          checked={preferences.ignoreNetworkLoops}
          onCheckedChange={checked => onChange('ignoreNetworkLoops', checked === true)}
        >
          Ignore network loops
        </CheckItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
