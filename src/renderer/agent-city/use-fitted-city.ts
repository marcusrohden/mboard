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
 * Fills `availableWidth`×`availableHeight` CSS pixels with the city, on a screen of `devicePixelRatio`. The scale is
 * the largest at which the street still fits whole, and never below 1 while the width allows it; the city then
 * grows to cover the rest, so it fills the space. Narrower than the street, it shrinks to the width instead.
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
    height: Math.max(CITY_HEIGHT, Math.floor(availableHeight / scale + EPSILON)),
  };
}

function measure(box: HTMLElement): CityFit {
  const viewport = box.closest<HTMLElement>('[data-scroll-container]') ?? document.documentElement;
  const availableHeight = viewport.getBoundingClientRect().bottom - box.getBoundingClientRect().top - BOTTOM_MARGIN;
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

/** Follows `fitCity` for `boxRef` as the window, the space beside the city or the screen's pixel density changes. */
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
