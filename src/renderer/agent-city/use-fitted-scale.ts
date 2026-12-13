import { useEffect, useState, type RefObject } from 'react';
import { CITY_HEIGHT, CITY_WIDTH } from './street-scene';

const BOTTOM_MARGIN = 16;

/**
 * How much the city is scaled up: the largest whole number that fits both the width of `boxRef` and the height
 * left in the scrolling view below its top, so every pixel scales evenly and the street stays in sight. Below the
 * city's own size, it shrinks to the width instead.
 */
export function fittedScale(availableWidth: number, availableHeight: number): number {
  if (availableWidth < CITY_WIDTH) return Math.max(availableWidth, 0) / CITY_WIDTH;
  const byWidth = Math.floor(availableWidth / CITY_WIDTH);
  const byHeight = Math.floor(availableHeight / CITY_HEIGHT);
  return Math.max(1, Math.min(byWidth, byHeight));
}

function measure(box: HTMLElement): number {
  const viewport = box.closest<HTMLElement>('[data-scroll-container]') ?? document.documentElement;
  const availableHeight = viewport.getBoundingClientRect().bottom - box.getBoundingClientRect().top - BOTTOM_MARGIN;
  return fittedScale(box.clientWidth, availableHeight);
}

/** Follows `fittedScale` for `boxRef` as the window resizes. */
export function useFittedScale(boxRef: RefObject<HTMLElement | null>): number {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const update = (): void => setScale(measure(box));
    const observer = new ResizeObserver(update);
    observer.observe(box);
    window.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [boxRef]);

  return scale;
}
