import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import {
  MAX_ORCHESTRATOR_REQUEST_LENGTH,
  MAX_ORCHESTRATED_AGENTS,
  projectHomeOf,
  type OrchestratedOutcome,
  type OrchestratedStart,
  type OrchestratorPlan,
} from '../../domain';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { SHORTCUTS, matchesChord, type ShortcutId } from '../shortcuts/keymap';
import { Button } from '../ui/Button';
import { SectionBox } from '../ui/SectionBox';
import { updateOrchestrator, useOrchestrator, type OrchestratorPhase } from './orchestrator-store';
import styles from './OrchestratorBox.module.css';

/** How each start went, in words. */
const OUTCOME_WORDS: Readonly<Record<OrchestratedOutcome, string>> = {
  started: 'Started',
  sent: 'Started: open its chat from the Agents view once it shows there',
  waiting: 'Waiting on a question in Herdr; mboard sends its first message once Claude is ready',
  unsent: "Running, but Herdr didn't take its first message: type it there",
  noFolder: 'Not started: choose its folder, then plan again',
  changed: 'Not started: its folder, workspace or project changed since planning, so plan again',
  failed: 'Not started',
};

interface OrchestratorBoxProps {
  /** Opens the chat of an agent the orchestrator started, by its session's key. */
  onStarted: (key: string) => void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the box says it is doing, for the eye and for screen readers. */
function statusOf(phase: OrchestratorPhase): string {
  switch (phase.kind) {
    case 'planning':
      return 'Asking Claude…';
    case 'planned':
      return `Planned ${phase.plan.agents.length} ${phase.plan.agents.length === 1 ? 'agent' : 'agents'}. Check them, then Start all.`;
    case 'starting':
      return `Starting ${phase.plan.agents.length} agents, one at a time: ${phase.results.length} done…`;
    case 'done': {
      const started = phase.results.filter((result) =>
        ['started', 'sent', 'waiting', 'unsent'].includes(result.outcome),
      );
      return `Started ${started.length} of ${phase.results.length}.`;
    }
    case 'idle':
      return '';
  }
}

/**
 * The orchestrator above the agents (ADR 0054): a request in the person's words, such as "start agents in mboard and
 * 3D_models to update their READMEs", which Claude turns into a plan of agents to start, one per project on the board,
 * each with its folder, workspace, Claude config and first message. Nothing starts until the person presses Start
 * all, which starts them one at a time as the plan showed them, saying how each went, and opens the chat of the first
 * started. A project without a folder can be given one first. Its keys work only while focus is in the box, so they
 * never act on what is typed elsewhere, such as a reply in the chat.
 */
export function OrchestratorBox({ onStarted }: OrchestratorBoxProps) {
  const requestId = useId();
  const notify = useToasts();
  const { request, phase } = useOrchestrator();
  const requestRef = useRef<HTMLTextAreaElement>(null);
  const planRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const focusAfter = useRef<'plan' | 'results' | 'request' | null>(null);

  useEffect(() => {
    const target = focusAfter.current;
    if (target === null) return;
    const element = { plan: planRef, results: resultsRef, request: requestRef }[target].current;
    if (element === null) return;
    focusAfter.current = null;
    element.focus();
  });

  const isBusy = phase.kind === 'planning' || phase.kind === 'starting';

  async function plan(): Promise<void> {
    if (request.trim() === '' || isBusy) return;
    updateOrchestrator((current) => ({ ...current, phase: { kind: 'planning' } }));
    try {
      const planned = await getMboardApi().planAgents(request);
      focusAfter.current = 'plan';
      updateOrchestrator((current) => ({ ...current, phase: { kind: 'planned', plan: planned } }));
    } catch (error) {
      notify(errorText(error));
      updateOrchestrator((current) => ({ ...current, phase: { kind: 'idle' } }));
    }
  }

  async function chooseFolder(project: string): Promise<void> {
    try {
      const choices = await getMboardApi().chooseProjectFolder(project);
      const folder = projectHomeOf(choices.projects, project)?.folder ?? null;
      updateOrchestrator((current) => {
        if (current.phase.kind !== 'planned') return current;
        const agents = current.phase.plan.agents.map((agent) =>
          agent.project === project ? { ...agent, folder } : agent,
        );
        return { ...current, phase: { kind: 'planned', plan: { ...current.phase.plan, agents } } };
      });
    } catch (error) {
      notify(errorText(error));
    }
  }

  async function startAll(): Promise<void> {
    if (phase.kind !== 'planned' || phase.plan.agents.length === 0) return;
    const planned: OrchestratorPlan = phase.plan;
    const results: OrchestratedStart[] = [];
    updateOrchestrator((current) => ({ ...current, phase: { kind: 'starting', plan: planned, results: [] } }));
    for (const agent of planned.agents) {
      const { project, message, folder, configDir } = agent;
      let result: OrchestratedStart;
      try {
        const [started] = await getMboardApi().startPlannedAgents([{ project, message, folder, configDir }]);
        result = started ?? { project, outcome: 'failed', key: null, reason: null };
      } catch (error) {
        result = { project, outcome: 'failed', key: null, reason: errorText(error) };
      }
      results.push(result);
      updateOrchestrator((current) => ({
        ...current,
        phase: { kind: 'starting', plan: planned, results: [...results] },
      }));
    }
    focusAfter.current = 'results';
    updateOrchestrator((current) => ({ ...current, phase: { kind: 'done', results } }));
    const first = results.find((each) => each.key !== null)?.key;
    if (first != null) onStarted(first);
  }

  function discard(): void {
    if (isBusy) return;
    focusAfter.current = 'request';
    updateOrchestrator((current) => ({ ...current, phase: { kind: 'idle' } }));
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    const pressed = (id: ShortcutId): boolean => matchesChord(SHORTCUTS[id].chord, event.nativeEvent);
    const action = pressed('planAgents')
      ? plan
      : pressed('startPlannedAgents')
        ? startAll
        : pressed('discardAgentPlan')
          ? async () => discard()
          : null;
    if (action === null) return;
    event.preventDefault();
    event.stopPropagation();
    void action();
  }

  const shown = phase.kind === 'planned' || phase.kind === 'starting' ? phase.plan : null;
  const results = phase.kind === 'done' || phase.kind === 'starting' ? phase.results : [];
  return (
    <div className={styles.box} onKeyDown={onKeyDown}>
      <SectionBox title="Orchestrator">
        <label htmlFor={requestId} className={styles.label}>
          Say which projects to start agents in, and what they should do.
        </label>
        <textarea
          ref={requestRef}
          id={requestId}
          className={styles.request}
          value={request}
          maxLength={MAX_ORCHESTRATOR_REQUEST_LENGTH}
          readOnly={isBusy}
          placeholder="Start agents in mboard and 3D_models to update their READMEs"
          onChange={(event) => {
            const next = event.target.value;
            updateOrchestrator((current) => ({ ...current, request: next }));
          }}
        />
        <div className={styles.actions}>
          <span role="status" className={styles.status}>
            {statusOf(phase)}
          </span>
          {(phase.kind === 'planned' || phase.kind === 'done') && (
            <Button variant="quiet" shortcutHint="discardAgentPlan" onClick={discard}>
              Discard
            </Button>
          )}
          <Button shortcutHint="planAgents" disabled={isBusy || request.trim() === ''} onClick={() => void plan()}>
            Plan agents
          </Button>
        </div>
        {shown !== null && (
          <section ref={planRef} className={styles.plan} aria-label="Planned agents" tabIndex={-1}>
            {shown.note !== '' && <p className={styles.note}>{shown.note}</p>}
            {shown.unknown.length > 0 && (
              <p className={styles.note}>{`Not on the board, so not planned: ${shown.unknown.join(', ')}.`}</p>
            )}
            {shown.leftOut > 0 && (
              <p className={styles.note}>
                {`${shown.leftOut} more left out: a request starts at most ${MAX_ORCHESTRATED_AGENTS} agents, each with a first message.`}
              </p>
            )}
            {shown.agents.length === 0 ? (
              <p className={styles.note}>No agents to start.</p>
            ) : (
              <ul className={styles.agents} aria-label="Agents to start">
                {shown.agents.map((agent) => (
                  <li key={agent.project} className={styles.agent}>
                    <div className={styles.agentHead}>
                      <span className={styles.project}>{agent.project}</span>
                      <span className={styles.where}>
                        {[agent.folder ?? 'No folder yet', agent.workspace, agent.config]
                          .filter((part) => part !== null)
                          .join(' · ')}
                      </span>
                      {agent.folder === null && (
                        <Button
                          aria-label={`Choose folder… for ${agent.project}`}
                          disabled={isBusy}
                          onClick={() => void chooseFolder(agent.project)}
                        >
                          Choose folder…
                        </Button>
                      )}
                    </div>
                    <p className={styles.message}>{agent.message}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.actions}>
              <Button
                variant="primary"
                shortcutHint="startPlannedAgents"
                disabled={isBusy || shown.agents.every((agent) => agent.folder === null)}
                onClick={() => void startAll()}
              >
                Start all
              </Button>
            </div>
          </section>
        )}
        {results.length > 0 && (
          <ul ref={resultsRef} className={styles.agents} aria-label="Agents started" tabIndex={-1}>
            {results.map((result) => (
              <li key={result.project} className={styles.result} data-outcome={result.outcome}>
                <span className={styles.project}>{result.project}</span>
                <span>{`${OUTCOME_WORDS[result.outcome]}${result.reason === null ? '' : `: ${result.reason}`}`}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionBox>
    </div>
  );
}
