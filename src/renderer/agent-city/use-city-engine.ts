import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AgentSession } from '../../domain';
import { cityAgentsOf } from './city-agents';
import { CityEngine } from './city-engine';
import type { CityTheme } from './city-theme';
import type { Point } from './street-scene';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/**
 * Runs a `CityEngine` on the canvas for as long as the component is mounted: it follows the document's visibility
 * and the reduced-motion preference, takes in every snapshot's sessions, fills `size`, and outlines `selectedKey`. Returns the
 * engine, for hit-testing, and where the selected agent stands, which changes as it walks.
 */
export function useCityEngine(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  {
    sessions,
    theme,
    selectedKey,
    size,
  }: {
    sessions: readonly AgentSession[];
    theme: CityTheme;
    selectedKey: string | null;
    size: { width: number; height: number; pixelScale: number };
  },
): { engineRef: RefObject<CityEngine | null>; selectedAnchor: Point | undefined } {
  const engineRef = useRef<CityEngine | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [selectedAnchor, setSelectedAnchor] = useState<Point | undefined>(undefined);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const engine = new CityEngine(canvas, { theme, onSelectedMoved: setSelectedAnchor });
    engine.resize(sizeRef.current.width, sizeRef.current.height, sizeRef.current.pixelScale);
    engineRef.current = engine;
    const motion = window.matchMedia(REDUCED_MOTION);
    const followMotion = (): void => engine.setReducedMotion(motion.matches);
    const followVisibility = (): void => engine.followVisibility();
    followMotion();
    motion.addEventListener('change', followMotion);
    document.addEventListener('visibilitychange', followVisibility);
    engine.start();
    return () => {
      motion.removeEventListener('change', followMotion);
      document.removeEventListener('visibilitychange', followVisibility);
      engine.dispose();
      engineRef.current = null;
    };
  }, [canvasRef, theme]);

  useEffect(() => {
    engineRef.current?.setAgents(cityAgentsOf(sessions, theme));
  }, [sessions, theme]);

  useEffect(() => {
    engineRef.current?.select(selectedKey);
  }, [selectedKey]);

  useLayoutEffect(() => {
    engineRef.current?.resize(size.width, size.height, size.pixelScale);
  }, [size.width, size.height, size.pixelScale]);

  return { engineRef, selectedAnchor };
}
