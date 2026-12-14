import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import styles from './ChatResizeHandle.module.css';
import { DEFAULT_CHAT_WIDTH, MIN_CHAT_WIDTH } from './use-chat-width';

/** How far an arrow key moves the drawer's edge, in pixels. */
const KEY_STEP = 16;
/** How far an arrow key with Shift moves it, in pixels. */
const BIG_KEY_STEP = 64;
/** How far the pointer must travel before a press counts as a drag, so a double click after one doesn't reset it. */
const DRAG_THRESHOLD = 3;
/** Set on the page while a drag runs, so text isn't selected and the cursor stays a resize cursor everywhere. */
const RESIZING_ATTRIBUTE = 'data-chat-resizing';

interface Drag {
  pointerId: number;
  startX: number;
  startWidth: number;
  width: number;
}

function markResizing(isResizing: boolean): void {
  document.documentElement.toggleAttribute(RESIZING_ATTRIBUTE, isResizing);
}

/**
 * The chat drawer's left edge, which the person drags to make it wider or narrower. The arrow keys move it too, Shift
 * for bigger steps, Home and End to its narrowest and widest; a double click puts it back to its default width.
 */
export function ChatResizeHandle({
  width,
  maxWidth,
  controls,
  onPreview,
  onCommit,
}: {
  width: number;
  maxWidth: number;
  /** The id of the drawer the handle resizes. */
  controls: string;
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
}) {
  const dragRef = useRef<Drag | null>(null);
  const hasMovedRef = useRef(false);

  useEffect(() => () => markResizing(false), []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, width };
    hasMovedRef.current = false;
    markResizing(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const travelled = drag.startX - event.clientX;
    if (Math.abs(travelled) > DRAG_THRESHOLD) hasMovedRef.current = true;
    drag.width = drag.startWidth + travelled;
    onPreview(drag.width);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    markResizing(false);
    if (hasMovedRef.current) onCommit(drag.width);
    else onPreview(drag.startWidth);
  }

  function onDoubleClick() {
    if (!hasMovedRef.current) onCommit(DEFAULT_CHAT_WIDTH);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? BIG_KEY_STEP : KEY_STEP;
    const next: Partial<Record<string, number>> = {
      ArrowLeft: width + step,
      ArrowRight: width - step,
      Home: MIN_CHAT_WIDTH,
      End: maxWidth,
    };
    const target = next[event.key];
    if (target === undefined) return;
    event.preventDefault();
    onCommit(target);
  }

  return (
    <div
      className={styles.handle}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      aria-controls={controls}
      aria-valuemin={MIN_CHAT_WIDTH}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    />
  );
}
