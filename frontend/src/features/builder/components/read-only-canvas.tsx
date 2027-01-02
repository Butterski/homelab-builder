import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ReactFlow,
  Controls,
  MiniMap,
  useNodesState,
  useNodesStore,
  useReactFlow,
  useViewportStore,
  type Node,
  type Edge,
  type Connection,
  type OnNodesChange,
  type OnEdgesChange,
  type NodesStore,
  type ViewportStore,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import type { Build } from '../api/builds';
import { HardwareNode } from './hardware-node';
import { RackCardNode } from './classic-rack-node';
import { CableLayer } from './cable-layer';
import { CanvasGrid } from './canvas-grid';
import { CustomEdge } from './custom-edge';
import { useCanvasMoving } from '../hooks/use-canvas-moving';
import type { Point } from '../lib/layout';
import { onNodePointerIn, onNodePointerOut } from '../lib/hovered-node';
import { flowOfBuild } from '../lib/shared-flow';

const nodeTypes = { hardware: HardwareNode, rack: RackCardNode };
const edgeTypes = { custom: CustomEdge };

/** Room left around the build when it is fitted into view. */
const FIT_PADDING = '3%';

/** The minimap takes too much of a phone's canvas; it is shown from this width on. */
const WIDE_QUERY = '(min-width: 768px)';

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * Where the measured cards stand, as one string that changes when they do;
 * empty while a card is still unmeasured.
 */
function measuredExtent(state: NodesStore): string {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const node of state.nodeLookup.values()) {
    const { width, height } = node.measured;
    if (!width || !height) return '';
    const { x, y } = node.internals.positionAbsolute;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  if (left === Infinity) return '';
  return `${left},${top},${right},${bottom}`;
}

const canvasSize = (state: ViewportStore) => `${state.width},${state.height}`;

/**
 * Fits the whole build into view once every card has its real size, and again
 * when a card or the canvas changes size. It is mounted only until the reader
 * first touches the canvas, so it never takes the view back from them.
 */
function FitWhenMeasured() {
  const { fitView } = useReactFlow();
  const extent = useNodesStore(measuredExtent);
  const size = useViewportStore(canvasSize);
  useEffect(() => {
    if (extent) void fitView({ padding: FIT_PADDING });
  }, [extent, size, fitView]);
  return null;
}

type SharedCanvasProps = {
  nodes: Node[];
  edges: Edge[];
  editable: boolean;
  onNodesChange?: OnNodesChange<Node>;
  onEdgesChange?: OnEdgesChange<Edge>;
  onConnect?: (connection: Connection) => void;
  /** Keeps the corners given to a cable by hand. */
  onBend?: (id: string, bends: Point[] | null) => void;
};

/** The canvas of a page outside the builder: a shared link, a gallery entry. */
export function SharedCanvas({ nodes, edges, editable, onNodesChange, onEdgesChange, onConnect, onBend }: SharedCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const canvasMoving = useCanvasMoving(canvasRef);
  const wide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => true,
  );
  const [fitting, setFitting] = useState(true);
  const stopFitting = fitting ? () => setFitting(false) : undefined;
  return (
    <div
      className="flex-1 min-h-0"
      ref={canvasRef}
      onPointerDownCapture={stopFitting}
      onWheelCapture={stopFitting}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={editable ? onConnect : undefined}
        // With these a card takes the pointer also where nothing can be selected, so its cables are traced.
        onNodeMouseEnter={onNodePointerIn}
        onNodeMouseLeave={onNodePointerOut}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable={editable}
        deleteKeyCode={editable ? 'Delete' : null}
        minZoom={0.05}
        onMoveStart={canvasMoving.onMoveStart}
        onMoveEnd={canvasMoving.onMoveEnd}
        proOptions={{ hideAttribution: false }}
      >
        {fitting && <FitWhenMeasured />}
        <CanvasGrid color="#91919a" opacity={1} />
        <CableLayer onBend={onBend} />
        <Controls showInteractive={false} />
        {wide && (
          <MiniMap
            className="rounded-md border"
            bgColor="var(--card)"
            nodeColor="var(--muted-foreground)"
            nodeStrokeColor="transparent"
            maskColor="color-mix(in oklab, var(--background) 60%, transparent)"
            maskStrokeColor="var(--border)"
          />
        )}
      </ReactFlow>
    </div>
  );
}

/** A build drawn as it is, for looking at only. */
export function ReadOnlyCanvas({ build }: { build: Build }) {
  const flow = useMemo(() => flowOfBuild(build), [build]);
  // The sizes React Flow measures come back as changes; the minimap draws
  // only cards whose size it knows.
  const [nodes, setNodes, onNodesChange] = useNodesState(flow.nodes);
  const [shownFlow, setShownFlow] = useState(flow);
  if (shownFlow !== flow) {
    setShownFlow(flow);
    setNodes(flow.nodes);
  }
  return <SharedCanvas nodes={nodes} edges={flow.edges} editable={false} onNodesChange={onNodesChange} />;
}
