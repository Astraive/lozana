import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

export interface SvgNodeA11yProps {
  role: "button";
  tabIndex: number;
  "aria-pressed": boolean;
  "aria-label": string;
  onFocus: () => void;
  onBlur: () => void;
  onKeyDown: (e: KeyboardEvent<SVGGElement>) => void;
}

/**
 * Shared roving-tabIndex keyboard navigation hook for interactive SVG node graphs.
 * Supports ArrowRight/ArrowDown (next), ArrowLeft/ArrowUp (previous), Home/End,
 * and Enter/Space activation, plus focus-ring tracking for WCAG 2.1.1 & 2.4.7.
 */
export function useSvgGraphKeyboard(nodeCount: number) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const nodeRefs = useRef<(SVGGElement | null)[]>([]);

  const clampedActive = nodeCount > 0 ? Math.min(activeIndex, nodeCount - 1) : 0;

  const setNodeRef = useCallback((index: number) => {
    return (el: SVGGElement | null) => {
      nodeRefs.current[index] = el;
    };
  }, []);

  const focusNode = useCallback(
    (nextIndex: number) => {
      if (nodeCount <= 0) return;
      const wrapped = ((nextIndex % nodeCount) + nodeCount) % nodeCount;
      setActiveIndex(wrapped);
      setFocusedIndex(wrapped);
      nodeRefs.current[wrapped]?.focus();
    },
    [nodeCount],
  );

  const getNodeA11yProps = useCallback(
    (
      index: number,
      options: {
        label: string;
        pressed: boolean;
        onSelect: () => void;
      },
    ): SvgNodeA11yProps => ({
      role: "button",
      tabIndex: index === clampedActive ? 0 : -1,
      "aria-pressed": options.pressed,
      "aria-label": options.label,
      onFocus: () => {
        setActiveIndex(index);
        setFocusedIndex(index);
      },
      onBlur: () => {
        setFocusedIndex((prev) => (prev === index ? null : prev));
      },
      onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
        switch (e.key) {
          case "ArrowRight":
          case "ArrowDown":
            e.preventDefault();
            focusNode(index + 1);
            break;
          case "ArrowLeft":
          case "ArrowUp":
            e.preventDefault();
            focusNode(index - 1);
            break;
          case "Home":
            e.preventDefault();
            focusNode(0);
            break;
          case "End":
            e.preventDefault();
            focusNode(nodeCount - 1);
            break;
          case "Enter":
          case " ":
            e.preventDefault();
            options.onSelect();
            break;
          default:
            break;
        }
      },
    }),
    [clampedActive, focusNode, nodeCount],
  );

  return {
    activeIndex: clampedActive,
    focusedIndex,
    setNodeRef,
    getNodeA11yProps,
  };
}
