import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Page, PageHeader } from '../../../components/layout/page';
import { SeoMeta } from '../../../components/seo/seo-meta';
import { Button } from '../../../components/ui/button';
import { plural } from '../../../lib/format';
import type { BuildKind } from '../../../types';
import { BUILD_KINDS, buildKindInfo } from '../../gaming/lib/kind';
import { useGalleryList } from '../api/gallery';
import { GalleryThumbnail } from '../components/gallery-thumbnail';

const KINDS: Array<{ id: BuildKind | ''; label: string }> = [
  { id: '', label: 'All' },
  ...BUILD_KINDS.map(entry => ({ id: entry.kind, label: entry.label })),
];

export default function GalleryPage() {
  const [kind, setKind] = useState<BuildKind | ''>('');
  const [pages, setPages] = useState(1);
  const { data, isPending, isError, isFetching } = useGalleryList(kind, pages);
  const entries = data?.entries ?? [];

  return (
    <Page>
      <SeoMeta
        title="Gallery · HLBuilder"
        description="Homelab, LAN party and game server builds shared by HLBuilder users."
        path="/gallery"
      />
      <PageHeader
        title="Gallery"
        lede="Builds other people planned and shared. Open one to look at its canvas, or copy it into your projects."
      />

      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Kind of build">
        {KINDS.map(option => (
          <button
            key={option.id || 'all'}
            type="button"
            className="app-filter"
            aria-pressed={kind === option.id}
            onClick={() => {
              setKind(option.id);
              setPages(1);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      {isPending ? (
        <p className="mt-6 text-sm text-muted-foreground">Loading the gallery…</p>
      ) : isError ? (
        <p className="app-empty-state mt-6 text-sm text-muted-foreground" role="alert">
          The gallery could not be loaded. Try again in a moment.
        </p>
      ) : entries.length === 0 ? (
        <p className="app-empty-state mt-6 text-sm text-muted-foreground">
          No build of this kind is published yet. Publish one of yours from the project menu of its canvas.
        </p>
      ) : (
        <>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map(card => (
              <li key={card.id}>
                <Link
                  to={`/gallery/${card.id}`}
                  className="app-card flex h-full flex-col overflow-hidden transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <GalleryThumbnail
                    card={card}
                    className="aspect-[16/9] w-full border-b bg-muted/40 p-4"
                  />
                  <div className="flex min-w-0 flex-1 flex-col p-4">
                    <h2 className="truncate font-semibold">{card.title}</h2>
                    {card.description && (
                      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{card.description}</p>
                    )}
                    <p className="mt-auto pt-3 text-sm text-muted-foreground">
                      {buildKindInfo(card.kind).label}, {plural(card.devices, 'device')}
                      {card.forks > 0 && `, ${plural(card.forks, 'copy', 'copies')}`}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {data && entries.length < data.total && (
            <div className="mt-6">
              <Button variant="outline" onClick={() => setPages(count => count + 1)} disabled={isFetching}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}
