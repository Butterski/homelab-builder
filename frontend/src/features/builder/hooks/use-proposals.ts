import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError } from '../../../lib/api';
import { errorMessage } from '../../../lib/utils';
import { proposalApi, syncStateKey, useSyncState, type ProposalSummary } from '../api/proposals';
import { polishCanvas } from '../lib/polish';
import { useBuilderStore } from '../store/builder-store';

type Busy = 'open' | 'apply' | 'reject' | null;

/**
 * Connects the builder to LLM proposals: it polls for new ones, shows them on
 * the canvas for review, and applies or rejects them. It also reloads the build
 * when a newer revision was saved from another session.
 */
export function useProposals(buildId: string | undefined) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentBuildId = useBuilderStore(s => s.currentBuildId);
  const currentRevision = useBuilderStore(s => s.currentRevision);
  const buildStatus = useBuilderStore(s => s.buildStatus);
  const saveState = useBuilderStore(s => s.saveState);
  const preview = useBuilderStore(s => s.proposalPreview);
  // Only a build whose graph is loaded can be compared with the server or reviewed.
  const ready = !!buildId && currentBuildId === buildId && buildStatus === 'ready';

  const {
    data: syncState,
    dataUpdatedAt,
    error: syncError,
    errorUpdateCount,
  } = useSyncState(buildId, ready);
  const [busy, setBusy] = useState<Busy>(null);
  // Poll results fetched before the preview was opened say nothing about it.
  const openedAt = useRef(0);

  const refreshSyncState = useCallback(
    () => queryClient.invalidateQueries({ queryKey: syncStateKey(buildId) }),
    [queryClient, buildId],
  );

  const openReview = useCallback(
    async (proposalId: string) => {
      if (!buildId) return;
      setBusy('open');
      try {
        // Save what is on screen first so the preview is computed against it.
        const store = useBuilderStore.getState();
        if (store.hasUnsavedChanges()) await store.reassignAllIPs();
        const proposal = await proposalApi.get(buildId, proposalId);
        openedAt.current = Date.now();
        useBuilderStore.getState().startProposalPreview(proposal);
      } catch (error) {
        toast.error(errorMessage(error, 'Could not open the proposal.'));
      } finally {
        setBusy(null);
      }
    },
    [buildId],
  );

  const closeReview = useCallback(() => {
    useBuilderStore.getState().endProposalPreview();
  }, []);

  /**
   * Applies the proposal under review, without the operations in `exclude`
   * (by default those the owner unticked). Resolves to whether it was applied.
   */
  const apply = useCallback(async (exclude?: number[]): Promise<boolean> => {
    const current = useBuilderStore.getState().proposalPreview;
    if (!current || current.draft || !buildId) return false;
    const leftOut = exclude ?? current.excluded ?? [];
    setBusy('apply');
    try {
      await useBuilderStore
        .getState()
        .applyProposal(current.proposal.id, leftOut.length > 0 ? { exclude: leftOut } : undefined);
      // New devices were put where there was room, not where they look best.
      const added = current.proposal.diff.counts.nodes_added;
      const total = current.proposal.op_list?.length ?? 0;
      toast.success(
        leftOut.length > 0 ? `Applied ${total - leftOut.length} of ${total} changes` : 'Proposal applied',
        {
          description: 'It is one undo step (Ctrl+Z).',
          action: { label: 'Undo', onClick: () => useBuilderStore.getState().undo() },
          ...(added > 0 ? { cancel: { label: 'Polish layout', onClick: () => void polishCanvas() } } : {}),
        },
      );
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'subset_invalid') {
        // The build cannot take these changes without the ones left out; the
        // review stays open so the choice can be changed.
        toast.error('These changes do not work without the ones you left out.', {
          description: error.message,
        });
        return false;
      }
      toast.error(errorMessage(error, 'Could not apply the proposal.'));
      if (error instanceof ApiError && error.status === 409) {
        // It was settled elsewhere or no longer fits: show its current state.
        try {
          const latest = await proposalApi.get(buildId, current.proposal.id);
          openedAt.current = Date.now();
          useBuilderStore.getState().startProposalPreview(latest);
        } catch {
          closeReview();
        }
      }
      return false;
    } finally {
      setBusy(null);
      void refreshSyncState();
    }
  }, [buildId, closeReview, refreshSyncState]);

  /**
   * Applies a chat proposal the owner asked to have applied without review.
   * When the server finds it needs a review after all, it opens for one.
   * Resolves to whether it was applied.
   */
  const applyAutomatically = useCallback(
    async (proposalId: string): Promise<boolean> => {
      if (!buildId) return false;
      setBusy('apply');
      let review = false;
      try {
        await useBuilderStore.getState().applyProposal(proposalId, { auto: true });
        toast.success('Applied automatically', {
          description: 'Auto-apply is on for this project. It is one undo step (Ctrl+Z).',
          action: { label: 'Undo', onClick: () => useBuilderStore.getState().undo() },
        });
        return true;
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'not_auto_eligible')) {
          toast.error(errorMessage(error, 'Could not apply the proposal automatically.'));
        }
        review = true;
        return false;
      } finally {
        setBusy(null);
        void refreshSyncState();
        if (review) void openReview(proposalId);
      }
    },
    [buildId, openReview, refreshSyncState],
  );

  /** Rejects the proposal under review. Resolves to whether it was rejected. */
  const reject = useCallback(
    async (reason: string): Promise<boolean> => {
      const current = useBuilderStore.getState().proposalPreview;
      if (!current || !buildId) return false;
      setBusy('reject');
      try {
        await proposalApi.reject(buildId, current.proposal.id, reason);
        toast.success('Proposal rejected.');
        closeReview();
        return true;
      } catch (error) {
        toast.error(errorMessage(error, 'Could not reject the proposal.'));
        if (error instanceof ApiError && error.status === 409) closeReview();
        return false;
      } finally {
        setBusy(null);
        void refreshSyncState();
      }
    },
    [buildId, closeReview, refreshSyncState],
  );

  // Another session saved a newer revision: load it once nothing local is pending.
  // This runs again on every poll and whenever the save state changes, so a
  // reload that had to wait (unsaved edits, a failed request) is not forgotten.
  const serverRevision = syncState?.revision ?? 0;
  useEffect(() => {
    if (!ready || preview || serverRevision <= currentRevision) return;
    if (saveState === 'saving') return;
    const previousNodes = useBuilderStore.getState().nodes;
    void useBuilderStore
      .getState()
      .syncWithServer(serverRevision)
      .then(reloaded => {
        if (!reloaded) return;
        const describe = (node: { position: unknown; data: unknown }) =>
          JSON.stringify([node.position, node.data]);
        const before = new Map(previousNodes.map(node => [node.id, describe(node)]));
        const changed = useBuilderStore
          .getState()
          .nodes.filter(node => before.get(node.id) !== describe(node))
          .map(node => node.id);
        toast.info('Loaded changes made in another session.', {
          action:
            changed.length > 0
              ? {
                  label: 'Show',
                  onClick: () => useBuilderStore.getState().requestCanvasFocus(changed),
                }
              : undefined,
        });
      })
      .catch(() => undefined);
  }, [ready, serverRevision, dataUpdatedAt, currentRevision, preview, saveState]);

  // The poll is the only sign of life from the server while nothing is edited.
  const failedPolls = useRef({ count: 0, seenErrors: 0, seenData: 0 });
  useEffect(() => {
    const tally = failedPolls.current;
    if (dataUpdatedAt !== tally.seenData) {
      tally.seenData = dataUpdatedAt;
      tally.count = 0;
      useBuilderStore.getState().setServerReachable(true);
    }
    if (errorUpdateCount === tally.seenErrors) return;
    tally.seenErrors = errorUpdateCount;
    if (!ready) return;
    if (syncError instanceof ApiError && syncError.status === 404) {
      // Deleted in another session: nothing here can be saved any more.
      useBuilderStore.getState().clearCurrentBuild();
      toast.error('This project was deleted.');
      navigate('/');
      return;
    }
    tally.count += 1;
    if (tally.count >= 3) useBuilderStore.getState().setServerReachable(false);
  }, [dataUpdatedAt, errorUpdateCount, syncError, ready, navigate]);

  // While a pending proposal is open, follow what happens to it elsewhere.
  const previewId = preview?.proposal.id;
  // A draft is not on the server yet, and a comparison of versions is no
  // proposal: there is nothing to follow.
  const previewPending = preview?.proposal.status === 'pending' && !preview.draft && !preview.comparison;
  const pendingId = syncState?.pending?.id ?? null;
  useEffect(() => {
    if (!buildId || !previewId || !previewPending || busy) return;
    if (!syncState || dataUpdatedAt <= openedAt.current) return;
    if (pendingId === previewId) return;
    // A newer proposal replaced this one, or this one was settled: show how it is now.
    // Nothing can be edited during a review, so there is nothing to save first.
    if (pendingId) toast.info('The proposal was updated. Showing the new version.');
    openedAt.current = Date.now();
    void proposalApi
      .get(buildId, pendingId ?? previewId)
      .then(latest => {
        if (useBuilderStore.getState().proposalPreview?.proposal.id === previewId) {
          useBuilderStore.getState().startProposalPreview(latest);
        }
      })
      .catch(() => closeReview());
  }, [buildId, previewId, previewPending, pendingId, syncState, dataUpdatedAt, busy, closeReview]);

  // A review link from an MCP client: /builder/<id>?proposal=<proposal id>.
  const linkedProposal = searchParams.get('proposal');
  useEffect(() => {
    if (!ready || !buildId || !linkedProposal) return;
    const next = new URLSearchParams(searchParams);
    next.delete('proposal');
    setSearchParams(next, { replace: true });
    // Saved first, as for any review, so the preview is drawn against what is on screen.
    const store = useBuilderStore.getState();
    void (store.hasUnsavedChanges() ? store.reassignAllIPs() : Promise.resolve())
      .then(() => proposalApi.get(buildId, linkedProposal))
      .then(
        proposal => {
          openedAt.current = Date.now();
          useBuilderStore.getState().startProposalPreview(proposal);
        },
        error => toast.error(errorMessage(error, 'Could not open the proposal.')),
      );
  }, [ready, buildId, linkedProposal, searchParams, setSearchParams]);

  // Leaving the builder ends any open review.
  useEffect(() => () => useBuilderStore.getState().endProposalPreview(), []);

  const pending: ProposalSummary | null = !preview && syncState?.pending ? syncState.pending : null;

  return {
    /** A proposal waiting for review that is not open on the canvas. */
    pending,
    busy,
    openReview,
    closeReview,
    apply,
    applyAutomatically,
    reject,
    refreshSyncState,
  };
}
