import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { APP_VERSION } from '@/lib/version';
import { cn } from '@/lib/utils';
import type { WhatsNewNotice } from '../api/whats-new';
import { noticeFocusIds, noticeLines } from '../lib/notices';
import {
  currentRelease,
  releasesToShow,
  type Release,
  type ReleaseEntry,
} from '../lib/releases';

/**
 * The body of the What's new dialog, loaded only when it opens: the release
 * notes are text no page needs before that.
 */
export default function WhatsNewNotes({
  byHand,
  seen,
  notices,
  onClose,
}: {
  /** Opened from the account menu: the notes of this version, whatever was seen. */
  byHand: boolean;
  /** The last release this account saw. */
  seen: string;
  notices: WhatsNewNotice[];
  onClose: () => void;
}) {
  return (
    <WhatsNewDialog
      releases={byHand ? currentRelease(APP_VERSION) : releasesToShow(seen, APP_VERSION)}
      notices={notices}
      onClose={onClose}
    />
  );
}

type RailItem =
  | { id: string; label: string; kind: 'projects' }
  | { id: string; label: string; kind: 'entry'; entry: ReleaseEntry; release: Release };

/** major.minor of a release: "1.4.0" is 1.4. */
const shortVersion = (version: string) => version.split('.').slice(0, 2).join('.');

function WhatsNewDialog({
  releases,
  notices,
  onClose,
}: {
  releases: Release[];
  notices: WhatsNewNotice[];
  onClose: () => void;
}) {
  const headline = releases[0] ?? currentRelease(APP_VERSION)[0];
  const several = releases.length > 1;
  const items: RailItem[] = [
    ...(notices.length > 0
      ? [{ id: 'projects', label: 'In your projects', kind: 'projects' as const }]
      : []),
    ...releases.flatMap(release =>
      release.entries.map(entry => ({
        id: `${release.version}:${entry.id}`,
        label: entry.title,
        kind: 'entry' as const,
        entry,
        release,
      })),
    ),
  ];
  const [index, setIndex] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const headingId = useId();
  const shown = items[Math.min(index, items.length - 1)];
  const last = items.length - 1;

  const go = (next: number, focus: boolean) => {
    const target = Math.max(0, Math.min(last, next));
    setIndex(target);
    if (focus) buttons.current[target]?.focus();
  };

  const onRailKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: last,
    };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    go(moves[event.key], true);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-[calc(100vw-2rem)] flex-col md:max-w-4xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-xl">
            {headline ? `What's new in ${shortVersion(headline.version)}` : "What's new"}
          </DialogTitle>
          {headline && <DialogDescription>{headline.lead}</DialogDescription>}
        </DialogHeader>

        {shown && (
          <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto border-t pt-5 md:grid-cols-[12rem_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-8 md:overflow-hidden">
            <div
              role="group"
              aria-label="Entries"
              onKeyDown={onRailKey}
              className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:grid md:auto-rows-max md:content-start md:gap-0.5 md:overflow-x-hidden md:overflow-y-auto md:py-1"
            >
              {items.map((item, at) => {
                const selected = item === shown;
                const opensRelease =
                  several && item.kind === 'entry' && item.release.entries[0] === item.entry;
                return (
                  <div key={item.id} className="contents">
                    {opensRelease && (
                      <p
                        className={cn(
                          'hidden px-2.5 pb-1 text-xs text-muted-foreground md:block',
                          at > 0 && 'pt-3',
                        )}
                      >
                        {shortVersion(item.release.version)}
                      </p>
                    )}
                    <button
                      ref={element => {
                        buttons.current[at] = element;
                      }}
                      type="button"
                      aria-pressed={selected}
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => go(at, false)}
                      className={cn(
                        'app-filter md:min-h-0 md:w-full md:py-1.5 md:leading-snug md:justify-between md:whitespace-normal md:border-transparent md:px-2.5 md:text-left md:text-sm',
                        selected ? 'md:bg-muted md:font-medium' : 'md:hover:bg-muted/50',
                      )}
                    >
                      {item.label}
                      {item.kind === 'projects' && (
                        <span className="app-count">{notices.length}</span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>

            <section aria-labelledby={headingId} className="grid min-w-0 content-start gap-3 md:min-h-72 md:overflow-y-auto">
              {shown.kind === 'projects' ? (
                <InYourProjects headingId={headingId} notices={notices} onClose={onClose} />
              ) : (
                <Entry
                  headingId={headingId}
                  entry={shown.entry}
                  version={several ? shortVersion(shown.release.version) : null}
                  onClose={onClose}
                />
              )}
            </section>
          </div>
        )}

        <DialogFooter className="gap-2 border-t pt-4 sm:space-x-0">
          <Button variant="outline" onClick={() => go(index - 1, false)} disabled={index <= 0}>
            Previous
          </Button>
          <Button variant="outline" onClick={() => go(index + 1, false)} disabled={index >= last}>
            Next
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A paragraph of the notes; what stands between backticks is a command, set as typed. */
function Paragraph({ text }: { text: string }) {
  return (
    <p className="text-sm leading-relaxed">
      {text.split('`').map((part, at) =>
        at % 2 === 1 ? (
          <code key={at} className="app-figure">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function Entry({
  headingId,
  entry,
  version,
  onClose,
}: {
  headingId: string;
  entry: ReleaseEntry;
  /** Said when the dialog shows more than one release. */
  version: string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const currentBuildId = useBuilderStore(state => state.currentBuildId);
  const show = entry.show;
  // The canvas is offered only when there is a project to show it in.
  const canShow = !!show && (show.kind === 'route' || !!currentBuildId);

  const showMe = () => {
    if (!show) return;
    if (show.kind === 'route') {
      onClose();
      navigate(show.to);
      return;
    }
    if (!currentBuildId) return;
    if (show.types.length > 0) {
      useBuilderStore
        .getState()
        .setPendingFocus({ buildId: currentBuildId, types: show.types, select: true });
    }
    onClose();
    navigate(`/builder/${currentBuildId}`);
  };

  return (
    <>
      <div>
        {version && <p className="text-xs text-muted-foreground">In {version}</p>}
        <h3 id={headingId} className="text-lg font-semibold">
          {entry.title}
        </h3>
      </div>
      <Paragraph text={entry.body} />
      {canShow && (
        <div>
          <Button variant="secondary" size="sm" onClick={showMe}>
            Show me
          </Button>
        </div>
      )}
    </>
  );
}

function InYourProjects({
  headingId,
  notices,
  onClose,
}: {
  headingId: string;
  notices: WhatsNewNotice[];
  onClose: () => void;
}) {
  const navigate = useNavigate();

  const showNotice = (buildId: string, notice: WhatsNewNotice) => {
    useBuilderStore.getState().setPendingFocus({ buildId, ids: noticeFocusIds(notice) });
    onClose();
    navigate(`/builder/${buildId}`);
  };

  return (
    <>
      <h3 id={headingId} className="text-lg font-semibold">
        In your projects
      </h3>
      {notices.some(notice => notice.kind === 'power_cables') && (
        <p className="text-sm leading-relaxed">
          Cables from before power wiring were turned into power cables when this version started.
          A UPS used to take a network cable that stood for its power feed; it has sockets now.
        </p>
      )}
      {notices.some(notice => notice.kind === 'classic_racks') && (
        <p className="text-sm leading-relaxed">
          Racks are now drawn to scale, front and rear, with each mounted device as its front panel.
          Racks made before are classic racks: they keep the look they had until you redraw them
          to scale.
        </p>
      )}
      <div className="grid gap-4 pt-1">
        {notices.map(notice => {
          const buildId = notice.build_id;
          return (
            <section
              key={notice.id}
              aria-label={notice.build_name}
              className="grid gap-2 border-t pt-3"
            >
              <div className="flex items-center justify-between gap-3">
                <h4 className="min-w-0 truncate text-sm font-medium">
                  {notice.build_name}
                  {!buildId && (
                    <span className="font-normal text-muted-foreground"> (project deleted)</span>
                  )}
                </h4>
                {buildId && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={`Show ${notice.build_name}`}
                    onClick={() => showNotice(buildId, notice)}
                  >
                    Show
                  </Button>
                )}
              </div>
              <ul className="grid gap-1 text-sm text-muted-foreground">
                {noticeLines(notice).map((line, at) => (
                  <li key={at}>{line}</li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
