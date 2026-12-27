import { useMemo, useRef } from 'react';
import {
  ReactFlow,
  Controls,
  MiniMap,
  type Node,
  type Edge,
  type Connection,
  type OnNodesChange,
  type OnEdgesChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Build } from '../api/builds';
import { HardwareNode } from './hardware-node';
import { RackNode } from './rack-node';
import { CanvasGrid } from './canvas-grid';
import { CustomEdge } from './custom-edge';
import { useCanvasMoving } from '../hooks/use-canvas-moving';
import { flowOfBuild } from '../lib/shared-flow';

const nodeTypes = { hardware: HardwareNode, rack: RackNode };
const edgeTypes = { custom: CustomEdge };

type SharedCanvasProps = {
  nodes: Node[];
  edges: Edge[];
  editable: boolean;
  onNodesChange?: OnNodesChange<Node>;
  onEdgesChange?: OnEdgesChange<Edge>;
  onConnect?: (connection: Connection) => void;
};

/** The canvas of a page outside the builder: a shared link, a gallery entry. */
export function SharedCanvas({ nodes, edges, editable, onNodesChange, onEdgesChange, onConnect }: SharedCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const canvasMoving = useCanvasMoving(canvasRef);
  return (
    <div className="flex-1 min-h-0" ref={canvasRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={editable ? onConnect : undefined}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable={editable}
        deleteKeyCode={editable ? 'Delete' : null}
        fitView
        onMoveStart={canvasMoving.onMoveStart}
        onMoveEnd={canvasMoving.onMoveEnd}
        proOptions={{ hideAttribution: false }}
      >
        <CanvasGrid color="#91919a" opacity={1} />
        <Controls showInteractive={false} />
        <MiniMap />
      </ReactFlow>
    </div>
  );
}

/** A build drawn as it is, for looking at only. */
export function ReadOnlyCanvas({ build }: { build: Build }) {
  const flow = useMemo(() => flowOfBuild(build), [build]);
  return <SharedCanvas nodes={flow.nodes} edges={flow.edges} editable={false} />;
}
