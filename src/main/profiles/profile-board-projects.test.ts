import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_AGE_THRESHOLDS,
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_AGENT_START_SETTINGS,
  type Profile,
  type ProfileLibrary,
} from '../../domain';
import { taskFileText, writeBoardFile } from '../test-support/board-test-kit';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { ProfileBoardProjects, readBoardProjects } from './profile-board-projects';

function profile(id: string, name: string, overrides: Partial<Profile> = {}): Profile {
  return {
    id,
    name,
    boardPath: null,
    ageThresholds: DEFAULT_AGE_THRESHOLDS,
    agent: DEFAULT_AGENT_SETTINGS,
    agentStart: DEFAULT_AGENT_START_SETTINGS,
    ...overrides,
  };
}

describe('readBoardProjects', () => {
  let boardPath: string;

  beforeEach(async () => {
    boardPath = await createTemporaryFolder('mboard-board-projects-');
  });

  afterEach(async () => {
    await removeTemporaryFolder(boardPath);
  });

  const seedTask = (relativePath: string, project: string | null, updated: string) =>
    writeBoardFile(
      boardPath,
      relativePath,
      taskFileText({
        title: '"A task"',
        status: 'To do',
        created: '2026-11-01T09:00:00',
        updated,
        ...(project === null ? {} : { project }),
      }),
    );

  it('names each project on the board once, live and archived, the most recently updated first', async () => {
    await seedTask('tasks/BSA/One.md', 'BSA', '2026-11-02T09:00:00');
    await seedTask('tasks/Two.md', 'Shop', '2026-11-05T09:00:00');
    await seedTask('archive/BSA/Three.md', 'BSA', '2026-11-01T09:00:00');
    await seedTask('archive/Old.md', 'Legacy', '2026-10-01T09:00:00');
    await seedTask('tasks/Loose.md', null, '2026-11-09T09:00:00');
    await writeBoardFile(boardPath, 'tasks/Broken.md', '---\ntitle: [unclosed\n---\n');

    await expect(readBoardProjects(boardPath)).resolves.toEqual(['Shop', 'BSA', 'Legacy']);
  });

  it('names none for a board without task folders', async () => {
    await expect(readBoardProjects(boardPath)).resolves.toEqual([]);
  });
});

describe('ProfileBoardProjects', () => {
  const library = (profiles: Profile[], activeId: string): ProfileLibrary => ({ profiles, activeId });

  it('lists every profile but the active one, its board’s projects then those it keeps a home for', async () => {
    const read = vi.fn(async (boardPath: string) => (boardPath === '/Vault/April9' ? ['BSA', 'Shop'] : ['mboard']));
    const reader = new ProfileBoardProjects({
      store: {
        load: async () =>
          library(
            [
              profile('april9', 'April9', {
                boardPath: '/Vault/April9',
                agentStart: {
                  ...DEFAULT_AGENT_START_SETTINGS,
                  projects: { bsa: { folder: '/Users/me/BSA' }, Website: { folder: '/Users/me/Site' } },
                },
              }),
              profile('personal', 'Personal', { boardPath: '/Vault/Personal' }),
            ],
            'personal',
          ),
      },
      readBoardProjects: read,
    });

    await expect(reader.list()).resolves.toEqual([{ profileId: 'april9', projects: ['BSA', 'Shop', 'Website'] }]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('lists only the projects it keeps a home for, for a profile without a board or whose board can’t be read', async () => {
    const homes = { ...DEFAULT_AGENT_START_SETTINGS, projects: { BSA: { folder: '/Users/me/BSA' } } };
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reader = new ProfileBoardProjects({
      store: {
        load: async () =>
          library(
            [
              profile('default', 'Board', { boardPath: '/Vault/Board' }),
              profile('april9', 'April9', { agentStart: homes }),
              profile('work', 'Work', { boardPath: '/Vault/Gone', agentStart: homes }),
            ],
            'default',
          ),
      },
      readBoardProjects: async () => {
        throw new Error('EACCES');
      },
    });

    await expect(reader.list()).resolves.toEqual([
      { profileId: 'april9', projects: ['BSA'] },
      { profileId: 'work', projects: ['BSA'] },
    ]);
    expect(error).toHaveBeenCalledWith("mboard could not read the projects on Work's board:", expect.any(Error));
    error.mockRestore();
  });
});
