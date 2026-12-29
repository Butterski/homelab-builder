import type { DropReason, WhatsNewNotice } from '../api/whats-new';

/** Why a cable was removed, said after "removed, ". */
const REASON_TEXT: Record<DropReason, (source: string, target: string) => string> = {
  no_power_input: (_, target) => `${target} takes no power cable`,
  inputs_in_use: (_, target) => `every power input of ${target} was already plugged in`,
  already_connected: () => 'a power cable already joins the two',
  loop: () => 'it would have closed a power loop',
  no_socket: source => `${source} has no free socket`,
};

/** "A", "A and B", "A, B and C". */
function listOf(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * What a notice says, one line each: for old cables, the converted ones first,
 * then the removed ones with why; for classic racks, which keep their look and
 * how to switch them.
 */
export function noticeLines(notice: WhatsNewNotice): string[] {
  if (notice.kind === 'classic_racks') {
    const names = notice.details.racks.map(rack => rack.name);
    return [
      `${listOf(names)} in ${notice.build_name} ${names.length === 1 ? 'keeps' : 'keep'} the classic look. ` +
        'Switch a rack to the new rack view with "Switch to the new view" on the rack.',
    ];
  }
  const { converted, dropped } = notice.details;
  return [
    ...converted.map(cable => `${cable.source} to ${cable.target}: now a power cable`),
    ...dropped.map(cable => {
      const reason = REASON_TEXT[cable.reason]?.(cable.source, cable.target);
      return `${cable.source} to ${cable.target}: removed${reason ? `, ${reason}` : ''}`;
    }),
  ];
}

/**
 * The devices to bring into view for a notice: the racks it names, or both
 * ends of its converted cables, or of the removed ones when nothing was converted.
 */
export function noticeFocusIds(notice: WhatsNewNotice): string[] {
  if (notice.kind === 'classic_racks') return notice.details.racks.map(rack => rack.id);
  const { converted, dropped } = notice.details;
  const cables = converted.length > 0 ? converted : dropped;
  return [...new Set(cables.flatMap(cable => [cable.source_id, cable.target_id]))];
}

/** Whether a notice is of a kind this app shows and says something. */
function saysSomething(notice: WhatsNewNotice): boolean {
  switch (notice.kind) {
    case 'power_cables':
      return notice.details.converted.length + notice.details.dropped.length > 0;
    case 'classic_racks':
      return notice.details.racks.length > 0;
    default:
      return false;
  }
}

/**
 * The notices the dialog lists: those of a kind it knows that say something,
 * and of those only the unseen ones unless the dialog was opened by hand.
 */
export function noticesToShow(notices: WhatsNewNotice[], all: boolean): WhatsNewNotice[] {
  return notices.filter(notice => saysSomething(notice) && (all || notice.seen_at === null));
}
