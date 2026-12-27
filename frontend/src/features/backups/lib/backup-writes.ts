import { useBuilderStore } from '@/features/builder/store/builder-store';
import type { BackupJob } from '../api/backups';

// Every edit of the backup jobs goes through the builder store, and the
// builder's autosave persists it with the build. Each write reads the jobs
// from the store as they are now, so an edit made a moment ago is kept.

/** The jobs as the store holds them now, or null when they may not be changed. */
function editableJobs(): readonly BackupJob[] | null {
  const state = useBuilderStore.getState();
  // A review never touches the live build (AGENTS.md pitfall 23), and a build
  // that is not loaded is not saved.
  if (state.proposalPreview || state.buildStatus !== 'ready') return null;
  return state.buildSettings.backups?.jobs ?? [];
}

/** Replaces the job with the same id, or adds it. False when nothing may be changed now. */
export function upsertJob(job: BackupJob): boolean {
  const jobs = editableJobs();
  if (!jobs) return false;
  const index = jobs.findIndex(j => j.id === job.id);
  const updated = index < 0 ? [...jobs, job] : jobs.map((j, i) => (i === index ? job : j));
  useBuilderStore.getState().setBackupJobs(updated);
  return true;
}

/** Removes one job; the checks stay on. */
export function removeJob(id: string): boolean {
  const jobs = editableJobs();
  if (!jobs) return false;
  if (!jobs.some(j => j.id === id)) return true;
  useBuilderStore.getState().setBackupJobs(jobs.filter(j => j.id !== id));
  return true;
}

/** Deletes settings.backups, jobs included, so backups are no longer checked. */
export function stopChecking(): boolean {
  if (!editableJobs()) return false;
  useBuilderStore.getState().setBackupJobs(null);
  return true;
}
