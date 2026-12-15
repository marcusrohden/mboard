import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { AgentSession, DockerContainer } from '../../domain';
import { LiveAgents } from '../agent-sessions/LiveAgents';
import { CityAgentList } from './CityAgentList';
import { overlayBox } from './docker-overlay';
import type { CitySceneKind, Point } from './city-scene';
import { ACTIVE_CITY_THEME } from './themes';
import { useCityEngine } from './use-city-engine';
import { CITY_AREA_ATTRIBUTE, CITY_TOP_CONTENT_ATTRIBUTE, useFittedCity } from './use-fitted-city';
import { useWalkingSpeed } from './walking-speed';
import styles from './AgentsCity.module.css';

interface AgentsCityProps {
  /** Which scene to draw: the street or the HQ room (ADR 0028). */
  scene: CitySceneKind;
  sessions: readonly AgentSession[];
  /** The Docker containers running now, shown in a small overlay in the scene's corner (ADR 0030). */
  containers: readonly DockerContainer[];
  /** Each session's colour index, as `useAgentColours` gave it. */
  colours: ReadonlyMap<string, number>;
  /** The colour the session with this key is drawn in. */
  hueOf: (key: string) => string;
  /** The agent whose chat shows, outlined in the scene, or `null`. */
  selectedKey: string | null;
  /** Opens the chat on the agent with this key: a session, or a subagent, whose session's chat opens. */
  onSelect: (key: string) => void;
  /** What sits in the Live agents box's heading, such as New agent and the layout picker. */
  liveAgentsActions?: ReactNode;
  /** What the Live agents box says when it shows none because of the workspace filter (ADR 0057). */
  emptyNote?: string | null;
  /** The name of the workspace the session with this key belongs to, for its name box's tag, or `null`. */
  workspaceOf?: (key: string) => string | null;
  /** What shows above the live agents' names, such as the tasks of a column. */
  children?: ReactNode;
}

/**
 * The Agents view as a street at night (ADR 0024) or an HQ room (ADR 0028): each session walks to where its stage is
 * done, in a colour no other running session has, with its name always over its head, and its subagents fly there as
 * drones. Above it go `children`, then the Live agents box with every agent's name in a box of its colour (ADR 0030);
 * the scene follows straight under them, its own height. Clicking an agent in the scene or its name selects it, which
 * opens its chat with its details on top; the selected agent is outlined. The canvas is drawn by `CityEngine` outside
 * React, so a frame never re-renders.
 */
export function AgentsCity({
  scene,
  sessions,
  containers,
  colours,
  hueOf,
  selectedKey,
  onSelect,
  liveAgentsActions,
  emptyNote = null,
  workspaceOf,
  children,
}: AgentsCityProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = ACTIVE_CITY_THEME;
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const fit = useFittedCity(boxRef);
  const { speed: walkingSpeed } = useWalkingSpeed();
  const { engineRef } = useCityEngine(canvasRef, {
    scene,
    sessions,
    colours,
    containers,
    theme,
    selectedKey: focusedKey ?? selectedKey,
    size: fit,
    walkingSpeed,
  });

  function agentUnder(event: MouseEvent<HTMLCanvasElement>): string | null {
    const box = event.currentTarget.getBoundingClientRect();
    const size = engineRef.current?.size ?? fit;
    const point: Point = {
      x: ((event.clientX - box.left) / box.width) * size.width,
      y: ((event.clientY - box.top) / box.height) * size.height,
    };
    if (isOnDockerOverlay(point, containers.length, size.width)) return null;
    return engineRef.current?.agentAt(point) ?? null;
  }

  function pick(event: MouseEvent<HTMLCanvasElement>): void {
    const key = agentUnder(event);
    if (key !== null) onSelect(key);
  }

  return (
    <section
      className={styles.city}
      aria-label={scene === 'hq' ? 'Agents HQ' : 'Agents city'}
      {...{ [CITY_AREA_ATTRIBUTE]: '' }}
    >
      <div className={styles.top}>
        <div className={styles.topContent} {...{ [CITY_TOP_CONTENT_ATTRIBUTE]: '' }}>
          {children}
          <LiveAgents count={sessions.length} emptyNote={emptyNote} actions={liveAgentsActions}>
            <CityAgentList
              label={scene === 'hq' ? 'Agents in the HQ' : 'Agents in the city'}
              sessions={sessions}
              hueOf={hueOf}
              workspaceOf={workspaceOf}
              selectedKey={selectedKey}
              onOpen={onSelect}
              onFocusChange={setFocusedKey}
            />
          </LiveAgents>
        </div>
      </div>
      <div ref={boxRef} className={styles.box}>
        <div className={styles.stage} style={{ width: fit.width * fit.scale, height: fit.height * fit.scale }}>
          <div
            className={styles.frame}
            data-scanlines={theme.frame.scanlines}
            style={{
              background: theme.ink,
              boxShadow: `0 0 0 1px ${theme.frame.border}, 0 0 24px ${theme.frame.glow}`,
            }}
          >
            <canvas
              ref={canvasRef}
              className={styles.canvas}
              data-upscaled={fit.isUpscaled}
              aria-hidden="true"
              onClick={pick}
            />
          </div>
        </div>
      </div>
      <p className="visually-hidden">{dockerPoolText(containers)}</p>
    </section>
  );
}

/** Whether `point`, in the canvas's own pixels, is on the Docker overlay, which covers the agents under it. */
function isOnDockerOverlay(point: Point, containerCount: number, canvasWidth: number): boolean {
  if (containerCount === 0) return false;
  const box = overlayBox(containerCount, canvasWidth);
  return point.x >= box.left && point.x < box.left + box.width && point.y >= box.top && point.y < box.top + box.height;
}

/** What the Docker overlay shows, for screen readers: the containers running, by name and image. */
export function dockerPoolText(containers: readonly DockerContainer[]): string {
  if (containers.length === 0) return 'No Docker containers are running.';
  const names = containers.map((container) => `${container.name} (${container.image})`).join(', ');
  return `Docker containers running: ${names}.`;
}
