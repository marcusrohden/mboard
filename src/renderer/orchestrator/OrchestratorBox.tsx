import { useId, useState } from 'react';
import {
  MAX_ORCHESTRATOR_REQUEST_LENGTH,
  projectHomeOf,
  type OrchestratedOutcome,
  type OrchestratedStart,
  type OrchestratorPlan,
} from '../../domain';
import { useRunCommand } from '../state/use-run-command';
import { Button } from '../ui/Button';
import { SectionBox } from '../ui/SectionBox';
import styles from './OrchestratorBox.module.css';

/** How each start went, in words. */
const OUTCOME_WORDS: Readonly<Record<OrchestratedOutcome, string>> = {
  started: 'Started',
  sent: 'Started; its chat opens once it shows in the Agents view',
  waiting: 'Waiting on a question in Herdr before it starts',
  unsent: "Running, but Herdr didn't take its first message: type it there",
  noFolder: 'Not started: choose its folder first',
  failed: 'Not started',
};

type Phase =
  | { kind: 'idle' }
  | { kind: 'planning' }
  | { kind: 'planned'; plan: OrchestratorPlan }
  | { kind: 'starting'; plan: OrchestratorPlan }
  | { kind: 'done'; results: OrchestratedStart[] };

interface OrchestratorBoxProps {
  /** Opens the chat of an agent the orchestrator started, by its session's key. */
  onStarted: (key: string) => void;
}

/**
 * The orchestrator above the agents (ADR 0054): a request in the person's words, such as "start agents in mboard and
 * 3D_models to update their READMEs", which Claude turns into a plan of agents to start, one per project on the board,
 * each with its folder, workspace, Claude config and first message. Nothing starts until the person presses Start
 * all; a project without a folder can be given one here first. Then it says how each start went, and opens the chat
 * of the first agent started.
 */
export function OrchestratorBox({ onStarted }: OrchestratorBoxProps) {
  const requestId = useId();
  const run = useRunCommand();
  const [request, setRequest] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });

  async function plan(): Promise<void> {
    if (request.trim() === '' || phase.kind === 'planning' || phase.kind === 'starting') return;
    setPhase({ kind: 'planning' });
    const result = await run((api) => api.planAgents(request));
    setPhase(result.ok ? { kind: 'planned', plan: result.value } : { kind: 'idle' });
  }

  async function chooseFolder(project: string): Promise<void> {
    const result = await run((api) => api.chooseProjectFolder(project));
    if (!result.ok) return;
    setPhase((current) => {
      if (current.kind !== 'planned') return current;
      const home = projectHomeOf(result.value.projects, project);
      const agents = current.plan.agents.map((agent) =>
        agent.project === project ? { ...agent, folder: home?.folder ?? null } : agent,
      );
      return { kind: 'planned', plan: { ...current.plan, agents } };
    });
  }

  async function startAll(): Promise<void> {
    if (phase.kind !== 'planned' || phase.plan.agents.length === 0) return;
    const { plan: planned } = phase;
    setPhase({ kind: 'starting', plan: planned });
    const result = await run((api) =>
      api.startPlannedAgents(planned.agents.map(({ project, message }) => ({ project, message }))),
    );
    if (!result.ok) {
      setPhase({ kind: 'planned', plan: planned });
      return;
    }
    setPhase({ kind: 'done', results: result.value });
    const first = result.value.find((each) => each.key !== null)?.key;
    if (first != null) onStarted(first);
  }

  const isBusy = phase.kind === 'planning' || phase.kind === 'starting';
  const shown = phase.kind === 'planned' || phase.kind === 'starting' ? phase.plan : null;
  return (
    <SectionBox title="Orchestrator">
      <label htmlFor={requestId} className={styles.label}>
        Say which projects to start agents in, and what they should do.
      </label>
      <textarea
        id={requestId}
        className={styles.request}
        value={request}
        maxLength={MAX_ORCHESTRATOR_REQUEST_LENGTH}
        readOnly={isBusy}
        placeholder="Start agents in mboard and 3D_models to update their READMEs"
        onChange={(event) => setRequest(event.target.value)}
      />
      <div className={styles.actions}>
        <span role="status" className={styles.status}>
          {phase.kind === 'planning' ? 'Asking Claude…' : phase.kind === 'starting' ? 'Starting agents…' : ''}
        </span>
        {(phase.kind === 'planned' || phase.kind === 'done') && (
          <Button variant="quiet" shortcut="discardAgentPlan" onClick={() => setPhase({ kind: 'idle' })}>
            Discard
          </Button>
        )}
        <Button shortcut="planAgents" disabled={isBusy || request.trim() === ''} onClick={() => void plan()}>
          Plan agents
        </Button>
      </div>
      {shown !== null && (
        <section className={styles.plan} aria-label="Planned agents">
          {shown.note !== '' && <p className={styles.note}>{shown.note}</p>}
          {shown.unknown.length > 0 && (
            <p className={styles.note}>{`Not on the board, so not planned: ${shown.unknown.join(', ')}.`}</p>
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
                      {agent.folder ?? 'No folder yet'}
                      {agent.workspace !== null && ` · ${agent.workspace}`}
                      {agent.config !== null && ` · ${agent.config}`}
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
              shortcut="startPlannedAgents"
              disabled={isBusy || shown.agents.every((agent) => agent.folder === null)}
              onClick={() => void startAll()}
            >
              Start all
            </Button>
          </div>
        </section>
      )}
      {phase.kind === 'done' && (
        <ul className={styles.agents} aria-label="Agents started">
          {phase.results.map((result) => (
            <li key={result.project} className={styles.result} data-outcome={result.outcome}>
              <span className={styles.project}>{result.project}</span>
              <span>{`${OUTCOME_WORDS[result.outcome]}${result.reason === null ? '' : `: ${result.reason}`}`}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionBox>
  );
}
