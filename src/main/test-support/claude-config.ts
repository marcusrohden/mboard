import { mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProcessInspector } from '../agent-sessions/process-inspector';
import { createTemporaryFolder, removeTemporaryFolder } from './temporary-folder';

/** A throwaway Claude config folder, laid out as Claude Code lays out a real one. */
export interface ClaudeConfigFixture {
  root: string;
  addSession(record: { pid: number; sessionId: string; slug?: string } & Record<string, unknown>): Promise<void>;
  writeTranscript(sessionId: string, entries: readonly unknown[], slug?: string): Promise<string>;
  addSubagent(
    sessionId: string,
    id: string,
    meta: Record<string, unknown>,
    entries: readonly unknown[],
    options?: { slug?: string; modifiedAt?: number },
  ): Promise<string>;
  remove(): Promise<void>;
}

export const DEFAULT_SLUG = '-Users-me-proj';

/** Creates an empty Claude config folder with `sessions/`, under the system temp folder. */
export async function createClaudeConfig(): Promise<ClaudeConfigFixture> {
  const root = await createTemporaryFolder('mboard-claude-');
  await mkdir(path.join(root, 'sessions'), { recursive: true });
  const jsonLines = (entries: readonly unknown[]): string =>
    entries.map((entry) => `${JSON.stringify(entry)}\n`).join('');
  return {
    root,
    async addSession({ slug = DEFAULT_SLUG, ...record }) {
      await writeFile(path.join(root, 'sessions', `${record.pid}.json`), JSON.stringify(record));
      await mkdir(path.join(root, 'projects', slug, record.sessionId, 'subagents'), { recursive: true });
    },
    async writeTranscript(sessionId, entries, slug = DEFAULT_SLUG) {
      const file = path.join(root, 'projects', slug, `${sessionId}.jsonl`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, jsonLines(entries));
      return file;
    },
    async addSubagent(sessionId, id, meta, entries, { slug = DEFAULT_SLUG, modifiedAt } = {}) {
      const folder = path.join(root, 'projects', slug, sessionId, 'subagents');
      await mkdir(folder, { recursive: true });
      const transcript = path.join(folder, `agent-${id}.jsonl`);
      await writeFile(path.join(folder, `agent-${id}.meta.json`), JSON.stringify(meta));
      await writeFile(transcript, jsonLines(entries));
      if (modifiedAt !== undefined) await utimes(transcript, modifiedAt / 1000, modifiedAt / 1000);
      return transcript;
    },
    remove: () => removeTemporaryFolder(root),
  };
}

/** A process inspector for tests: the listed pids exist with the given start times; nothing else does. */
export function fakeProcesses(
  processes: Record<number, { startTime?: string | null; parentPid?: number | null }>,
): ProcessInspector {
  return {
    exists: (pid) => pid in processes,
    startTimeUtc: async (pid) => processes[pid]?.startTime ?? null,
    parentPid: async (pid) => processes[pid]?.parentPid ?? null,
  };
}

export const toolUse = (name: string, input: unknown, timestamp: string = new Date().toISOString()) => ({
  type: 'assistant',
  timestamp,
  message: { content: [{ type: 'tool_use', name, input }] },
});

export const prompt = (text: string, timestamp: string = new Date().toISOString()) => ({
  type: 'user',
  timestamp,
  message: { content: text },
});
