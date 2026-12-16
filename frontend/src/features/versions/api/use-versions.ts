import { useQuery } from '@tanstack/react-query';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { versionsApi } from './versions';

/** The versions of the open build, asked again for every saved revision. */
export function useVersions(enabled = true) {
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  return useQuery({
    queryKey: ['build-versions', buildId, revision],
    queryFn: () => versionsApi.list(buildId!),
    enabled: enabled && ready && !!buildId,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === buildId ? previous : undefined,
  });
}
