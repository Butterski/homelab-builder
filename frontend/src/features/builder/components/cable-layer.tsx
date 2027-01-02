import { Fragment, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import { EdgeToolbar, useEdgesStore, useOptionsStore, useReactFlow, useReactFlowStoreApi, useViewportStore, ViewportPortal } from '@xyflow/react';
import { RotateCcw } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '../../../components/ui/button';
import { useCableBending } from '../hooks/use-cable-bending';
import { useCableState, useCanvasCables, type DrawnCable, type DrawnEnd, type LitLine, type Trace } from '../lib/cables/canvas-cables';
import { middleOf } from '../lib/cables/drawing';
import { cableFacts } from '../lib/cables/look';
import { useCableMode } from '../lib/cables/mode';
import { FAR_ZOOM } from '../lib/far-zoom';
import type { Point } from '../lib/layout/types';
import { CableSettings, DeleteCable, MediumWheel } from './cable-controls';
import { strokeOf } from './cable-stroke';
import './cables.css';

/** The pointer rests on a card this long before its cables are traced, so crossing the canvas does not flicker. */
const CARD_DELAY_MS = 150;
/** Runs shorter than this have no grip. */
const SHORTEST_GRIPPED = 28;
/** Over everything on the canvas: a selected card is at 1020, the cables of a selected rack at 2000. */
const TOOLBAR_Z = 3000;

type CableLayerProps = {
  /** Stores corners set by hand, or null for none. Without it cables cannot be bent. */
  onBend?: (id: string, bends: Point[] | null) => void;
};

/**
 * Goes inside every `<ReactFlow>` whose cables run in lanes or have tags. It
 * works out the cables of that canvas and draws what is shown of some of them
 * only: those traced from a port, a cable or a card, those selected, and tags.
 */
export function CableLayer({ onBend }: CableLayerProps) {
  const mode = useCableMode();
  const canvas = useCanvasCables();
  useLayoutEffect(() => canvas.follow(mode), [canvas, mode]);
  useEffect(() => canvas.takeBends(onBend), [canvas, onBend]);
  useCableTracing();
  if (mode === 'direct') return null;
  return (
    <ViewportPortal>
      <ShownCables />
      {mode === 'tags' ? <EveryTag /> : <TracedTags />}
      <CableButtons />
    </ViewportPortal>
  );
}

// ─── Tracing ────────────────────────────────────────────────────────────────

const sameTrace = (a: Trace | null, b: Trace | null) => JSON.stringify(a) === JSON.stringify(b);

/** Follows the pointer and the keyboard over the canvas. One listener for all of it, so no cable or card has its own. */
function useCableTracing() {
  const canvas = useCanvasCables();
  const { connectionStore, viewportStore } = useReactFlowStoreApi();
  const { setCenter } = useReactFlow();
  const pane = useOptionsStore(state => state.domNode);
  useEffect(() => {
    if (!pane) return;
    let waiting: number | undefined;
    const trace = (next: Trace | null) => {
      window.clearTimeout(waiting);
      if (sameTrace(next, canvas.store.getState().trace)) return;
      if (next && 'device' in next) {
        canvas.trace(null);
        waiting = window.setTimeout(() => canvas.trace(next), CARD_DELAY_MS);
      } else {
        canvas.trace(next);
      }
    };
    const at = (target: EventTarget | null): Trace | null => {
      if (!(target instanceof Element)) return null;
      const port = target.closest<HTMLElement>('.react-flow__handle');
      if (port) return { port: `${port.dataset.nodeid}:${port.dataset.handleid}` };
      const cable = target.closest<HTMLElement | SVGElement>('[data-cable]');
      if (cable?.dataset.cable) return { cable: cable.dataset.cable };
      const edge = target.closest<SVGElement>('.react-flow__edge');
      const drawn = edge && canvas.store.getState().cables.get(edge.dataset.id ?? '');
      const bundle = drawn?.bundles[Number(target.closest<SVGElement>('[data-bundle]')?.dataset.bundle)];
      if (bundle) return { cables: bundle.cables };
      if (drawn) return { cable: drawn.key };
      const card = target.closest<HTMLElement>('.react-flow__node');
      return card?.dataset.id ? { device: card.dataset.id } : null;
    };
    const listening = new AbortController();
    const options = { signal: listening.signal, passive: true };
    pane.addEventListener(
      'pointerover',
      event => {
        // A finger has no place to rest: a tap selects, which shows the cables as well.
        if (event.pointerType === 'touch') return;
        const busy = event.buttons !== 0 || connectionStore.getState().connection.inProgress;
        trace(busy ? null : at(event.target));
      },
      options,
    );
    pane.addEventListener('pointerleave', () => trace(null), options);
    pane.addEventListener('pointerdown', () => trace(null), options);
    pane.addEventListener(
      'focusin',
      event => {
        if (!(event.target instanceof Element) || !event.target.matches(':focus-visible')) return;
        trace(at(event.target));
        // React Flow brings a card into view when the keyboard reaches it, but not a cable.
        const cable = canvas.store.getState().cables.get(event.target.closest<SVGElement>('.react-flow__edge')?.dataset.id ?? '');
        if (!cable || cable.inside) return;
        const { x, y } = middleOf(cable.points);
        const { transform, width, height } = viewportStore.getState();
        const [left, top, zoom] = transform;
        const isInView = x * zoom + left > 0 && x * zoom + left < width && y * zoom + top > 0 && y * zoom + top < height;
        if (!isInView) void setCenter(x, y, { zoom });
      },
      options,
    );
    pane.addEventListener('focusout', () => trace(null), options);
    // An attribute, set directly: state would render the canvas for every cable the pointer crosses.
    const unfollow = canvas.store.subscribe(({ traced }) => pane.toggleAttribute('data-tracing', traced.size > 0));
    return () => {
      window.clearTimeout(waiting);
      listening.abort();
      unfollow();
      pane.removeAttribute('data-tracing');
    };
  }, [canvas, connectionStore, viewportStore, setCenter, pane]);
}

// ─── What is drawn over the cables ──────────────────────────────────────────

/** The traced cables, else the selected ones, over all others. */
function ShownCables() {
  const shown = useCableState(
    useShallow(({ cables, traced, marked }): DrawnCable[] => {
      const list: DrawnCable[] = [];
      for (const id of traced.size > 0 ? traced : marked) {
        const cable = cables.get(id);
        // A cable inside a rack shows by itself that it is selected.
        if (cable && (traced.size > 0 || !cable.inside)) list.push(cable);
      }
      return list;
    }),
  );
  const canvas = useCanvasCables();
  const selected = useSelectedCable();
  const isBundled = useCableMode() === 'bundles';
  const lines = canvas.linesOf(shown);
  const halo = ({ key, d, look }: LitLine) => <path key={`${key}-halo`} className="cable cable-halo" d={d} strokeWidth={look.width + 6} />;
  return (
    <svg className="cable-overlay" data-hide-export="true">
      {/* A halo sets a cable off from those it crosses, but not from the bundle it comes out of. */}
      {isBundled && lines.map(halo)}
      {lines.map(line => (
        <Fragment key={line.key}>
          {!isBundled && halo(line)}
          <path className="cable" d={line.d} style={strokeOf(line.look, 1.25)} />
        </Fragment>
      ))}
      {shown.flatMap(({ id, look, ends }) => ends.map(end => <LitPort key={`${id} ${end.port}`} end={end} color={look.color} />))}
      {selected && <Grips cable={selected} />}
    </svg>
  );
}

/** The jack a shown cable is in, filled. Beside a rack there is none to fill. */
function LitPort({ end: { x, y, side, width }, color }: { end: DrawnEnd; color: string }) {
  if (width === 0 || side === 'left' || side === 'right') return null;
  const height = width * 0.75;
  return <rect x={x - width / 2} y={side === 'top' ? y : y - height} width={width} height={height} rx={1.5} style={{ fill: color }} />;
}

/** The one selected cable, when it is the only thing selected. */
function useSelectedCable(): DrawnCable | undefined {
  const id = useEdgesStore(state => {
    let only: string | undefined;
    for (const edge of state.edges) {
      if (!edge.selected) continue;
      if (only !== undefined) return undefined;
      only = edge.id;
    }
    return only;
  });
  const cable = useCableState(state => (id === undefined ? undefined : state.cables.get(id)));
  return cable?.inside ? undefined : cable;
}

/** What a selected cable is pulled by: one grip in the middle of each run. */
function Grips({ cable }: { cable: DrawnCable }) {
  const canvas = useCanvasCables();
  const bend = useCableBending();
  const isLocked = !useOptionsStore(state => state.nodesDraggable);
  const isTagged = useCableMode() === 'tags';
  // As large on the screen at any zoom.
  const scale = useViewportStore(state => 1 / Math.min(1.5, Math.max(0.4, state.transform[2])));
  if (isLocked || isTagged || !canvas.onBend) return null;
  return cable.points.slice(1).map((q, i) => {
    const p = cable.points[i];
    const level = Math.abs(p.y - q.y) < 0.01;
    if (Math.abs(p.x - q.x) + Math.abs(p.y - q.y) < SHORTEST_GRIPPED) return null;
    return (
      <g
        key={i}
        className="cable-grip nopan nodrag"
        data-level={level || undefined}
        transform={`translate(${(p.x + q.x) / 2} ${(p.y + q.y) / 2}) scale(${scale})`}
        onPointerDown={event => bend(event, cable, i + 1)}
      >
        <circle r={12} className="cable-grip-area" />
        <rect x={level ? -7 : -2.5} y={level ? -2.5 : -7} width={level ? 14 : 5} height={level ? 5 : 14} rx={2.5} />
      </g>
    );
  });
}

// ─── Tags ───────────────────────────────────────────────────────────────────

interface PortTag extends DrawnEnd {
  /** The cable it traces and selects: the first of several. */
  key: string;
  ids: readonly string[];
  color: string;
}

/** One tag for each port. The clients of an access point share the port of its radio, and a tag. */
function tagsOf(cables: Iterable<DrawnCable>, wanted: (cable: DrawnCable, end: DrawnEnd) => boolean = () => true): PortTag[] {
  const tags = new Map<string, PortTag>();
  for (const cable of cables) {
    if (cable.inside) continue;
    for (const end of cable.ends) {
      if (!wanted(cable, end)) continue;
      const own = tags.get(end.port);
      tags.set(
        end.port,
        own
          ? { ...own, far: `${own.far}, ${end.far}`, farPort: '', ids: [...own.ids, cable.id] }
          : { ...end, key: cable.key, ids: [cable.id], color: cable.look.color },
      );
    }
  }
  return [...tags.values()];
}

/** The text of a tag says where the cable leads; it is anchored at the port and grows away from it. */
function Tag({ tag, isOn }: { tag: PortTag; isOn?: boolean }) {
  return (
    <span
      className="cable-tag"
      data-side={tag.side}
      data-cable={tag.key}
      data-on={isOn || undefined}
      style={{ left: tag.x, top: tag.y, '--tag': tag.color } as CSSProperties}
    >
      <span>
        <b>{tag.far}</b> {tag.farPort}
        {tag.address && <i> {tag.address}</i>}
      </span>
    </span>
  );
}

/**
 * Where a traced cable leads: both ends of one cable or of the cable in one
 * port, and for a card or a bundle the far ends of its cables. Kept readable
 * when zoomed out, unless there are many.
 */
function TracedTags() {
  const device = useCableState(({ trace }) => (trace && 'device' in trace ? trace.device : null));
  const isBundle = useCableState(({ trace }) => !!trace && 'cables' in trace);
  const traced = useCableState(useShallow(({ cables, traced: ids }) => [...ids].flatMap(id => cables.get(id) ?? [])));
  const zoom = useViewportStore(state => state.transform[2]);
  const isOne = traced.length === 1;
  if (traced.length === 0 || (!isOne && zoom < FAR_ZOOM)) return null;
  // The cables of a bundle have one card or rack in common: that end says nothing new.
  const hub = isBundle ? traced[0].ends.find(({ box }) => traced.every(({ ends }) => ends.some(end => end.box === box)))?.box : undefined;
  const tags = tagsOf(traced, (cable, end) => isOne || (isBundle ? end.box !== hub : end.device !== device && !cable.look.power));
  return (
    <div className="cable-tags" data-hide-export="true" style={{ '--tag-scale': isOne ? Math.max(1, 1 / zoom) : 1 } as CSSProperties}>
      {tags.map(tag => (
        <Tag key={tag.port} tag={tag} />
      ))}
    </div>
  );
}

/** Tags instead of cables: every port says where its cable leads. A click selects the cable. */
function EveryTag() {
  const cables = useCableState(state => state.cables);
  const shown = useCableState(({ traced, marked }) => (traced.size > 0 ? traced : marked));
  const { optionsStore } = useReactFlowStoreApi();
  const tags = useMemo(() => tagsOf(cables.values()), [cables]);
  return (
    <div
      className="cable-tags is-every"
      onClick={event => {
        const key = (event.target as Element).closest<HTMLElement>('[data-cable]')?.dataset.cable;
        const tag = tags.find(entry => entry.key === key);
        const { elementsSelectable, addSelectedEdges } = optionsStore.getState();
        if (tag && elementsSelectable) addSelectedEdges([tag.ids[0]]);
      }}
    >
      {tags.map(tag => (
        <Tag key={tag.port} tag={tag} isOn={tag.ids.some(id => shown.has(id))} />
      ))}
    </div>
  );
}

// ─── The buttons of a selected cable ────────────────────────────────────────

/** What the selected cable is, and the buttons that change it, where it was clicked. */
function CableButtons() {
  const cable = useSelectedCable();
  return cable ? <ButtonsOf key={cable.key} cable={cable} /> : null;
}

function ButtonsOf({ cable }: { cable: DrawnCable }) {
  const canvas = useCanvasCables();
  const edge = useEdgesStore(state => state.edgeLookup.get(cable.id));
  const pressed = useCableState(state => (state.pressed?.key === cable.key ? state.pressed : null));
  const isBending = useCableState(state => state.bending !== null);
  const [isOpen, setIsOpen] = useState(false);
  if (!edge || isBending) return null;
  const at = pressed?.at ?? middleOf(cable.points);
  const { kind, speed, standard, direction } = cableFacts(edge.data);
  const [from, to] = cable.ends;
  const what = kind === 'power' ? 'Power' : kind === 'vpn' ? 'VPN tunnel' : kind === 'wireless' ? standard : speed;
  return (
    <EdgeToolbar
      edgeId={cable.id}
      isVisible
      x={at.x}
      y={at.y}
      alignY="bottom"
      className="nodrag nopan pb-2"
      style={{ zIndex: TOOLBAR_Z }}
      data-hide-export="true"
      onPointerDown={event => event.stopPropagation()}
    >
      <div className="relative flex items-center gap-1 rounded-md border bg-background p-1 pl-2 text-xs">
        <span className="mr-1 whitespace-nowrap">
          <b className="font-medium">{to.far}</b> <span className="text-muted-foreground">{to.farPort}</span>
          <span className="text-muted-foreground"> to </span>
          <b className="font-medium">{from.far}</b> <span className="text-muted-foreground">{from.farPort}</span>
          <span className="app-figure ml-2 text-muted-foreground">
            {[what, cable.look.mismatch ? 'VLAN mismatch' : '', direction !== 'auto' ? direction.toUpperCase() : ''].filter(Boolean).join(' · ')}
          </span>
        </span>
        {kind !== 'power' && (
          <CableSettings id={cable.id} data={edge.data} source={edge.source} target={edge.target} open={isOpen} onOpenChange={setIsOpen} />
        )}
        {cable.bent && canvas.onBend && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6 rounded-full border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => canvas.onBend?.(cable.id, null)}
            title="Undo the bends of this cable"
            aria-label="Undo the bends of this cable"
          >
            <RotateCcw className="size-3" />
          </Button>
        )}
        <DeleteCable id={cable.id} />
        {pressed?.wheel && (
          <div className="absolute bottom-0 left-1/2">
            <MediumWheel id={cable.id} data={edge.data} onDone={() => canvas.press(cable.key, pressed.at)} />
          </div>
        )}
      </div>
    </EdgeToolbar>
  );
}
