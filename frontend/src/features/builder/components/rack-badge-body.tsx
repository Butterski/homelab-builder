import type { CSSProperties, ReactNode } from 'react';
import { cn } from '../../../lib/utils';
import { RACK_BADGE_MAX_PX, rackBadgeRoomForName } from '../lib/cable-path';

/** A part of a cable badge after its lead, such as "· VLAN 20". */
export type BadgePart = { key: string; text: string; className?: string; style?: CSSProperties };

/**
 * The text of a cable's badge inside a rack: its lead (speed, "Power", …), the
 * far device's name and the parts after it (VLAN, bond, …) in one row at most
 * RACK_BADGE_MAX_PX wide. Only the name is shortened, with an ellipsis; with no
 * room for it the name is left out and the row keeps the rest whole. The full
 * text is the badge's title.
 */
export function RackBadgeBody({
  lead,
  leadText,
  leadIcon,
  name,
  tail,
  className,
  style,
}: {
  lead: ReactNode;
  leadText: string;
  leadIcon: boolean;
  name?: string;
  tail: readonly BadgePart[];
  className?: string;
  style?: CSSProperties;
}) {
  const showName = !!name && rackBadgeRoomForName(leadText, leadIcon, tail.map(part => part.text));
  const title = [leadText, ...(name ? [`· ${name}`] : []), ...tail.map(part => part.text)].join(' ');
  return (
    <div
      className={cn(className, 'flex items-center whitespace-nowrap')}
      style={showName ? { ...style, maxWidth: RACK_BADGE_MAX_PX } : style}
      title={title}
    >
      <span className="flex-none">{lead}</span>
      {showName && <span className="ml-1 min-w-0 overflow-hidden text-ellipsis">· {name}</span>}
      {tail.map(part => (
        <span key={part.key} className={cn('ml-1 flex-none', part.className)} style={part.style}>
          {part.text}
        </span>
      ))}
    </div>
  );
}
