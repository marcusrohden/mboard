import { describe, expect, it } from 'vitest';
import {
  entrypointLabel,
  formatAgo,
  formatUptime,
  openDescription,
  shortModel,
  shortenPath,
} from './agent-session-text';

const NOW = 1_797_000_000_000;

describe('agent session text', () => {
  it('says how long ago, in seconds, minutes, hours or days', () => {
    expect(formatAgo(NOW - 12_000, NOW)).toBe('12s ago');
    expect(formatAgo(NOW - 5 * 60_000, NOW)).toBe('5m ago');
    expect(formatAgo(NOW - 3 * 3_600_000, NOW)).toBe('3h ago');
    expect(formatAgo(NOW - 3 * 86_400_000, NOW)).toBe('3d ago');
    expect(formatAgo(NOW + 5000, NOW)).toBe('0s ago');
    expect(formatAgo(null, NOW)).toBe('');
  });

  it('says how long a session has run', () => {
    expect(formatUptime(NOW - 5 * 60_000, NOW)).toBe('up 5m');
    expect(formatUptime(NOW - 130 * 60_000, NOW)).toBe('up 2h 10m');
    expect(formatUptime(null, NOW)).toBe('');
  });

  it('shortens folders and models', () => {
    expect(shortenPath('/Users/me/Projects/api')).toBe('~/Projects/api');
    expect(shortenPath('/Users/me/Library/Application Support/Claude/scratch-workspaces/a/b')).toBe(
      'a Claude app session folder',
    );
    expect(shortModel('claude-opus-5-5')).toBe('opus-5-5');
    expect(entrypointLabel('claude-desktop')).toBe('Claude app');
    expect(entrypointLabel('something-new')).toBe('something-new');
  });

  it('says what opening a session does, or that it cannot be opened', () => {
    const record = { entrypoint: 'cli', hostSessionId: null };
    expect(openDescription({ state: 'idle', record } as never)).toBe('Bring forward in Herdr');
    expect(openDescription({ state: 'ended', record } as never)).toBe('Resume in a new Herdr tab');
    expect(
      openDescription({ state: 'idle', record: { entrypoint: 'claude-desktop', hostSessionId: null } } as never),
    ).toBeNull();
    expect(
      openDescription({ state: 'idle', record: { entrypoint: 'vscode', hostSessionId: null } } as never),
    ).toBeNull();
  });
});
