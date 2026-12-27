import { useState } from "react"
import { useBuilderStore } from "../store/builder-store"
import { Button } from "../../../components/ui/button"
import { Trash2, HardDrive, Cpu, ScanLine, CircuitBoard, Component, Zap, Archive, Pencil, Layers } from "lucide-react"
import type { ComponentType, HardwareComponent } from "../../../types"
import { assetLinkOf } from "../../../lib/asset-link"
import { ComponentDetailsDialog } from "./component-details-dialog"
import { ConfirmDialog } from "../../../components/ui/confirm-dialog"
import { formatStorage } from "../../../lib/format"
import { hardwareTypeName } from "../../../lib/hardware-taxonomy"
import { capacityGb } from "../lib/storage"
import { SECTION_HEADING } from "./panel-styles"

const COMPONENT_ICONS: Partial<Record<ComponentType, React.ElementType>> = {
    ram: Layers,
    disk: HardDrive,
    gpu: ScanLine,
    cpu: Cpu,
    hba: CircuitBoard,
    pcie: Component,
    ups: Zap,
    minipc: Cpu,
    sbc: Cpu,
    server: Archive,
    nas: Archive,
    router: Component,
    switch: Component,
    // Add others if needed
}

interface Props {
    nodeId: string
}

export function InternalComponentManager({ nodeId }: Props) {
    const hardwareNodes = useBuilderStore(state => state.hardwareNodes)
    const removeInternalComponent = useBuilderStore(state => state.removeInternalComponent)
    const updateInternalComponent = useBuilderStore(state => state.updateInternalComponent)
    const node = hardwareNodes.find(n => n.id === nodeId)
    const components = node?.internal_components || []
    
    const [editingComponent, setEditingComponent] = useState<HardwareComponent | null>(null)
    const [deletingCompId, setDeletingCompId] = useState<string | null>(null)

    if (components.length === 0) return null

    return (
        <div className="space-y-3 pt-4 border-t">
            <div className="flex items-center justify-between">
                <h4 className={SECTION_HEADING}>
                    Components ({components.length})
                </h4>
            </div>

            <div className="space-y-2">
                {components.map(comp => {
                    const Icon = COMPONENT_ICONS[comp.type] || Component
                    return (
                        <div key={comp.id} className="flex items-start gap-2 rounded-lg border bg-background/60 p-2.5 group">
                            <div className="mt-0.5 shrink-0">
                                <Icon className="size-3.5 text-muted-foreground" />
                            </div>
                            <button
                              type="button"
                              className="flex-1 min-w-0 cursor-pointer text-left bg-transparent border-none p-0"
                              onClick={() => setEditingComponent(comp)}
                            >
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-semibold truncate hover:underline underline-offset-2 decoration-muted-foreground/50">
                                        {comp.name}
                                    </span>
                                    <span className="shrink-0 text-[11px] text-muted-foreground">
                                        {hardwareTypeName(comp.type)}
                                    </span>
                                </div>
                                <div className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground truncate">
                                    {comp.details?.model && <span>{comp.details.model}</span>}
                                    {comp.details?.cpu && <span>{comp.details.cpu} cores</span>}
                                    {comp.details?.ram && <span>{comp.details.ram} {comp.type === 'gpu' ? 'VRAM' : ''}</span>}
                                    {comp.details?.storage && (
                                        <span>{capacityGb(comp.details.storage) > 0 ? formatStorage(capacityGb(comp.details.storage)) : comp.details.storage}</span>
                                    )}
                                    {Number(comp.details?.inventory_quantity) > 1 && (
                                        <span>× {Number(comp.details?.inventory_quantity)}</span>
                                    )}
                                </div>
                            </button>
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-6 text-muted-foreground hover:text-primary"
                                    onClick={() => setEditingComponent(comp)}
                                    title="Edit component"
                                >
                                    <Pencil className="size-3" />
                                </Button>
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-6 text-muted-foreground hover:text-destructive"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setDeletingCompId(comp.id);
                                    }}
                                    title="Remove component"
                                >
                                    <Trash2 className="size-3" />
                                </Button>
                            </div>
                        </div>
                    )
                })}
            </div>

            {/* Edit Dialog */}
            {editingComponent && (
                <ComponentDetailsDialog
                    open={true}
                    onOpenChange={(v) => !v && setEditingComponent(null)}
                    initialType={editingComponent.type}
                    initialName={editingComponent.name}
                    initialDetails={editingComponent.details}
                    onConfirm={(data) => {
                        updateInternalComponent(nodeId, editingComponent.id, {
                            name: data.name,
                            // The form rewrites the figures; which item of the
                            // owner's inventory the component is stays.
                            details: { ...assetLinkOf(editingComponent.details), ...data.details }
                        })
                        setEditingComponent(null)
                    }}
                />
            )}

            {/* Delete Confirm Dialog */}
            <ConfirmDialog
                open={deletingCompId !== null}
                onOpenChange={(v) => !v && setDeletingCompId(null)}
                title="Remove component?"
                description="This action cannot be undone."
                confirmLabel="Remove"
                onConfirm={() => {
                    if (deletingCompId) removeInternalComponent(nodeId, deletingCompId)
                    setDeletingCompId(null)
                }}
            />
        </div>
    )
}
