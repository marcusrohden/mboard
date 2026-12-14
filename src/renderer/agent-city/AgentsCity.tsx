import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  assignCityColours,
  subagentCityKey,
  subagentCityStage,
  type AgentSession,
  type DockerContainer,
  type Subagent,
} from '../../domain';
import { AgentSessionCard } from '../agent-sessions/AgentSessionCard';
import { LiveAgents } from '../agent-sessions/LiveAgents';
import { SUBAGENT_STATE_LABELS, sessionName } from '../agent-sessions/agent-session-text';
import type { AgentSessionActions } from '../agent-sessions/use-agent-session-actions';
import { useLightDismiss } from '../ui/use-light-dismiss';
import { CityAgentList, subagentLabel } from './CityAgentList';
import { agentHue } from './colour';
import type { CitySceneKind } from './city-scene';
import type { Point } from './city-scene';
import { ACTIVE_CITY_THEME } from './themes';
import { useCityEngine } from './use-city-engine';
import { CITY_AREA_ATTRIBUTE, CITY_TOP_CONTENT_ATTRIBUTE, useFittedCity, type CityFit } from './use-fitted-city';
import { useWalkingSpeed } from './walking-speed';
import styles from './AgentsCity.module.css';

const POPOVER_ID = 'agents-city-popover';
const POPOVER_WIDTH = 380;
const POPOVER_GAP = 12;
const POPOVER_MIN_ROOM_ABOVE = 300;
const POPOVER_LEFT_OF_AGENT = 40;

interface AgentsCityProps {
  /** Which scene to draw: the street or the HQ room (ADR 0028). */
  scene: CitySceneKind;
  sessions: readonly AgentSession[];
  /** The Docker containers running now, which swim in the pool (ADR 0030). */
  containers: readonly DockerContainer[];
  now: number;
  actions: AgentSessionActions;
  /** Opens the chat on the session with this key, beside the city. */
  onChat: (key: string) => void;
  /** The chat beside the city: pressing in it leaves the shown agent's card open, and the press goes through. */
  chatRef: RefObject<HTMLElement | null>;
  /** What shows above the live agents' names, such as the In progress tasks. */
  children?: ReactNode;
}

type Selected =
  | { kind: 'session'; session: AgentSession }
  | { kind: 'subagent'; session: AgentSession; subagent: Subagent };

/** The session or still-running subagent with this key: a done subagent has left the city. */
function findSelected(sessions: readonly AgentSession[], key: string | null): Selected | null {
  if (key === null) return null;
  for (const session of sessions) {
    if (session.key === key) return { kind: 'session', session };
    const subagent = session.subagents.find(
      (candidate) => subagentCityKey(session.key, candidate.id) === key && subagentCityStage(candidate) !== null,
    );
    if (subagent !== undefined) return { kind: 'subagent', session, subagent };
  }
  return null;
}

function isFocusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/**
 * Where the popover goes: above the agent when there's room in the scene, else below it, sliding left to stay
 * inside the city's width.
 */
function popoverPlacement(anchor: Point | undefined, { scale, width, height }: CityFit): CSSProperties {
  const point = anchor ?? { x: width / 2, y: height };
  const left = Math.max(0, Math.min(point.x * scale - POPOVER_LEFT_OF_AGENT, width * scale - POPOVER_WIDTH));
  const roomAbove = point.y * scale - POPOVER_GAP * scale;
  if (roomAbove >= POPOVER_MIN_ROOM_ABOVE) {
    return { left, bottom: height * scale - roomAbove, maxHeight: roomAbove };
  }
  return { left, top: point.y * scale + POPOVER_GAP };
}

/**
 * The Agents view as a street at night (ADR 0024) or an HQ room (ADR 0028): each session walks to where its stage is
 * done, in a colour no other running session has, and its subagents fly there as drones. Above it go `children`, then
 * the Live agents box with every agent's name in a box of its colour (ADR 0030); the scene follows straight under them,
 * its own height. Clicking an agent in the scene or its name shows its card, with Open, Clear context and Stop for a
 * session, brings its Herdr pane forward, and opens the chat on its session, or a subagent's session, which takes the
 * focus; clicking another while one is shown switches to it at once. The canvas is drawn by `CityEngine` outside
 * React, so a frame never re-renders.
 */
export function AgentsCity({ scene, sessions, containers, now, actions, onChat, chatRef, children }: AgentsCityProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const coloursRef = useRef<ReadonlyMap<string, number>>(new Map());
  const theme = ACTIVE_CITY_THEME;
  const colours = useMemo(() => {
    const next = assignCityColours(
      sessions.map((session) => session.key),
      coloursRef.current,
      theme.agent.hues.length,
    );
    coloursRef.current = next;
    return next;
  }, [sessions, theme]);
  const hueOf = (key: string): string => agentHue(theme.agent.hues, colours.get(key) ?? 0) ?? theme.billboard.neon;
  const entryRefs = useRef(new Map<string, HTMLButtonElement>());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [openedFromList, setOpenedFromList] = useState<string | null>(null);
  const fit = useFittedCity(boxRef);
  const { speed: walkingSpeed } = useWalkingSpeed();
  const { engineRef, selectedAnchor } = useCityEngine(canvasRef, {
    scene,
    sessions,
    colours,
    containers,
    theme,
    selectedKey: selectedKey ?? focusedKey,
    size: fit,
    walkingSpeed,
  });

  const selected = useMemo(() => findSelected(sessions, selectedKey), [sessions, selectedKey]);
  const isOpen = selected !== null;
  const close = (): void => {
    setSelectedKey(null);
    const isFocusInPopover = popoverRef.current?.contains(document.activeElement) === true;
    if (openedFromList !== null && (isFocusInPopover || isFocusLost())) entryRefs.current.get(openedFromList)?.focus();
    setOpenedFromList(null);
  };
  useEffect(() => {
    if (selectedKey !== null && !isOpen) setSelectedKey(null);
  }, [isOpen, selectedKey]);
  useLightDismiss(popoverRef, close, [canvasRef, listRef, chatRef]);

  function agentUnder(event: MouseEvent<HTMLCanvasElement>): string | null {
    const box = event.currentTarget.getBoundingClientRect();
    const size = engineRef.current?.size ?? fit;
    const point: Point = {
      x: ((event.clientX - box.left) / box.width) * size.width,
      y: ((event.clientY - box.top) / box.height) * size.height,
    };
    return engineRef.current?.agentAt(point) ?? null;
  }

  function select(key: string | null): void {
    setSelectedKey(key);
    if (key === null) return;
    actions.reveal(key);
    const owner = findSelected(sessions, key)?.session;
    if (owner !== undefined) onChat(owner.key);
  }

  function pick(event: MouseEvent<HTMLCanvasElement>): void {
    setOpenedFromList(null);
    select(agentUnder(event));
  }

  function openFromList(key: string): void {
    setOpenedFromList(key);
    select(key);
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
          <LiveAgents count={sessions.length}>
            <CityAgentList
              label={scene === 'hq' ? 'Agents in the HQ' : 'Agents in the city'}
              sessions={sessions}
              hueOf={hueOf}
              popoverId={POPOVER_ID}
              openKey={selectedKey}
              entryRefs={entryRefs.current}
              listRef={listRef}
              onOpen={openFromList}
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
              onMouseMove={(event) => engineRef.current?.hover(agentUnder(event))}
              onMouseLeave={() => engineRef.current?.hover(null)}
            />
          </div>
          {selected !== null && (
            <div
              ref={popoverRef}
              id={POPOVER_ID}
              className={styles.popover}
              role="dialog"
              tabIndex={-1}
              aria-label={
                selected.kind === 'session'
                  ? sessionName(selected.session)
                  : subagentLabel(selected.subagent, selected.session)
              }
              style={{ ...popoverPlacement(selectedAnchor, fit), width: POPOVER_WIDTH }}
            >
              {selected.kind === 'session' ? (
                <AgentSessionCard
                  session={selected.session}
                  now={now}
                  stopProgress={actions.stopProgressOf(selected.session)}
                  isOpening={actions.isOpening(selected.session.key)}
                  onOpen={() => actions.open(selected.session.key)}
                  onStop={(force) => actions.requestStop(selected.session, force)}
                  onClearContext={() => actions.clearContext(selected.session)}
                  isClearing={actions.isClearing(selected.session.key)}
                  onChat={() => {
                    setSelectedKey(null);
                    onChat(selected.session.key);
                  }}
                />
              ) : (
                <SubagentDetails subagent={selected.subagent} parent={selected.session} />
              )}
            </div>
          )}
        </div>
      </div>
      <p className="visually-hidden">{dockerPoolText(containers)}</p>
    </section>
  );
}

function SubagentDetails({ subagent, parent }: { subagent: Subagent; parent: AgentSession }) {
  return (
    <article className={styles.subagent}>
      <h3 className={styles.subagentTitle}>{subagent.agentType ?? 'Subagent'}</h3>
      <p className={styles.subagentMeta}>{`${SUBAGENT_STATE_LABELS[subagent.state]} · for ${sessionName(parent)}`}</p>
      {subagent.description !== null && <p>{subagent.description}</p>}
      <p className={styles.subagentMeta}>
        {subagent.activity.lastTool === null
          ? 'No tool calls seen yet'
          : `${subagent.activity.lastTool} ${subagent.activity.lastToolSummary ?? ''}`.trim()}
      </p>
    </article>
  );
}

/** What the pool shows, for screen readers: the Docker containers running, by name and image. */
export function dockerPoolText(containers: readonly DockerContainer[]): string {
  if (containers.length === 0) return 'No Docker containers are running.';
  const names = containers.map((container) => `${container.name} (${container.image})`).join(', ');
  return `Docker containers running: ${names}.`;
}
