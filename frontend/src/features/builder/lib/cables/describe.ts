import { plural } from '../../../../lib/format';
import type { CableMode, LayoutMetrics } from '../layout';
import type { LayoutGraph } from '../layout/types';
import { laneCrossings } from './measure';

/**
 * What an arranged canvas looks like, in a few words: "No crossings", "3
 * crossings, 1 cable over a card". Empty with tags, where no cable is drawn.
 */
export function describeCables(graph: LayoutGraph, metrics: LayoutMetrics, cables: CableMode): string {
  if (cables === 'tags') return '';
  // Lanes are kept clear of every card, and cross elsewhere than direct cables do.
  const crossings = cables === 'direct' ? metrics.treeCrossings + metrics.otherCrossings : laneCrossings(graph, cables);
  const hits = cables === 'direct' ? metrics.treeCableHits + metrics.otherCableHits : 0;
  const parts = [crossings === 0 ? 'No crossings' : plural(crossings, 'crossing')];
  if (hits > 0) parts.push(plural(hits, 'cable over a card', 'cables over a card'));
  return parts.join(', ');
}
