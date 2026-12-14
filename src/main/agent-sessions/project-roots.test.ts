import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectRoots } from './project-roots';

let top: string;

beforeEach(async () => {
  top = await mkdtemp(path.join(os.tmpdir(), 'mboard-roots-'));
});

afterEach(() => rm(top, { recursive: true, force: true }));

describe('ProjectRoots', () => {
  it('finds the nearest folder holding .git, a folder in a clone or a file in a worktree', async () => {
    await mkdir(path.join(top, 'clone', '.git'), { recursive: true });
    await mkdir(path.join(top, 'clone', 'src', 'deep'), { recursive: true });
    await mkdir(path.join(top, 'worktree'), { recursive: true });
    await writeFile(path.join(top, 'worktree', '.git'), 'gitdir: /elsewhere\n');
    const roots = new ProjectRoots();
    expect(await roots.rootOf(path.join(top, 'clone', 'src', 'deep'))).toBe(path.join(top, 'clone'));
    expect(await roots.rootOf(path.join(top, 'clone'))).toBe(path.join(top, 'clone'));
    expect(await roots.rootOf(path.join(top, 'worktree'))).toBe(path.join(top, 'worktree'));
  });

  it('gives null for a folder in no repository, and asks again after a while, as when a project is created', async () => {
    await mkdir(path.join(top, 'plain'), { recursive: true });
    let now = 0;
    const roots = new ProjectRoots(() => now);
    const plain = path.join(top, 'plain');
    expect(await roots.rootOf(plain)).toBeNull();
    await mkdir(path.join(plain, '.git'));
    expect(await roots.rootOf(plain)).toBeNull();
    now += 30_000;
    expect(await roots.rootOf(plain)).toBe(plain);
  });
});
