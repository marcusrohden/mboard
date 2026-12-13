import { appendFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentSessionRecord, HerdrAgentStatus } from '../../domain';
import { HerdrCommandError } from '../agent-sessions/herdr';
import { createClaudeConfig, prompt, type ClaudeConfigFixture } from '../test-support/claude-config';
import { AgentChatService, ChatMessage, continuationPrompt } from './agent-chat-service';
import type { HerdrAgent } from './herdr-agents';

const SESSION_ID = '11111111-2222-3333-4444-555555555555';
const NEXT_SESSION_ID = '99999999-2222-3333-4444-555555555555';

let config: ClaudeConfigFixture;
let elapsed: number;

beforeEach(async () => {
  config = await createClaudeConfig();
  elapsed = 0;
});

afterEach(() => config.remove());

const reply = (text: string) => ({
  type: 'assistant',
  uuid: `a-${text}`,
  timestamp: new Date().toISOString(),
  message: { model: 'claude-opus-5-5', content: [{ type: 'text', text }] },
});

/** A Herdr with one pane running the session, recording what it was asked to type and press. */
function fakeHerdr(status: HerdrAgentStatus = 'idle') {
  const pane: HerdrAgent = { paneId: 'w1:p1', status, sessionId: SESSION_ID };
  const typed: string[] = [];
  const pressed: string[][] = [];
  let failWith: string | null = null;
  return {
    pane,
    typed,
    pressed,
    failNextWith(code: string) {
      failWith = code;
    },
    herdr: {
      findBySession: async (sessionId: string) => (pane.sessionId === sessionId ? { ...pane } : null),
      get: async (paneId: string) => (paneId === pane.paneId ? { ...pane } : null),
      prompt: async (_paneId: string, text: string) => {
        if (failWith !== null) {
          const code = failWith;
          failWith = null;
          throw new HerdrCommandError(code);
        }
        typed.push(text);
      },
      sendKeys: async (_paneId: string, keys: readonly string[]) => {
        pressed.push([...keys]);
      },
      screen: async () => 'Do you want to proceed?\n❯ 1. Yes\n  2. No',
    },
  };
}

function record(): AgentSessionRecord {
  return {
    configDir: config.root,
    pid: 4242,
    sessionId: SESSION_ID,
    name: null,
    cwd: '/Users/me/proj',
    status: 'idle',
    entrypoint: 'cli',
    procStart: null,
    startedAt: null,
    statusUpdatedAt: null,
    hostSessionId: null,
    spare: false,
    alive: true,
  };
}

const KEY = () => `${config.root}:${SESSION_ID}`;

function createService(
  fake: ReturnType<typeof fakeHerdr>,
  recordOf = (key: string) => (key === KEY() ? record() : undefined),
) {
  return new AgentChatService({ herdr: fake.herdr, recordOf, elapsed: () => elapsed, handoffTimeoutMs: 1000 });
}

describe('AgentChatService', () => {
  it('shows the conversation from the transcript, and what Herdr says the session is doing', async () => {
    const fake = fakeHerdr('working');
    await config.writeTranscript(SESSION_ID, [prompt('fix the build'), reply('On it.')]);
    const chat = createService(fake);
    const snapshot = await chat.watch(KEY());
    expect(snapshot.entries.map((entry) => entry.kind)).toEqual(['you', 'claude']);
    expect(snapshot.status).toBe('working');
    chat.unwatch();
  });

  it('types a message into the session’s pane, trimmed, after --', async () => {
    const fake = fakeHerdr();
    await config.writeTranscript(SESSION_ID, []);
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.send(KEY(), '  --wait please  ');
    expect(fake.typed).toEqual(['--wait please']);
    chat.unwatch();
  });

  it.each([
    ['an empty message', '   ', ChatMessage.empty],
    ['a message that is too long', 'x'.repeat(20_001), ChatMessage.tooLong],
  ])('refuses %s', async (_case, text, message) => {
    const chat = createService(fakeHerdr());
    await expect(chat.send(KEY(), text)).rejects.toThrow(message);
  });

  it('says why it can’t send to a session outside Herdr, or one blocked at a prompt', async () => {
    const outside = fakeHerdr();
    outside.pane.sessionId = 'someone-else';
    await expect(createService(outside).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.notInHerdr);

    const blocked = fakeHerdr('blocked');
    await expect(createService(blocked).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.blocked);

    const racing = fakeHerdr();
    racing.failNextWith('agent_blocked');
    await expect(createService(racing).send(KEY(), 'hi')).rejects.toThrow(ChatMessage.blocked);
  });

  it('shows the terminal while blocked, and answers with the keys given', async () => {
    const fake = fakeHerdr('blocked');
    await config.writeTranscript(SESSION_ID, []);
    const chat = createService(fake);
    expect((await chat.watch(KEY())).screen).toContain('Do you want to proceed?');
    await chat.answer(KEY(), ['1']);
    await chat.interrupt(KEY());
    expect(fake.pressed).toEqual([['1'], ['esc']]);
    chat.unwatch();
  });

  it('compacts or clears a session, but never while Claude is working', async () => {
    const fake = fakeHerdr();
    const chat = createService(fake);
    await chat.command(KEY(), 'compact');
    await chat.command(KEY(), 'clear');
    expect(fake.typed).toEqual(['/compact', '/clear']);
    fake.pane.status = 'working';
    await expect(chat.command(KEY(), 'clear')).rejects.toThrow(ChatMessage.busy);
  });

  it('hands off: asks for a note, clears once it is written, and sends it to the fresh session', async () => {
    const fake = fakeHerdr();
    const transcript = await config.writeTranscript(SESSION_ID, [prompt('build the thing')]);
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    expect(fake.typed[0]).toContain('handoff note');
    expect((await chat.watch(KEY())).handoff).toBe('writing');

    await appendFile(transcript, `${JSON.stringify(reply('## Goal\nShip it.'))}\n`);
    await chat.poll();
    expect(fake.typed.at(-1)).toBe('/clear');

    fake.pane.sessionId = NEXT_SESSION_ID;
    await chat.poll();
    const snapshot = await chat.watch(KEY());
    expect(fake.typed.at(-1)).toBe(continuationPrompt('## Goal\nShip it.'));
    expect(snapshot.continuedAs).toBe(`${config.root}:${NEXT_SESSION_ID}`);
    chat.unwatch();
  });

  it('gives up a handoff, clearing nothing, when no note comes in time', async () => {
    const fake = fakeHerdr();
    await config.writeTranscript(SESSION_ID, []);
    const chat = createService(fake);
    await chat.watch(KEY());
    await chat.command(KEY(), 'handoff');
    elapsed += 2000;
    await chat.poll();
    const snapshot = await chat.watch(KEY());
    expect(snapshot).toMatchObject({ handoff: null, notice: ChatMessage.handoffFailed });
    expect(fake.typed).not.toContain('/clear');
    chat.unwatch();
  });

  it('refuses to follow a session that has ended', async () => {
    await expect(createService(fakeHerdr(), () => undefined).watch(KEY())).rejects.toThrow(ChatMessage.gone);
  });
});
