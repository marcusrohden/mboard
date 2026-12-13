import { useEffect, useState, type RefObject } from 'react';
import { CITY_HEIGHT, CITY_WIDTH } from './street-scene';

const BOTTOM_MARGIN = 16;
const MAX_PIXEL_SCALE = 6;
const EPSILON = 1e-6;

/**
 * How the city fills its space: the city's size in its own pixels, how much CSS scales it up, and the whole number
 * its pixels are first drawn at (`pixelScale`): enough device pixels that the browser only ever shrinks a sharp
 * image, so a scale between two whole numbers, or a Retina screen, never shows uneven or blurred pixels.
 */
export interface CityFit {
  scale: number;
  pixelScale: number;
  width: number;
  height: number;
  /** Whether CSS must enlarge the drawn image, past the largest `pixelScale`, and so keep its pixels hard-edged. */
  isUpscaled: boolean;
}

/**
 * Fits the city into `availableWidth`×`availableHeight` CSS pixels, on a screen of `devicePixelRatio`. The scale is
 * the largest at which the street still fits whole, and never below 1 while the width allows it; the city then grows
 * sideways to fill the width, but keeps its own height, so the space above it is free for the agents' names and the
 * tasks (ADR 0030). Narrower than the street, it shrinks to the width instead.
 */
export function fitCity(availableWidth: number, availableHeight: number, devicePixelRatio = 1): CityFit {
  const sharpness = (scale: number): Pick<CityFit, 'pixelScale' | 'isUpscaled'> => {
    const needed = scale * devicePixelRatio;
    const pixelScale = Math.min(MAX_PIXEL_SCALE, Math.max(1, Math.ceil(needed - EPSILON)));
    return { pixelScale, isUpscaled: needed > pixelScale + EPSILON };
  };
  if (availableWidth < CITY_WIDTH) {
    const scale = Math.max(availableWidth, 0) / CITY_WIDTH;
    return { scale, ...sharpness(scale), width: CITY_WIDTH, height: CITY_HEIGHT };
  }
  const scale = Math.max(1, Math.min(availableWidth / CITY_WIDTH, availableHeight / CITY_HEIGHT));
  return {
    scale,
    ...sharpness(scale),
    width: Math.max(CITY_WIDTH, Math.floor(availableWidth / scale + EPSILON)),
    height: CITY_HEIGHT,
  };
}

/** The attribute on the content above the city, whose height the city leaves free. */
export const CITY_TOP_CONTENT_ATTRIBUTE = 'data-city-top-content';
/** The attribute on the area the city and the content above it share. */
export const CITY_AREA_ATTRIBUTE = 'data-city-area';

/** The content above the city in the area `box` is in, or `null` when it has none. */
function topContentOf(box: HTMLElement): HTMLElement | null {
  return (
    box
      .closest<HTMLElement>(`[${CITY_AREA_ATTRIBUTE}]`)
      ?.querySelector<HTMLElement>(`[${CITY_TOP_CONTENT_ATTRIBUTE}]`) ?? null
  );
}

function measure(box: HTMLElement): CityFit {
  const viewport = box.closest<HTMLElement>('[data-scroll-container]') ?? document.documentElement;
  const area = box.closest<HTMLElement>(`[${CITY_AREA_ATTRIBUTE}]`) ?? box;
  const topContent = topContentOf(box);
  const gap = topContent === null ? 0 : parseFloat(getComputedStyle(area).rowGap) || 0;
  const above = (topContent?.offsetHeight ?? 0) + gap;
  const availableHeight =
    viewport.getBoundingClientRect().bottom - area.getBoundingClientRect().top - above - BOTTOM_MARGIN;
  return fitCity(box.clientWidth, availableHeight, window.devicePixelRatio || 1);
}

function isSameFit(a: CityFit, b: CityFit): boolean {
  return (
    a.scale === b.scale &&
    a.pixelScale === b.pixelScale &&
    a.width === b.width &&
    a.height === b.height &&
    a.isUpscaled === b.isUpscaled
  );
}

/** Calls `onChange` whenever the screen's pixel density changes, as when the window moves to another display. */
function watchPixelDensity(onChange: () => void): () => void {
  let query: MediaQueryList | null = null;
  const listen = (): void => {
    query?.removeEventListener('change', relisten);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener('change', relisten);
  };
  const relisten = (): void => {
    listen();
    onChange();
  };
  listen();
  return () => query?.removeEventListener('change', relisten);
}

/**
 * Follows `fitCity` for `boxRef` as the window, the space beside the city, the content above it or the screen's pixel
 * density changes.
 */
export function useFittedCity(boxRef: RefObject<HTMLElement | null>): CityFit {
  const [fit, setFit] = useState<CityFit>({
    scale: 1,
    pixelScale: 1,
    width: CITY_WIDTH,
    height: CITY_HEIGHT,
    isUpscaled: false,
  });

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const update = (): void => {
      const next = measure(box);
      setFit((current) => (isSameFit(current, next) ? current : next));
    };
    const observer = new ResizeObserver(update);
    observer.observe(box);
    const topContent = topContentOf(box);
    if (topContent !== null) observer.observe(topContent);
    window.addEventListener('resize', update);
    const stopWatchingDensity = watchPixelDensity(update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      stopWatchingDensity();
    };
  }, [boxRef]);

  return fit;
}
