import { useEffect, useState, type RefObject } from 'react';
import { CITY_HEIGHT, CITY_WIDTH } from './street-scene';

const BOTTOM_MARGIN = 16;
const MAX_PIXEL_SCALE = 6;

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
}

/**
 * Fills `availableWidth`×`availableHeight` CSS pixels with the city, on a screen of `devicePixelRatio`. The scale is
 * the largest at which the street still fits whole, and never below 1 while the width allows it; the city then
 * grows to cover the rest, so it fills the space. Narrower than the street, it shrinks to the width instead.
 */
export function fitCity(availableWidth: number, availableHeight: number, devicePixelRatio = 1): CityFit {
  const pixelScaleFor = (scale: number): number =>
    Math.min(MAX_PIXEL_SCALE, Math.max(1, Math.ceil(scale * devicePixelRatio - 0.001)));
  if (availableWidth < CITY_WIDTH) {
    const scale = Math.max(availableWidth, 0) / CITY_WIDTH;
    return { scale, pixelScale: pixelScaleFor(scale), width: CITY_WIDTH, height: CITY_HEIGHT };
  }
  const scale = Math.max(1, Math.min(availableWidth / CITY_WIDTH, availableHeight / CITY_HEIGHT));
  return {
    scale,
    pixelScale: pixelScaleFor(scale),
    width: Math.floor(availableWidth / scale),
    height: Math.max(CITY_HEIGHT, Math.floor(availableHeight / scale)),
  };
}

function measure(box: HTMLElement): CityFit {
  const viewport = box.closest<HTMLElement>('[data-scroll-container]') ?? document.documentElement;
  const availableHeight = viewport.getBoundingClientRect().bottom - box.getBoundingClientRect().top - BOTTOM_MARGIN;
  return fitCity(box.clientWidth, availableHeight, window.devicePixelRatio || 1);
}

function isSameFit(a: CityFit, b: CityFit): boolean {
  return a.scale === b.scale && a.pixelScale === b.pixelScale && a.width === b.width && a.height === b.height;
}

/** Follows `fitCity` for `boxRef` as the window, or the space beside the city, changes size. */
export function useFittedCity(boxRef: RefObject<HTMLElement | null>): CityFit {
  const [fit, setFit] = useState<CityFit>({ scale: 1, pixelScale: 1, width: CITY_WIDTH, height: CITY_HEIGHT });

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
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [boxRef]);

  return fit;
}
