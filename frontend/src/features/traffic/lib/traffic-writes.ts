import { useBuilderStore } from '@/features/builder/store/builder-store';
import type { TrafficRule } from '../api/traffic';

// Every edit of the traffic rules goes through the builder store, and the
// builder's autosave persists it with the build. Each write reads the rules
// from the store as they are now, so an edit made a moment ago is kept.

/** The rules as the store holds them now, or null when they may not be changed. */
function editableRules(): readonly TrafficRule[] | null {
  const state = useBuilderStore.getState();
  // A review never touches the live build (AGENTS.md pitfall 23), and a build
  // that is not loaded is not saved.
  if (state.proposalPreview || state.buildStatus !== 'ready') return null;
  return state.buildSettings.traffic?.rules ?? [];
}

/**
 * Sets the rule of one pair of zones: replaces the rule with the same from and
 * to, or adds it. An empty comment is left out. False when nothing may be
 * changed now.
 */
export function upsertRule(rule: TrafficRule): boolean {
  const rules = editableRules();
  if (!rules) return false;
  const { comment, ...rest } = rule;
  const trimmed = comment?.trim();
  const next: TrafficRule = trimmed ? { ...rest, comment: trimmed } : rest;
  const index = rules.findIndex(r => r.from === rule.from && r.to === rule.to);
  const updated = index < 0 ? [...rules, next] : rules.map((r, i) => (i === index ? next : r));
  useBuilderStore.getState().setTrafficRules(updated);
  return true;
}

/** Removes the rule of one pair of zones, so its default applies again. */
export function removeRule(from: string, to: string): boolean {
  const rules = editableRules();
  if (!rules) return false;
  if (!rules.some(r => r.from === from && r.to === to)) return true;
  useBuilderStore.getState().setTrafficRules(rules.filter(r => r.from !== from || r.to !== to));
  return true;
}
