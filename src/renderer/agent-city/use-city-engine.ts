import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AgentSession, DockerContainer } from '../../domain';
import { cityAgentsOf } from './city-agents';
import { CityEngine } from './city-engine';
import type { CitySceneFactory, CitySceneKind } from './city-scene';
import { createStreetScene } from './street-scene';
import { createHqScene } from './hq-scene';
import type { CityTheme } from './city-theme';
import type { Point } from './city-scene';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

const SCENES: Readonly<Record<CitySceneKind, CitySceneFactory>> = {
  street: createStreetScene,
  hq: createHqScene,
};

/**
 * Runs a `CityEngine` drawing `scene` on the canvas for as long as the component is mounted, starting afresh when the
 * scene changes: it follows the document's visibility
 * and the reduced-motion preference, takes in every snapshot's sessions, each in the colour `colours` gives it, and its
 * Docker containers, fills `size`, outlines `selectedKey`, and walks its agents at `walkingSpeed`. Returns the
 * engine, for hit-testing, and where the selected agent stands, which changes as it walks.
 */
export function useCityEngine(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  {
    scene,
    sessions,
    colours,
    containers,
    theme,
    selectedKey,
    size,
    walkingSpeed,
  }: {
    scene: CitySceneKind;
    sessions: readonly AgentSession[];
    /** Each session's colour, as `assignCityColours` gave it. */
    colours: ReadonlyMap<string, number>;
    containers: readonly DockerContainer[];
    theme: CityTheme;
    selectedKey: string | null;
    size: { width: number; height: number; pixelScale: number };
    /** How many times as fast as usual agents walk and fly. */
    walkingSpeed: number;
  },
): { engineRef: RefObject<CityEngine | null>; selectedAnchor: Point | undefined } {
  const engineRef = useRef<CityEngine | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [selectedAnchor, setSelectedAnchor] = useState<Point | undefined>(undefined);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const engine = new CityEngine(canvas, { theme, createScene: SCENES[scene], onSelectedMoved: setSelectedAnchor });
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
  }, [canvasRef, theme, scene]);

  useEffect(() => {
    engineRef.current?.setAgents(cityAgentsOf(sessions, theme, colours));
  }, [sessions, colours, theme, scene]);

  useEffect(() => {
    engineRef.current?.setContainers(containers);
  }, [containers, scene]);

  useEffect(() => {
    engineRef.current?.select(selectedKey);
  }, [selectedKey, scene]);

  useEffect(() => {
    engineRef.current?.setWalkingSpeed(walkingSpeed);
  }, [walkingSpeed, scene, theme]);

  useLayoutEffect(() => {
    engineRef.current?.resize(size.width, size.height, size.pixelScale);
  }, [size.width, size.height, size.pixelScale]);

  return { engineRef, selectedAnchor };
}
