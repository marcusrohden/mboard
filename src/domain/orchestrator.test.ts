import { describe, expect, it } from 'vitest';
import {
  MAX_ORCHESTRATED_AGENTS,
  orchestratorAnswerSchema,
  orchestratorInstructions,
  readOrchestratorAnswer,
} from './orchestrator';

const PROJECTS = ['mboard', '3D_models', 'BSA'];

describe('readOrchestratorAnswer', () => {
  it('keeps agents for the board’s projects, named as the board names them, once each', () => {
    expect(
      readOrchestratorAnswer(
        {
          agents: [
            { project: 'MBoard', message: '  Update the README.  ' },
            { project: 'mboard', message: 'Again' },
            { project: 'CBP', message: 'Update it' },
            { project: '3d_models', message: 'Update\u0007 the README.' },
            { project: 'BSA', message: '   ' },
          ],
          note: 'Started two.',
        },
        PROJECTS,
      ),
    ).toEqual({
      agents: [
        { project: 'mboard', message: 'Update the README.' },
        { project: '3D_models', message: 'Update the README.' },
      ],
      note: 'Started two.',
      unknown: ['CBP'],
      leftOut: 1,
    });
  });

  it('starts no more than the most one request may', () => {
    const many = Array.from({ length: 10 }, (_, index) => `p${index}`);
    const answer = readOrchestratorAnswer(
      { agents: many.map((project) => ({ project, message: 'Go' })), note: '' },
      many,
    );
    expect(answer.agents).toHaveLength(MAX_ORCHESTRATED_AGENTS);
    expect(answer.leftOut).toBe(10 - MAX_ORCHESTRATED_AGENTS);
  });

  it('refuses an answer that isn’t the shape asked for', () => {
    expect(() => readOrchestratorAnswer('nonsense', PROJECTS)).toThrow();
    expect(() => readOrchestratorAnswer({ agents: 'x' }, PROJECTS)).toThrow();
  });
});

describe('orchestratorAnswerSchema', () => {
  it('lets Claude name only the board’s projects, as written', () => {
    expect(orchestratorAnswerSchema(PROJECTS).properties.agents.items.properties.project.enum).toEqual(PROJECTS);
  });
});

describe('orchestratorInstructions', () => {
  it('lists the board’s projects and says it only plans', () => {
    const text = orchestratorInstructions(PROJECTS);
    expect(text).toContain('- 3D_models');
    expect(text).toContain('You only plan');
  });
});
