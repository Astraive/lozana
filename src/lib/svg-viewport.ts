import { useCallback, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export interface ViewportBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface UseSvgViewportOptions {
  baseWidth: number;
  baseHeight: number;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
}

export function computeViewportBounds(
  baseWidth: number,
  baseHeight: number,
  zoom: number,
  panX: number,
  panY: number
): ViewportBounds {
  const width = baseWidth / zoom;
  const height = baseHeight / zoom;
  const minX = (baseWidth - width) / 2 - panX;
  const minY = (baseHeight - height) / 2 - panY;
  return {
    minX,
    minY,
    maxX: minX + width,
    maxY: minY + height,
    width,
    height,
  };
}

export function isPointInViewport(
  x: number,
  y: number,
  bounds: ViewportBounds,
  margin: number
): boolean {
  return (
    x >= bounds.minX - margin &&
    x <= bounds.maxX + margin &&
    y >= bounds.minY - margin &&
    y <= bounds.maxY + margin
  );
}

export function isEdgeInViewport(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bounds: ViewportBounds,
  margin: number
): boolean {
  return (
    Math.max(x1, x2) >= bounds.minX - margin &&
    Math.min(x1, x2) <= bounds.maxX + margin &&
    Math.max(y1, y2) >= bounds.minY - margin &&
    Math.min(y1, y2) <= bounds.maxY + margin
  );
}

interface DragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
  moved: boolean;
}

export function useSvgViewport({
  baseWidth,
  baseHeight,
  minZoom = 0.5,
  maxZoom = 3,
  zoomStep = 0.25,
}: UseSvgViewportOptions) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  const bounds = useMemo(
    () => computeViewportBounds(baseWidth, baseHeight, zoom, pan.x, pan.y),
    [baseWidth, baseHeight, zoom, pan.x, pan.y]
  );

  const viewBox = `${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`;
  const zoomPercent = Math.round(zoom * 100);

  const zoomIn = useCallback(() => {
    setZoom((z) => Math.min(maxZoom, Math.round((z + zoomStep) * 100) / 100));
  }, [maxZoom, zoomStep]);

  const zoomOut = useCallback(() => {
    setZoom((z) => Math.max(minZoom, Math.round((z - zoomStep) * 100) / 100));
  }, [minZoom, zoomStep]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      setZoom((z) =>
        Math.min(maxZoom, Math.max(minZoom, Math.round(z * factor * 100) / 100))
      );
    },
    [maxZoom, minZoom]
  );

  const setViewport = useCallback(
    (nextZoom: number, nextPan: { x: number; y: number }) => {
      const clampedZoom = Math.min(
        maxZoom,
        Math.max(minZoom, Math.round(nextZoom * 100) / 100)
      );
      setZoom(clampedZoom);
      setPan(nextPan);
    },
    [maxZoom, minZoom]
  );

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      suppressClickRef.current = false;
      dragRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        moved: false,
      };
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore in environments without pointer capture support
      }
    },
    [pan.x, pan.y]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (!drag.moved && Math.abs(dx) <= 2 && Math.abs(dy) <= 2) {
        return;
      }

      drag.moved = true;
      suppressClickRef.current = true;

      const rect = e.currentTarget.getBoundingClientRect();
      const scaleX = rect.width > 0 ? bounds.width / rect.width : 1 / zoom;
      const scaleY = rect.height > 0 ? bounds.height / rect.height : 1 / zoom;

      setPan({
        x: drag.startPanX + dx * scaleX,
        y: drag.startPanY + dy * scaleY,
      });
    },
    [bounds.width, bounds.height, zoom]
  );

  const endDrag = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // Ignore in environments without pointer capture support
    }
  }, []);

  const handleClickCapture = useCallback((e: React.MouseEvent<SVGSVGElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.stopPropagation();
    }
  }, []);

  return {
    zoom,
    zoomPercent,
    pan,
    bounds,
    viewBox,
    isDragging,
    canZoomIn: zoom < maxZoom,
    canZoomOut: zoom > minZoom,
    zoomIn,
    zoomOut,
    zoomBy,
    setViewport,
    resetView,
    svgHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onClickCapture: handleClickCapture,
    },
  };
}
