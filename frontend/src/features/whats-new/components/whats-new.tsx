import { lazy, Suspense, useEffect, useRef } from 'react';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { APP_VERSION } from '@/lib/version';
import { useMarkWhatsNewSeen, useWhatsNew, type WhatsNewState } from '../api/whats-new';
import { noticesToShow } from '../lib/notices';
import { useWhatsNewStore } from '../store/whats-new-store';

/** The notes themselves ride in a chunk of their own, fetched when the dialog opens. */
const WhatsNewNotes = lazy(() => import('./whats-new-dialog'));

/** Stands in while the account's state is on its way, or could not be read. */
const NOTHING_NEW: WhatsNewState = { seen: APP_VERSION, notices: [] };

/** A release this account has not seen, or a change in one of its projects it was not shown. */
function hasNews(state: WhatsNewState): boolean {
  return state.seen !== APP_VERSION || state.notices.some(notice => notice.seen_at === null);
}

/**
 * The What's new dialog, mounted once in the app shell for a signed-in user.
 * It opens by itself once the account's state has loaded and something is new
 * to it, and from the account menu. Whichever way it closes, the running
 * version is recorded as seen, once, if anything shown was new.
 */
export function WhatsNew() {
  const { user } = useAuth();
  const userId = user?.id;
  const { data, isError } = useWhatsNew(userId);
  const openedBy = useWhatsNewStore(state => state.openedBy);
  const open = useWhatsNewStore(state => state.open);
  const close = useWhatsNewStore(state => state.close);
  const markSeen = useMarkWhatsNewSeen();
  // Per account: it opens by itself once a page load, and posts once.
  const checkedFor = useRef<string | null>(null);
  const postedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!data || !userId || checkedFor.current === userId) return;
    checkedFor.current = userId;
    if (!hasNews(data)) return;
    if (noticesToShow(data.notices, false).length > 0) {
      open('auto');
      return;
    }
    // A version this account has not seen: the notes are read only now, and
    // a release that brought none opens nothing.
    if (data.seen === APP_VERSION) return;
    void import('../lib/releases').then(({ releasesToShow }) => {
      if (releasesToShow(data.seen, APP_VERSION).length > 0) open('auto');
    });
  }, [data, open, userId]);

  // Opened by hand, it waits for the account's state, so "In your projects"
  // does not appear under the reader; without it, it shows the notes alone.
  if (!openedBy || !userId || (!data && !isError)) return null;

  const state = data ?? NOTHING_NEW;
  const finish = () => {
    if (hasNews(state) && postedFor.current !== userId) {
      postedFor.current = userId;
      markSeen.mutate(APP_VERSION, {
        onError: () => {
          postedFor.current = null;
        },
      });
    }
    close();
  };

  const byHand = openedBy === 'hand';
  return (
    <Suspense fallback={null}>
      <WhatsNewNotes
        byHand={byHand}
        seen={state.seen}
        notices={noticesToShow(state.notices, byHand)}
        onClose={finish}
      />
    </Suspense>
  );
}
