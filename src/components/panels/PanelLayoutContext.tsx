import { createContext, useContext } from "react";

export interface PanelLayoutContextValue {
  index: number;
  totalPanels: number;
  isDragging: boolean;
  isDragOver: boolean;
  onMoveBackward: () => void;
  onMoveForward: () => void;
  onResizeWidth: (width: number) => void;
  onResizeHeight: (height: number) => void;
}

const PanelLayoutContext = createContext<PanelLayoutContextValue | null>(null);

export const PanelLayoutProvider = PanelLayoutContext.Provider;

export function usePanelLayout(): PanelLayoutContextValue | null {
  return useContext(PanelLayoutContext);
}
