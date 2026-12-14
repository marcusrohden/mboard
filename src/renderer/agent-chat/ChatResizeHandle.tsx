import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import styles from './ChatResizeHandle.module.css';
import { DEFAULT_CHAT_WIDTH, MIN_CHAT_WIDTH, maxChatWidth } from './use-chat-width';

/** How far an arrow key moves the drawer's edge, and Shift with it, in pixels. */
const KEY_STEP = 16;
const BIG_KEY_STEP = 64;

interface Drag {
  pointerId: number;
  startX: number;
  startWidth: number;
  width: number;
}

/**
 * The chat drawer's left edge, which the person drags to make it wider or narrower. The arrow keys move it too, Shift
 * for bigger steps, Home and End to its narrowest and widest; a double click puts it back to its default width.
 */
export function ChatResizeHandle({
  width,
  onPreview,
  onCommit,
}: {
  width: number;
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
}) {
  const dragRef = useRef<Drag | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, width };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    drag.width = drag.startWidth + drag.startX - event.clientX;
    onPreview(drag.width);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    onCommit(drag.width);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? BIG_KEY_STEP : KEY_STEP;
    const next: Partial<Record<string, number>> = {
      ArrowLeft: width + step,
      ArrowRight: width - step,
      Home: MIN_CHAT_WIDTH,
      End: maxChatWidth(window.innerWidth),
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
      aria-valuemin={MIN_CHAT_WIDTH}
      aria-valuemax={maxChatWidth(window.innerWidth)}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={() => onCommit(DEFAULT_CHAT_WIDTH)}
      onKeyDown={onKeyDown}
    />
  );
}
