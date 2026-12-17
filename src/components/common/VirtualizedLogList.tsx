import type { RefObject, ReactNode, UIEventHandler } from "react";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";

export interface VirtualizedLogListProps<T> {
  items: readonly T[];
  estimateSize: number;
  overscan?: number;
  rowGap?: number;
  getItemKey: (item: T, index: number) => string | number;
  renderRow: (item: T, index: number) => ReactNode;
  emptyState: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll?: UIEventHandler<HTMLDivElement>;
  className?: string;
}

const DEFAULT_INITIAL_RECT = { width: 0, height: 400 };

export function VirtualizedLogList<T>({
  items,
  estimateSize,
  overscan = 10,
  rowGap = 0,
  getItemKey,
  renderRow,
  emptyState,
  scrollRef,
  onScroll,
  className,
}: VirtualizedLogListProps<T>) {
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan,
    gap: rowGap,
    initialRect: DEFAULT_INITIAL_RECT,
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) => {
        if (rect.height > 0 || rect.width > 0) {
          cb(rect);
        }
      }),
    getItemKey: (index) => {
      const item = items[index];
      return item !== undefined ? getItemKey(item, index) : index;
    },
  });

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div ref={scrollRef} onScroll={onScroll} className={className}>
      {items.length === 0 ? (
        emptyState
      ) : (
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualItems.map((virtualRow) => {
            const item = items[virtualRow.index];
            if (item === undefined) return null;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {renderRow(item, virtualRow.index)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
