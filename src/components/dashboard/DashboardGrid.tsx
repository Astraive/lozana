import { lazy, Suspense, useCallback, useState, type DragEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDashboardStore } from "@/stores/dashboard.store";
import { PanelRenderer } from "@/components/panels/PanelRenderer";
import { PanelLayoutProvider } from "@/components/panels/PanelLayoutContext";
import { Button } from "@/components/ui/button";
import { Plus, LayoutGrid } from "lucide-react";
import type { Dashboard, Panel } from "@/types/dashboard";
import { createDraftPanel } from "./new-panel";

const PanelEditorModal = lazy(() =>
  import("./PanelEditorModal").then((mod) => ({
    default: mod.PanelEditorModal,
  }))
);

interface DashboardGridProps {
  dashboard: Dashboard;
  onEditPanel?: (panel: Panel) => void;
}

export function DashboardGrid({ dashboard, onEditPanel }: DashboardGridProps) {
  const {
    isEditingLayout,
    addPanelToActiveDashboard,
    updatePanelInActiveDashboard,
    removePanelFromActiveDashboard,
    duplicatePanelInActiveDashboard,
    reorderPanelsInActiveDashboard,
  } = useDashboardStore(
    useShallow((s) => ({
      isEditingLayout: s.isEditingLayout,
      addPanelToActiveDashboard: s.addPanelToActiveDashboard,
      updatePanelInActiveDashboard: s.updatePanelInActiveDashboard,
      removePanelFromActiveDashboard: s.removePanelFromActiveDashboard,
      duplicatePanelInActiveDashboard: s.duplicatePanelInActiveDashboard,
      reorderPanelsInActiveDashboard: s.reorderPanelsInActiveDashboard,
    }))
  );

  const [editingPanel, setEditingPanel] = useState<Panel | null>(null);
  const [isCreatingDraft, setIsCreatingDraft] = useState(false);
  const [editorModalOpen, setEditorModalOpen] = useState(false);
  const [draggedPanelId, setDraggedPanelId] = useState<string | null>(null);
  const [dragOverPanelId, setDragOverPanelId] = useState<string | null>(null);

  const handleOpenEdit = useCallback(
    (panel: Panel) => {
      setIsCreatingDraft(false);
      setEditingPanel(panel);
      setEditorModalOpen(true);
      if (onEditPanel) onEditPanel(panel);
    },
    [onEditPanel]
  );

  const handleSavePanel = useCallback(
    (updated: Panel) => {
      if (isCreatingDraft) {
        const { id: _draftId, ...panelPayload } = updated;
        void _draftId;
        addPanelToActiveDashboard(panelPayload);
      } else {
        updatePanelInActiveDashboard(updated.id, updated);
      }
      setIsCreatingDraft(false);
      setEditingPanel(null);
    },
    [isCreatingDraft, addPanelToActiveDashboard, updatePanelInActiveDashboard]
  );

  const handleAddDefaultPanel = () => {
    setIsCreatingDraft(true);
    setEditingPanel(createDraftPanel());
    setEditorModalOpen(true);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, panelId: string) => {
    if (!isEditingLayout) return;
    setDraggedPanelId(panelId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", panelId);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, targetPanelId: string) => {
    if (!isEditingLayout || !draggedPanelId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverPanelId !== targetPanelId) {
      setDragOverPanelId(targetPanelId);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetPanelId: string) => {
    if (!isEditingLayout) return;
    event.preventDefault();
    const sourcePanelId = draggedPanelId || event.dataTransfer.getData("text/plain");
    const fromIndex = dashboard.panels.findIndex((p) => p.id === sourcePanelId);
    const toIndex = dashboard.panels.findIndex((p) => p.id === targetPanelId);
    if (fromIndex !== -1 && toIndex !== -1 && fromIndex !== toIndex) {
      reorderPanelsInActiveDashboard(fromIndex, toIndex);
    }
    setDraggedPanelId(null);
    setDragOverPanelId(null);
  };

  const handleDragEnd = () => {
    setDraggedPanelId(null);
    setDragOverPanelId(null);
  };

  // Helper to map width (1-12) to Tailwind grid col span classes
  const getColSpanClass = (w = 6) => {
    switch (w) {
      case 1:
        return "col-span-12 md:col-span-1";
      case 2:
        return "col-span-12 md:col-span-2";
      case 3:
        return "col-span-12 sm:col-span-6 md:col-span-3";
      case 4:
        return "col-span-12 sm:col-span-6 md:col-span-4";
      case 5:
        return "col-span-12 md:col-span-5";
      case 6:
        return "col-span-12 md:col-span-6";
      case 7:
        return "col-span-12 md:col-span-7";
      case 8:
        return "col-span-12 md:col-span-8";
      case 9:
        return "col-span-12 md:col-span-9";
      case 10:
        return "col-span-12 md:col-span-10";
      case 11:
        return "col-span-12 md:col-span-11";
      case 12:
      default:
        return "col-span-12";
    }
  };

  // Helper to map height (1-12) to min-height classes
  const getHeightClass = (h = 4, type = "timeseries") => {
    if (type === "stat" && h <= 3) return "min-h-[140px]";
    if (h <= 3) return "min-h-[180px]";
    if (h <= 4) return "min-h-[260px]";
    if (h <= 6) return "min-h-[360px]";
    return "min-h-[460px]";
  };

  return (
    <div className="space-y-4">
      {dashboard.panels.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 border-2 border-dashed border-border rounded-xl space-y-3 text-center bg-card/40">
          <LayoutGrid className="h-10 w-10 text-muted-foreground/60" />
          <div>
            <h2 className="text-sm font-semibold">No panels in this dashboard</h2>
            <p className="text-xs text-muted-foreground">
              Add your first visualization panel to start monitoring wide events
            </p>
          </div>
          <Button size="sm" onClick={handleAddDefaultPanel} className="gap-1.5 text-xs">
            <Plus className="h-3.5 w-3.5" />
            Add First Panel
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-4">
          {dashboard.panels.map((panel, index) => {
            const isDragging = draggedPanelId === panel.id;
            const isDragOver = dragOverPanelId === panel.id && draggedPanelId !== panel.id;
            return (
              <div
                key={panel.id}
                draggable={isEditingLayout}
                onDragStart={(e) => handleDragStart(e, panel.id)}
                onDragOver={(e) => handleDragOver(e, panel.id)}
                onDrop={(e) => handleDrop(e, panel.id)}
                onDragEnd={handleDragEnd}
                className={`${getColSpanClass(panel.position.w)} ${getHeightClass(
                  panel.position.h,
                  panel.type
                )} flex flex-col transition-opacity ${isDragging ? "opacity-50" : ""}`}
              >
                <PanelLayoutProvider
                  value={{
                    index,
                    totalPanels: dashboard.panels.length,
                    isDragging,
                    isDragOver,
                    onMoveBackward: () => reorderPanelsInActiveDashboard(index, index - 1),
                    onMoveForward: () => reorderPanelsInActiveDashboard(index, index + 1),
                    onResizeWidth: (w) =>
                      updatePanelInActiveDashboard(panel.id, {
                        position: { ...panel.position, w },
                      }),
                    onResizeHeight: (h) =>
                      updatePanelInActiveDashboard(panel.id, {
                        position: { ...panel.position, h },
                      }),
                  }}
                >
                  <PanelRenderer
                    panel={panel}
                    onEdit={handleOpenEdit}
                    onDelete={removePanelFromActiveDashboard}
                    onDuplicate={duplicatePanelInActiveDashboard}
                  />
                </PanelLayoutProvider>
              </div>
            );
          })}
        </div>
      )}

      {/* Panel Editor Modal */}
      {editorModalOpen && (
        <Suspense fallback={null}>
          <PanelEditorModal
            panel={editingPanel}
            open={editorModalOpen}
            onOpenChange={(open) => {
              setEditorModalOpen(open);
              if (!open) {
                setIsCreatingDraft(false);
                setEditingPanel(null);
              }
            }}
            onSave={handleSavePanel}
          />
        </Suspense>
      )}
    </div>
  );
}
