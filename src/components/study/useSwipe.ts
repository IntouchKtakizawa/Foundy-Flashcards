import { useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';

interface SwipeOptions {
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  /** Minimum horizontal travel in px before a swipe counts. */
  threshold?: number;
  /** Follow the finger with a small translate while dragging. */
  animate?: boolean;
}

/**
 * Horizontal swipe for touch and pen (mouse drags are ignored so text can be
 * selected). Mostly-vertical movement is left to the browser for scrolling, and
 * the click that ends a swipe is swallowed so it doesn't also flip the card.
 */
export function useSwipe({ onSwipeLeft, onSwipeRight, threshold = 56, animate = true }: SwipeOptions) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);
  const [offset, setOffset] = useState(0);

  const reset = () => {
    start.current = null;
    setOffset(0);
  };

  const handlers = {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      swiped.current = false;
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const s = start.current;
      if (!s || s.id !== e.pointerId || !animate) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.abs(dx) > Math.abs(dy)) setOffset(Math.max(-120, Math.min(120, dx * 0.6)));
    },
    onPointerUp: (e: ReactPointerEvent) => {
      const s = start.current;
      reset();
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.5) {
        swiped.current = true;
        if (dx < 0) onSwipeLeft();
        else onSwipeRight();
      }
    },
    onPointerCancel: reset,
    onClickCapture: (e: ReactMouseEvent) => {
      if (swiped.current) {
        swiped.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };

  /** Let the browser keep vertical scrolling but hand horizontal moves to us. */
  const style = { touchAction: 'pan-y' as const, transform: offset ? `translateX(${offset}px)` : undefined, transition: offset ? 'none' : 'transform 0.18s ease-out' };

  return { handlers, style };
}
