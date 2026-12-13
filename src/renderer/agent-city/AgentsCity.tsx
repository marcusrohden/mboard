import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { sessionCityStage, subagentCityKey, subagentCityStage, type AgentSession, type Subagent } from '../../domain';
import { AgentSessionCard } from '../agent-sessions/AgentSessionCard';
import { SUBAGENT_STATE_LABELS, sessionName } from '../agent-sessions/agent-session-text';
import type { AgentSessionActions } from '../agent-sessions/use-agent-session-actions';
import { useLightDismiss } from '../ui/use-light-dismiss';
import { cityAgentsOf } from './city-agents';
import { CityEngine } from './city-engine';
import { CITY_STAGE_WORDS } from './city-text';
import { CITY_HEIGHT, CITY_WIDTH, type Point } from './street-scene';
import { ACTIVE_CITY_THEME } from './themes';
import styles from './AgentsCity.module.css';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const POPOVER_GAP = 22;

interface AgentsCityProps {
  sessions: readonly AgentSession[];
  now: number;
  actions: AgentSessionActions;
}

type Selected =
  | { kind: 'session'; session: AgentSession }
  | { kind: 'subagent'; session: AgentSession; subagent: Subagent };

function findSelected(sessions: readonly AgentSession[], key: string | null): Selected | null {
  if (key === null) return null;
  for (const session of sessions) {
    if (session.key === key) return { kind: 'session', session };
    const subagent = session.subagents.find((candidate) => subagentCityKey(session.key, candidate.id) === key);
    if (subagent !== undefined) return { kind: 'subagent', session, subagent };
  }
  return null;
}

/** The largest whole-number multiple of the city's width that fits, so every pixel scales evenly. */
function fittedWidth(available: number): number {
  return available >= CITY_WIDTH ? Math.floor(available / CITY_WIDTH) * CITY_WIDTH : available;
}

/**
 * The Agents view as a neon street (ADR 0024): each session walks to the district for what it is doing, and its
 * subagents fly there as drones. Clicking one, or its entry in the list screen readers get, shows its card, with
 * Open and Stop for a session. The canvas is drawn by `CityEngine` outside React, so a frame never re-renders.
 */
export function AgentsCity({ sessions, now, actions }: AgentsCityProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const [width, setWidth] = useState(CITY_WIDTH);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const engine = new CityEngine(canvas, { theme: ACTIVE_CITY_THEME });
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
  }, []);

  useEffect(() => {
    engineRef.current?.setAgents(cityAgentsOf(sessions, ACTIVE_CITY_THEME));
  }, [sessions]);

  useEffect(() => {
    const frame = frameRef.current?.parentElement;
    if (!frame) return;
    const observer = new ResizeObserver(() => setWidth(fittedWidth(frame.clientWidth)));
    observer.observe(frame);
    setWidth(fittedWidth(frame.clientWidth));
    return () => observer.disconnect();
  }, []);

  const selected = useMemo(() => findSelected(sessions, selectedKey), [sessions, selectedKey]);
  useEffect(() => {
    if (selectedKey !== null && selected === null) setSelectedKey(null);
  }, [selected, selectedKey]);
  useEffect(() => {
    engineRef.current?.select(selectedKey ?? focusedKey);
  }, [selectedKey, focusedKey]);
  useLightDismiss(popoverRef, () => setSelectedKey(null));

  const scale = width / CITY_WIDTH;
  function pick(event: MouseEvent<HTMLCanvasElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    const point: Point = {
      x: ((event.clientX - box.left) / box.width) * CITY_WIDTH,
      y: ((event.clientY - box.top) / box.height) * CITY_HEIGHT,
    };
    setSelectedKey(engineRef.current?.agentAt(point) ?? null);
  }

  const anchor = selectedKey === null ? undefined : engineRef.current?.anchorOf(selectedKey);
  return (
    <section className={styles.city} aria-label="Agents city">
      <div
        ref={frameRef}
        className={styles.frame}
        data-scanlines={ACTIVE_CITY_THEME.frame.scanlines}
        style={{
          width,
          height: CITY_HEIGHT * scale,
          background: ACTIVE_CITY_THEME.ink,
          boxShadow: `0 0 0 1px ${ACTIVE_CITY_THEME.frame.border}, 0 0 24px ${ACTIVE_CITY_THEME.frame.glow}`,
        }}
      >
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" onClick={pick} />
        {selected !== null && (
          <div
            ref={popoverRef}
            className={styles.popover}
            role="dialog"
            aria-label={
              selected.kind === 'session'
                ? sessionName(selected.session)
                : `${selected.subagent.agentType ?? 'Subagent'} of ${sessionName(selected.session)}`
            }
            style={popoverPosition(anchor, scale, width)}
          >
            {selected.kind === 'session' ? (
              <AgentSessionCard
                session={selected.session}
                now={now}
                stopProgress={actions.stopProgressOf(selected.session)}
                isOpening={actions.isOpening(selected.session.key)}
                onOpen={() => actions.open(selected.session.key)}
                onStop={(force) => actions.requestStop(selected.session, force)}
              />
            ) : (
              <SubagentDetails subagent={selected.subagent} parent={selected.session} />
            )}
          </div>
        )}
      </div>
      <ul className="visually-hidden" aria-label="Agents in the city">
        {sessions.flatMap((session) => [
          <li key={session.key}>
            <AgentEntry
              agentKey={session.key}
              label={`${sessionName(session)}, ${CITY_STAGE_WORDS[sessionCityStage(session)]}`}
              onSelect={setSelectedKey}
              onFocusChange={setFocusedKey}
            />
          </li>,
          ...session.subagents.flatMap((subagent) => {
            const stage = subagentCityStage(subagent);
            const key = subagentCityKey(session.key, subagent.id);
            return stage === null
              ? []
              : [
                  <li key={key}>
                    <AgentEntry
                      agentKey={key}
                      label={`${subagent.agentType ?? 'Subagent'} of ${sessionName(session)}, ${CITY_STAGE_WORDS[stage]}`}
                      onSelect={setSelectedKey}
                      onFocusChange={setFocusedKey}
                    />
                  </li>,
                ];
          }),
        ])}
      </ul>
    </section>
  );
}

function popoverPosition(anchor: Point | undefined, scale: number, width: number): { left: number; bottom: number } {
  const point = anchor ?? { x: CITY_WIDTH / 2, y: CITY_HEIGHT };
  const left = Math.max(0, Math.min(point.x * scale - 40, width - 380));
  const bottom = Math.max(0, (CITY_HEIGHT - point.y) * scale + POPOVER_GAP * scale);
  return { left, bottom };
}

/** One agent in the list screen readers and the keyboard use; focusing it outlines the agent on the street. */
function AgentEntry({
  agentKey,
  label,
  onSelect,
  onFocusChange,
}: {
  agentKey: string;
  label: string;
  onSelect: (key: string) => void;
  onFocusChange: (key: string | null) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(agentKey)}
      onFocus={() => onFocusChange(agentKey)}
      onBlur={() => onFocusChange(null)}
    >
      {label}
    </button>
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
