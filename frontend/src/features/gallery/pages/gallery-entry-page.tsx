import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { SeoMeta } from '../../../components/seo/seo-meta';
import { Button } from '../../../components/ui/button';
import { LoadingScreen } from '../../../components/ui/loading-screen';
import { plural } from '../../../lib/format';
import { AFTER_LOGIN_KEY } from '../../../lib/prerender';
import { useAuth } from '../../auth/hooks/use-auth';
import { buildKindInfo } from '../../gaming/lib/kind';
import { ReadOnlyCanvas } from '../../builder/components/read-only-canvas';
import { useForkGalleryEntry, useGalleryEntry } from '../api/gallery';

export default function GalleryEntryPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, isPending, isError } = useGalleryEntry(id);
  const fork = useForkGalleryEntry();

  if (isPending) return <LoadingScreen message="Loading the build…" />;

  if (isError || !data) {
    return (
      <div className="flex h-full flex-col items-start gap-3 px-8 py-8">
        <SeoMeta
          title="Gallery · HLBuilder"
          description="This gallery build is not available."
          robots="noindex, nofollow"
        />
        <p className="text-muted-foreground">This build is not in the gallery.</p>
        <Link to="/gallery" className="app-link text-sm">
          Back to the gallery
        </Link>
      </div>
    );
  }

  const { entry, build } = data;

  const copyBuild = () => {
    if (!user) {
      sessionStorage.setItem(AFTER_LOGIN_KEY, `/gallery/${entry.id}`);
      navigate('/');
      return;
    }
    fork.mutate(entry.id, {
      onSuccess: copy => {
        toast.success('Copied to your projects');
        navigate(`/builder/${copy.id}`);
      },
      onError: () => toast.error('The build could not be copied'),
    });
  };

  return (
    <div className="flex h-full flex-col bg-background">
      <SeoMeta
        title={`${entry.title} · HLBuilder gallery`}
        description={entry.description.slice(0, 200) || `${plural(entry.devices, 'device')} planned with HLBuilder.`}
        path={`/gallery/${entry.id}`}
        image={`/api/gallery/${entry.id}/preview.png`}
      />
      <header className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link to="/gallery" className="app-link text-xs text-muted-foreground">
            Gallery
          </Link>
          <h1 className="truncate text-lg font-semibold">{entry.title}</h1>
          {entry.description && <p className="max-w-3xl text-sm text-muted-foreground">{entry.description}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            {buildKindInfo(entry.kind).label}, {plural(entry.devices, 'device')},{' '}
            {plural(entry.connections, 'connection')}, {plural(entry.guests, 'service')}
            {entry.forks > 0 && `, ${plural(entry.forks, 'copy', 'copies')}`}
          </p>
        </div>
        <Button onClick={copyBuild} disabled={fork.isPending} className="shrink-0">
          {user ? 'Use this build' : 'Sign in to use this build'}
        </Button>
      </header>
      <ReadOnlyCanvas build={build} />
    </div>
  );
}
