import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { findClaudeConfigDirs } from './claude-config-dirs';

let home: string;
let elsewhere: string;

beforeEach(async () => {
  home = await createTemporaryFolder('mboard-home-');
  elsewhere = await createTemporaryFolder('mboard-elsewhere-');
  await mkdir(path.join(home, '.claude', 'sessions'), { recursive: true });
  await mkdir(path.join(home, '.claude-work', 'projects'), { recursive: true });
  await mkdir(path.join(home, '.claude-empty'), { recursive: true });
  await mkdir(path.join(home, '.clauderc.d', 'sessions'), { recursive: true });
  await writeFile(path.join(home, '.claude.json'), '{}');
  await writeFile(path.join(home, '.claude.json.backup'), '{}');
  await symlink(path.join(home, '.claude'), path.join(home, '.claude-alias'));
  await mkdir(path.join(elsewhere, 'sessions'), { recursive: true });
});

afterEach(async () => {
  await removeTemporaryFolder(home);
  await removeTemporaryFolder(elsewhere);
});

describe('findClaudeConfigDirs', () => {
  it('finds every ~/.claude and ~/.claude-<profile> holding sessions or projects, plus CLAUDE_CONFIG_DIR, once each', async () => {
    const found = await findClaudeConfigDirs({ home, configDirEnv: `${elsewhere}/`, override: undefined });
    expect(found).toEqual([path.join(home, '.claude'), path.join(home, '.claude-work'), elsewhere]);
  });

  it('reads exactly the folders an override names', async () => {
    const found = await findClaudeConfigDirs({
      home,
      configDirEnv: elsewhere,
      override: [path.join(home, '.claude-work')],
    });
    expect(found).toEqual([path.join(home, '.claude-work')]);
  });

  it('finds nothing in a home folder it cannot read', async () => {
    expect(
      await findClaudeConfigDirs({ home: path.join(home, 'missing'), configDirEnv: undefined, override: undefined }),
    ).toEqual([]);
  });
});
