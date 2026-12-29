import { LocateFixed, MoveHorizontal, MoveVertical, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { RackFigure } from '../rack-art-data';
import type { RackFace } from '../../lib/rack/geometry';
import type { FaceMode } from './rack-view-model';
import { MAX_ZOOM, MIN_ZOOM } from './rack-view-model';
import { cn } from '../../../../lib/utils';

// The rack view's header: which rack (a select of the build's racks), its
// figures, Show on canvas and Close on the first line; the faces drawn and the
// zoom on the second.

export type ZoomSetting = { fit: 'width' | 'height' } | { value: number };

interface HeaderProps {
  rackId: string;
  racks: ReadonlyArray<{ id: string; name: string }>;
  figures: RackFigure[];
  /** The faces the rack has; a rack without a rear offers to show it. */
  faces: readonly RackFace[];
  shown: readonly RackFace[];
  faceMode: FaceMode;
  zoom: number;
  zoomSetting: ZoomSetting;
  locked: boolean;
  classic: boolean;
  onPickRack: (id: string) => void;
  onFaceMode: (mode: FaceMode) => void;
  onShowRear: () => void;
  onZoom: (setting: ZoomSetting) => void;
  onZoomStep: (direction: 1 | -1) => void;
  onShowOnCanvas: () => void;
  onClose: () => void;
}

const iconButton =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40';
const segment =
  'h-7 px-2.5 text-xs font-medium transition-colors first:rounded-l-md last:rounded-r-md focus-visible:relative focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40';

export function RackViewHeader(props: HeaderProps) {
  const { rackId, racks, figures, faces, shown, faceMode, zoom, zoomSetting, locked, classic } = props;
  const both = shown.length > 1;
  const pressedFace = (mode: 'front' | 'rear' | 'both') =>
    mode === 'both' ? both : !both && shown[0] === mode;
  const fit = 'fit' in zoomSetting ? zoomSetting.fit : null;
  return (
    <div className="rack-view-header shrink-0 border-b">
      <div className="flex min-w-0 items-center gap-2 px-3 pt-2.5 pb-1.5">
        <label className="sr-only" htmlFor="rack-view-rack">
          Rack
        </label>
        <select
          id="rack-view-rack"
          value={rackId}
          onChange={event => props.onPickRack(event.target.value)}
          className="rack-view-select min-w-0 max-w-[16rem] truncate rounded-md border-0 bg-transparent py-1 pr-6 pl-1 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {racks.map(rack => (
            <option key={rack.id} value={rack.id}>
              {rack.name}
            </option>
          ))}
        </select>
        <div className="rack-view-figures min-w-0 flex-1 truncate" title={figures.map(figure => figure.text).join(', ')}>
          {figures.map(figure => (
            <span key={figure.key} data-figure={figure.key} className={cn(figure.warn && 'is-warn')}>
              {figure.text}
            </span>
          ))}
        </div>
        <button type="button" className={iconButton} onClick={props.onShowOnCanvas} title="Show on canvas" aria-label="Show on canvas">
          <LocateFixed className="size-4" aria-hidden />
        </button>
        <button type="button" className={iconButton} onClick={props.onClose} title="Close the rack view (Esc)" aria-label="Close the rack view">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {!classic && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-2" role="toolbar" aria-label="View">
          {faces.length > 1 ? (
            <div className="rack-view-segments inline-flex rounded-md border" role="group" aria-label="Faces">
              {(['front', 'rear', 'both'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={pressedFace(mode)}
                  className={cn(segment, pressedFace(mode) ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
                  onClick={() => props.onFaceMode(faceMode === mode ? 'auto' : mode)}
                >
                  {mode === 'front' ? 'Front' : mode === 'rear' ? 'Rear' : 'Both'}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              disabled={locked}
              className="h-7 rounded-md border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40"
              onClick={props.onShowRear}
              title="Draw the rear of this rack, to mount devices at the back"
            >
              Show the rear
            </button>
          )}
          <div className="ml-auto inline-flex items-center gap-0.5" role="group" aria-label="Zoom">
            <button type="button" className={iconButton} disabled={zoom <= MIN_ZOOM + 0.001} onClick={() => props.onZoomStep(-1)} title="Zoom out" aria-label="Zoom out">
              <ZoomOut className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className="rack-view-zoom h-7 min-w-[3.25rem] rounded-md px-1 text-center text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => props.onZoom({ value: 1 })}
              title="Actual size (100%)"
              aria-label={`Zoom ${Math.round(zoom * 100)}%; set to 100%`}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className={iconButton} disabled={zoom >= MAX_ZOOM - 0.001} onClick={() => props.onZoomStep(1)} title="Zoom in" aria-label="Zoom in">
              <ZoomIn className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={cn(iconButton, fit === 'width' && 'bg-muted text-foreground')}
              aria-pressed={fit === 'width'}
              onClick={() => props.onZoom({ fit: 'width' })}
              title="Fit the width"
              aria-label="Fit the width"
            >
              <MoveHorizontal className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className={cn(iconButton, fit === 'height' && 'bg-muted text-foreground')}
              aria-pressed={fit === 'height'}
              onClick={() => props.onZoom({ fit: 'height' })}
              title="Fit the height"
              aria-label="Fit the height"
            >
              <MoveVertical className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
