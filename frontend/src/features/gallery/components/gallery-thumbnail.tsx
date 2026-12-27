import { useMemo } from 'react';
import { LayoutThumbnail } from '../../builder/components/layout-thumbnail';
import type { GalleryCard } from '../api/gallery';
import { galleryPicture } from '../lib/gallery-picture';

/** The canvas of a gallery entry in miniature. */
export function GalleryThumbnail({ card, className }: { card: GalleryCard; className?: string }) {
  const picture = useMemo(() => galleryPicture(card), [card]);
  const label = `${card.title}: the canvas in miniature`;
  if (!picture) return <div className={className} role="img" aria-label={label} />;
  return <LayoutThumbnail picture={picture} label={label} className={className} />;
}
