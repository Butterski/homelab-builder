import type { CSSProperties } from 'react';
import type { CableLook } from '../lib/cables/look';

/** The line of a cable, as much wider as `extra` says. */
export const strokeOf = (look: Pick<CableLook, 'color' | 'width' | 'dash' | 'round'>, extra = 0): CSSProperties => ({
  stroke: look.color,
  strokeWidth: look.width + extra,
  strokeDasharray: look.dash,
  strokeLinecap: look.round ? 'round' : undefined,
});
