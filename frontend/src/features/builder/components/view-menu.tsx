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

/** The zone overlays the View menu switches on and off. */
const ZONE_TOGGLES = [
  ['showNetworkZones', 'Zone overlays'],
  ['showNatZones', 'NAT and firewall zones'],
  ['showLanZones', 'Primary LAN outline'],
  ['showSiteZones', 'Site outlines'],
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

type ViewMenuProps = {
  /** The account's drawing preferences, with the zone defaults already filled in. */
  preferences: EdgePreferences;
  onChange: <K extends keyof EdgePreferences>(key: K, value: EdgePreferences[K]) => void;
  fullInterface: boolean;
  onFullInterfaceChange: (full: boolean) => void;
};

/** The canvas header's View menu: which overlays show and how cables are drawn. */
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

        <DropdownMenuSeparator />
        <DropdownMenuLabel className={GROUP_LABEL}>Cable routing</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={preferences.routingEngine}
          onValueChange={value => onChange('routingEngine', value as EdgePreferences['routingEngine'])}
        >
          <DropdownMenuRadioItem value="smart" onSelect={event => event.preventDefault()}>
            Smart (avoids cards)
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="direct" onSelect={event => event.preventDefault()}>
            Direct (straight over)
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className={GROUP_LABEL}>Connection pins</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={preferences.connectionStyle}
          onValueChange={value => onChange('connectionStyle', value as EdgePreferences['connectionStyle'])}
        >
          <DropdownMenuRadioItem value="floating" onSelect={event => event.preventDefault()}>
            Floating (chassis)
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="strict" onSelect={event => event.preventDefault()}>
            Strict (RJ45 port)
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>

        <DropdownMenuSeparator />
        <DropdownMenuLabel className={GROUP_LABEL}>Line style</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={preferences.lineStyle}
          onValueChange={value => onChange('lineStyle', value as EdgePreferences['lineStyle'])}
        >
          <DropdownMenuRadioItem value="bezier" onSelect={event => event.preventDefault()}>
            Curved
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="step" onSelect={event => event.preventDefault()}>
            Right angles
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="straight" onSelect={event => event.preventDefault()}>
            Straight
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>

        <DropdownMenuSeparator />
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
