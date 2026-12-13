import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** `.claude` or `.claude-<profile>`. A dot in the profile is refused, which keeps files such as `.claude.json` out. */
const CONFIG_DIR_NAME = /^\.claude(-[^.]+)?$/;

/**
 * The Claude config folders whose sessions the Agents view shows: every `~/.claude` and `~/.claude-<profile>`
 * folder (one per `CLAUDE_CONFIG_DIR` profile, such as `~/.claude-work`) plus `CLAUDE_CONFIG_DIR` when it points
 * elsewhere, or exactly the folders `override` names. Only folders holding `sessions/` or `projects/` count, and
 * each appears once, by its real path. Read again on every poll, so a new profile shows up without a restart.
 */
export async function findClaudeConfigDirs(options: {
  home: string;
  configDirEnv: string | undefined;
  override: readonly string[] | undefined;
}): Promise<string[]> {
  const candidates = options.override ?? [
    ...(await profileFolders(options.home)),
    ...(options.configDirEnv ? [options.configDirEnv] : []),
  ];
  const canonical = await Promise.all(candidates.map(canonicalClaudeDir));
  return [...new Set(canonical.filter((dir): dir is string => dir !== null))];
}

async function profileFolders(home: string): Promise<string[]> {
  try {
    const names = await readdir(home);
    return names
      .filter((name) => CONFIG_DIR_NAME.test(name))
      .sort()
      .map((name) => path.join(home, name));
  } catch {
    return [];
  }
}

async function canonicalClaudeDir(dir: string): Promise<string | null> {
  try {
    const real = await realpath(path.resolve(dir));
    const holdsSessions =
      (await isDirectory(path.join(real, 'sessions'))) || (await isDirectory(path.join(real, 'projects')));
    return holdsSessions ? real : null;
  } catch {
    return null;
  }
}

async function isDirectory(candidate: string): Promise<boolean> {
  try {
    return (await stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}
