import {
  CHAT_KEYS,
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_TERMINAL_TEXT_LENGTH,
  digitsToTick,
  foldChat,
  hasControlCharacters,
  isInConversation,
  isInputBoxShownOn,
  isPromptShownOn,
  promptPartOf,
  isQuestionPickable,
  isQuestionTickable,
  openQuestionsOf,
  shownQuestionOf,
  terminalOverlayOf,
  isSameScreenExactly,
  terminalFallbackOf,
  ticksShownOn,
  withAskedQuestion,
  type AgentChatSnapshot,
  type AskedQuestion,
  type AgentSessionRecord,
  type ChatCommand,
  type ChatEntry,
  type ChatKey,
  type ChatQuestionEntry,
  type HerdrAgentStatus,
  type QuestionAnswerRequest,
  type QuestionHookSetup,
  type QuestionReview,
  type QuestionHookStatus,
  type SlashCommand,
  type TerminalKey,
  type TerminalFallback,
  type TerminalOverlay,
  type TicksShown,
} from '../../domain';
import { HERDR_TIMED_OUT, HerdrCommandError, HerdrNotFoundError } from '../agent-sessions/herdr';
import { TranscriptLocator } from '../agent-sessions/transcript-locator';
import { TranscriptTail } from '../agent-sessions/transcript-tail';
import { HandoffMessage, Handoffs } from './handoffs';
import type { HerdrAgent, HerdrAgents } from './herdr-agents';

/** What the chat service needs from the rest of main. Timings are in milliseconds. */
export interface AgentChatServiceOptions {
  herdr: Pick<HerdrAgents, 'findBySession' | 'get' | 'prompt' | 'sendKeys' | 'typeText' | 'screen'>;
  /** The record of the session with this key, as the Agents view last saw it. */
  recordOf(key: string): AgentSessionRecord | undefined;
  /** A clock that always runs, for watch periods and handoff time limits. */
  elapsed: () => number;
  pollMs?: number;
  watchMs?: number;
  /** How long to wait before asking Herdr again for a session it doesn't run. */
  lookupMs?: number;
  handoffStepMs?: number;
  handoffTimeoutMs?: number;
  handoffClearTimeoutMs?: number;
  /** How long to give the terminal to draw between the steps of writing an answer: picking the row, typing, Enter. */
  answerStepMs?: number;
  /**
   * How long to wait before pressing Esc again for the next prompt, in milliseconds: longer than Claude Code takes two
   * presses for a double Esc, which opens its rewind menu (ADR 0064).
   */
  escapeGapMs?: number;
  /**
   * How often to read the terminal of a session at rest, to see a menu opened at the terminal, in milliseconds
   * (ADR 0068).
   */
  restScreenMs?: number;
  /**
   * How long to read the terminal of a session at rest at every poll after the drawer opens it or acts on it, so a
   * menu a command opens shows at once, in milliseconds (ADR 0068).
   */
  peekMs?: number;
  /** How often to sweep away saved questions no session will ask about again (ADR 0040). */
  askedQuestionsSweepMs?: number;
  /**
   * The skills and commands the session with this key can run with `/name` (ADR 0038), given its record, which is a
   * continuation's right after a clear or a handoff; none when not given.
   */
  slashCommandsOf?: (key: string, record: AgentSessionRecord) => Promise<SlashCommand[]>;
  /**
   * The questions the question hook saw a session ask that its transcript doesn't hold yet (ADR 0040); none when not
   * given.
   */
  askedQuestions?: {
    open(sessionId: string, isInTranscript: (toolUseId: string) => boolean): Promise<AskedQuestion[]>;
    /** Removes saved questions older than a day, and files that aren't questions, whichever session saved them. */
    sweep(): Promise<void>;
  };
  /** The question hook in Claude Code's settings (ADR 0040); taken as on everywhere when not given. */
  questionHook?: { status(configDir: string): Promise<QuestionHookStatus>; setUp(): Promise<QuestionHookSetup> };
}

const DEFAULTS = {
  pollMs: 1000,
  watchMs: 30_000,
  lookupMs: 10_000,
  answerStepMs: 150,
  escapeGapMs: 1500,
  restScreenMs: 5000,
  peekMs: 10_000,
  slashCommandsOf: async (): Promise<SlashCommand[]> => [],
  askedQuestions: {
    open: async (): Promise<AskedQuestion[]> => [],
    sweep: async (): Promise<void> => undefined,
  },
  askedQuestionsSweepMs: 60 * 60 * 1000,
  questionHook: {
    status: async (): Promise<QuestionHookStatus> => 'on',
    setUp: async (): Promise<QuestionHookSetup> => ({ added: [], failed: [] }),
  },
};
/** How many times to read the pane, a step apart, for Claude Code to stop waiting after Esc before giving up. */
const ESCAPE_CHECKS = 40;
/** The most times Esc is pressed to back out of prompts in turn, as each question call of a message shows after the last. */
const MAX_ESCAPES = 8;
/** How many reads in a row must show no prompt after Esc before anything is typed, so a gap between prompts isn't taken for the end. */
const SETTLED_READS = 2;
/** How many reads of the same prompt after its Esc before main stops and says Claude still waits. */
const STAYING_READS = 8;
/** The longest main keeps backing out of prompts before giving up, in milliseconds, however slowly Herdr answers. */
const ESCAPE_DEADLINE_MS = 20_000;
/** How often to read again whether the followed session's profile runs the question hook, in milliseconds. */
const QUESTION_HOOK_CHECK_MS = 30_000;
const MAX_CONTINUATIONS = 16;

export const ChatMessage = {
  notInHerdr: "This session doesn't run in Herdr, so mboard can only show it. Open it in its terminal to reply.",
  gone: 'That session has ended.',
  blocked: 'Claude is waiting at a prompt in the terminal. Answer it first.',
  stillWaiting: 'Claude is still waiting at a prompt after Esc. Answer it in the terminal first.',
  escapedNotSent: "Herdr didn't answer after Esc was pressed, so nothing was sent. Check the terminal and try again.",
  busy: 'Wait for Claude to finish its turn first.',
  notWorking: "Claude isn't mid-turn, so there's nothing to stop.",
  notBlocked: "Claude isn't waiting at a prompt any more.",
  oneKey: 'Press one key at a time.',
  empty: 'Type a message first.',
  tooLong: `Messages can be up to ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString('en')} characters.`,
  controlCharacters: 'Messages can’t hold control characters. Remove them and send it again.',
  timedOut: "Herdr didn't answer in time, so it may have gone through. Check the conversation before trying again.",
  noTranscript: "mboard can't find this session's conversation, so it can't hand off.",
  handoffRunning: HandoffMessage.running,
  handoffCleared: 'The handoff has already cleared the session. Wait for it to finish.',
  actionRunning: 'Wait for the last action to finish.',
  screenChanged: 'The prompt changed since you saw it. Check it and answer again.',
  questionGone: 'Claude isn’t waiting on that question any more.',
  questionNotShown: 'The terminal isn’t showing that question now. Check it and answer again.',
  ownAnswerAtTerminal: 'Your own answer is under way at the terminal. Finish this question there.',
  questionNotPickable: 'Answer this question with the terminal keys.',
  noSuchAnswer: 'That answer isn’t one Claude offered.',
  reviewNotShown: 'The terminal isn’t showing your answers to submit now. Check it and try again.',
  menuOpen: 'A menu is open in the terminal. Close it first.',
  menuGone: 'That menu isn’t open in the terminal any more.',
  menuChanged: 'The terminal shows another menu now. Check it and try again.',
  noSearchBox: 'This menu has no search box to type into. Use its keys.',
  terminalChanged: 'The terminal changed since you saw it. Check it and try again.',
  terminalBack: 'The terminal is back at Claude’s input box. Reply in the chat.',
  terminalNoTyping: 'Nothing can be typed into the terminal now. Use its keys.',
  terminalBusy:
    'Claude is working and the terminal shows something mboard doesn’t recognise. Wait, or back out with Esc first.',
  keyNotOffered: 'That key isn’t one the menu offers.',
  terminalTextEmpty: 'Type something first.',
  terminalTextTooLong: `You can type up to ${MAX_TERMINAL_TEXT_LENGTH} characters at once.`,
  terminalTextOneLine: 'Type one line, without control characters.',
};

interface Watched {
  key: string;
  record: AgentSessionRecord;
  /** The watch's own reader, so a read still running for a watch let go can't move another's place. */
  tail: TranscriptTail;
  transcript: string | null;
  entries: ChatEntry[];
  /** The pane Herdr runs the session in, kept apart from the agent so a failed read doesn't lose it. */
  paneId: string | null;
  agent: HerdrAgent | null;
  /** When to ask Herdr again for the session's pane, after it wasn't found or didn't answer. */
  lookupAt: number;
  isHerdrAnswering: boolean;
  screen: string | null;
  continuedAs: string | null;
  /** The question the question hook saw the session ask, while the transcript doesn't hold it yet (ADR 0040). */
  asked: AskedQuestion | null;
  questionHook: QuestionHookStatus | null;
  /** When to read again whether the session's profile runs the question hook. */
  questionHookAt: number;
  /** When to read the terminal again while the session is at rest or working (ADR 0068, ADR 0069). */
  restScreenAt: number;
  /** Until when to read the terminal at every poll while the session is at rest or working (ADR 0068, ADR 0069). */
  peekUntil: number;
  /**
   * How many reads in a row showed something other than the input box, so the terminal fallback shows only once two
   * have, not on a redraw caught midway (ADR 0069).
   */
  otherReads: number;
}

/** A session the conversation went on in after a clear, before the Agents view has seen it. */
interface Continuation {
  record: AgentSessionRecord;
  paneId: string;
}

const SPINNER_GLYPHS = /[·✢✳✶✻✽*⏺◐◓◑◒⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g;

/**
 * Whether two reads of a terminal show the same prompt. What ticks while Claude waits, such as an elapsed time, a
 * token count or a spinner, is left out, as are trailing spaces and blank lines.
 */
function sameScreen(one: string, other: string): boolean {
  const steady = (screen: string): string =>
    screen
      .split('\n')
      .map((line) => line.replace(SPINNER_GLYPHS, '').replace(/\d+/g, '#').trimEnd())
      .join('\n')
      .trimEnd();
  return steady(one) === steady(other);
}

/**
 * What a read of a pane found at its bottom: one of Claude Code's prompts, with the screen; none, whatever Herdr says;
 * or nothing, when the screen couldn't be read.
 */
type PaneRead = { kind: 'prompt'; screen: string } | { kind: 'clear'; screen: string } | { kind: 'unreadable' };

/** Whether `screen` shows something, other than Claude Code's input box, that the drawer shows (ADR 0068, ADR 0069). */
function isOtherScreen(screen: string | null): boolean {
  return screen !== null && screen.trim() !== '' && !isInputBoxShownOn(screen);
}

/** Whether Claude is at rest, so a command such as `/clear` can run: idle, or done with its turn. */
function isAtRest(agent: HerdrAgent): boolean {
  return agent.status === 'idle' || agent.status === 'done';
}

/** The key that types the digit `digit`, from 1 to 9: how the terminal's question prompt picks a row. */
function numberKey(digit: number): ChatKey {
  const key = String(digit);
  const found = CHAT_KEYS.find((candidate) => candidate === key);
  if (found === undefined) throw new Error(ChatMessage.questionNotPickable);
  return found;
}

function configDirOf(key: string): string {
  return key.slice(0, key.lastIndexOf(':'));
}

function messageOf(error: unknown): Error {
  if (error instanceof HerdrCommandError) {
    if (error.code === 'agent_blocked') return new Error(ChatMessage.blocked);
    if (error.code === 'agent_not_found') return new Error(ChatMessage.notInHerdr);
    if (error.code === HERDR_TIMED_OUT) return new Error(ChatMessage.timedOut);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * The chat drawer's service (ADR 0027): the conversation of one session at a time, read from its transcript while
 * the drawer watches it, and what the person sends, typed into the session through Herdr. A session that doesn't
 * run in Herdr can only be read. The pane is always the one main found for the session, never one the renderer
 * named, and each action checks what Herdr says the agent is doing just before it. Handoffs run on their own, by
 * pane, whether or not the drawer shows them. A clear or a handoff gives the pane a new session; the snapshot then
 * names it in `continuedAs`, and watching that key carries on in the same pane.
 */
export class AgentChatService {
  readonly #options: Required<
    Omit<AgentChatServiceOptions, 'handoffStepMs' | 'handoffTimeoutMs' | 'handoffClearTimeoutMs'>
  >;
  readonly #locator: TranscriptLocator;
  readonly #handoffs: Handoffs;
  readonly #listeners = new Set<(snapshot: AgentChatSnapshot) => void>();
  readonly #noticeListeners = new Set<(notice: string) => void>();
  readonly #continuations = new Map<string, Continuation>();
  /** The panes an action is under way in, so a second can't act on what the first is changing. */
  readonly #busyPanes = new Set<string>();
  /** When mboard last pressed Esc in each pane, by `Date.now()`, so the next waits out the gap (ADR 0064). */
  readonly #lastEscapeAt = new Map<string, number>();
  #watched: Watched | null = null;
  #watchedUntil = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #sweepTimer: ReturnType<typeof setInterval>;
  #polling: Promise<void> | null = null;
  #fingerprint = '';

  constructor(options: AgentChatServiceOptions) {
    this.#options = { ...DEFAULTS, ...options };
    this.#locator = new TranscriptLocator(options.elapsed);
    this.#handoffs = new Handoffs({
      herdr: options.herdr,
      elapsed: options.elapsed,
      onChange: (paneId) => this.#onHandoffChange(paneId),
      onNotice: (notice) => this.notify(notice),
      stepMs: options.handoffStepMs,
      writeTimeoutMs: options.handoffTimeoutMs,
      clearTimeoutMs: options.handoffClearTimeoutMs,
    });
    this.#sweepAskedQuestions();
    this.#sweepTimer = setInterval(() => this.#sweepAskedQuestions(), this.#options.askedQuestionsSweepMs);
    this.#sweepTimer.unref?.();
  }

  /** Tells `listener` what the person should hear, such as a handoff that failed, whether or not it is watched. */
  onNotice(listener: (notice: string) => void): () => void {
    this.#noticeListeners.add(listener);
    return () => {
      this.#noticeListeners.delete(listener);
    };
  }

  /** Tells the person `notice` wherever they are in mboard, as a handoff that stops short does. */
  notify(notice: string): void {
    for (const listener of this.#noticeListeners) listener(notice);
  }

  onChange(listener: (snapshot: AgentChatSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Starts following the session with `key`, or keeps following it for another watch period. */
  async watch(key: string): Promise<AgentChatSnapshot> {
    if (this.#watched?.key !== key) this.#follow(key);
    this.#watchedUntil = this.#options.elapsed() + this.#options.watchMs;
    this.#timer ??= setInterval(() => void this.#tick(), this.#options.pollMs);
    if (this.#polling !== null) await this.#polling.catch(() => undefined);
    await this.poll();
    return this.#snapshot();
  }

  /** The skills and commands the session with `key` can run by typing `/name`, for the chat's picker (ADR 0038). */
  async slashCommands(key: string): Promise<SlashCommand[]> {
    const record = this.#options.recordOf(key) ?? this.#continuations.get(key)?.record;
    if (record === undefined) throw new Error(ChatMessage.gone);
    return this.#options.slashCommandsOf(key, record);
  }

  /** Stops following, when the drawer closes. Handoffs carry on. */
  unwatch(): void {
    this.#stopTimer();
    this.#release();
  }

  /**
   * Sends `text` as the person's next message. Claude Code queues it when Claude is mid-turn. While Claude waits at a
   * prompt, Esc backs out of it first, as the person would at the terminal (ADR 0064).
   */
  async send(key: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error(ChatMessage.empty);
    if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) throw new Error(ChatMessage.tooLong);
    if (hasControlCharacters(trimmed)) throw new Error(ChatMessage.controlCharacters);
    await this.#act(key, async (agent) => {
      this.#refuseDuringHandoff(agent);
      const ready = await this.#backOutOfPrompts(key, agent);
      await this.#prompt(ready, trimmed);
      this.#handoffs.forgetUnsentNote(agent.paneId, agent.sessionId);
    });
  }

  /**
   * Presses Esc once, which stops Claude's turn, and stops a handoff whose note Claude is writing. After a handoff
   * has typed `/clear`, it refuses: the turn it would stop is the fresh session's.
   */
  async interrupt(key: string): Promise<void> {
    await this.#act(key, async (agent) => {
      if (agent.status !== 'working') throw new Error(ChatMessage.notWorking);
      const stage = this.#handoffs.stageOf(agent.paneId);
      if (stage === 'clearing' || stage === 'continuing') throw new Error(ChatMessage.handoffCleared);
      this.#handoffs.cancel(agent.paneId);
      await this.#pressEscape(agent);
    });
  }

  /**
   * Presses one key to answer the prompt the session is blocked at, only while the terminal shows what the person
   * saw when they chose it, `shown`, so a key can't answer a prompt they never saw. Esc, which only backs out, is
   * pressed whatever the terminal shows, and stops a handoff whose note Claude is writing, as Stop does.
   */
  async answer(key: string, keys: readonly ChatKey[], shown: string): Promise<void> {
    if (keys.length !== 1) throw new Error(ChatMessage.oneKey);
    await this.#act(key, async (agent) => {
      if (!(await this.#isWaitingOnYou(key, agent))) throw new Error(ChatMessage.notBlocked);
      if (keys[0] === 'esc') {
        this.#handoffs.cancel(agent.paneId);
        await this.#pressEscape(agent);
        return;
      }
      const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
      const isSeen = screen !== null && shown.trim() !== '' && sameScreen(screen, shown);
      if (!isSeen) throw new Error(ChatMessage.screenChanged);
      await this.#sendKeys(agent, keys);
    });
  }

  /**
   * Answers the question Claude is waiting on, as the person would at the terminal: the answer's number picks it, and
   * the number of the row after Claude's answers, the person's own, then their words and Enter, write one, and Esc
   * declines it (ADR 0042). At the review step of a call of several questions, the Submit row's number submits the
   * answers and Esc declines the call (ADR 0044). Only while that very question call is open, the question can be
   * picked by number, unless declined, and the terminal shows that question or step, whichever other calls are open
   * (ADR 0063), so an answer can't land on a prompt the person never saw, and a decline pressed after the question
   * went can't stop Claude's turn.
   */
  async answerQuestion(key: string, request: QuestionAnswerRequest): Promise<void> {
    await this.#act(key, async (agent) => {
      await this.poll();
      const watched = this.#watched?.key === key ? this.#watched : null;
      const entries = watched === null ? [] : this.#entriesOf(watched);
      const open = openQuestionsOf(entries).find((entry) => entry.toolUseId === request.toolUseId);
      if (open === undefined) {
        if (agent.status !== 'blocked') throw new Error(ChatMessage.notBlocked);
        throw new Error(ChatMessage.questionGone);
      }
      const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
      const shown = screen === null ? null : shownQuestionOf(entries, screen);
      const isShownCall = shown?.toolUseId === request.toolUseId;
      if (agent.status !== 'blocked' && !isShownCall) throw new Error(ChatMessage.notBlocked);
      const isAtReview = request.questionIndex === open.questions.length;
      if (isAtReview) {
        const review = isShownCall && shown?.step.kind === 'review' ? shown.step.review : null;
        await this.#answerReview(agent, review, request.choice);
        return;
      }
      const question = open.questions[request.questionIndex];
      if (question === undefined) throw new Error(ChatMessage.questionGone);
      const { choice } = request;
      if (choice.kind === 'submit') throw new Error(ChatMessage.noSuchAnswer);
      if (
        choice.kind === 'options'
          ? !isQuestionTickable(question)
          : choice.kind !== 'decline' && !isQuestionPickable(question)
      ) {
        throw new Error(ChatMessage.questionNotPickable);
      }
      if (!isShownCall || shown?.activeIndex !== request.questionIndex) {
        throw new Error(ChatMessage.questionNotShown);
      }
      if (choice.kind === 'decline') {
        this.#handoffs.cancel(agent.paneId);
        await this.#pressEscape(agent);
        return;
      }
      if (choice.kind === 'option') {
        if (choice.index >= question.options.length) throw new Error(ChatMessage.noSuchAnswer);
        await this.#sendKeys(agent, [numberKey(choice.index + 1)]);
        return;
      }
      if (choice.kind === 'options') {
        await this.#tickAnswers(agent, entries, open, request.questionIndex, choice.indexes);
        return;
      }
      await this.#sendKeys(agent, [numberKey(question.options.length + 1)]);
      await this.#pause();
      await this.#typeText(agent, choice.text);
      await this.#pause();
      await this.#sendKeys(agent, ['enter']);
    });
  }

  /**
   * Ticks just the answers at `wanted` of the question at `questionIndex`, one that takes several, and moves on, as the
   * person would at the terminal (ADR 0049): each answer's digit ticks or unticks it, from the ticks the terminal shows;
   * then, once the terminal shows exactly those ticked, the cursor goes down to Next or Submit and Enter presses it.
   * A cursor resting on the row for one's own answer with nothing written there, as after a key the terminal let go, is
   * moved up off it first, since a digit there would be typed as text; one already on Next or Submit stays there. It
   * presses nothing while that row is ticked, as when the person wrote their own answer at the terminal, or when no row
   * shows the cursor. It reads the screen after every key, stops when a digit moved the cursor, presses down again only
   * when two reads agree the terminal let one go, and stops rather than press on a screen it doesn't expect, so the
   * terminal may be left with some answers ticked but never moves on with answers the person didn't choose.
   */
  async #tickAnswers(
    agent: HerdrAgent,
    entries: readonly ChatEntry[],
    open: ChatQuestionEntry,
    questionIndex: number,
    wanted: readonly number[],
  ): Promise<void> {
    const question = open.questions[questionIndex];
    if (question === undefined) throw new Error(ChatMessage.questionGone);
    if (wanted.length === 0 || wanted.some((index) => index >= question.options.length)) {
      throw new Error(ChatMessage.noSuchAnswer);
    }
    const readTicks = async (): Promise<TicksShown> => {
      const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
      const onScreen = screen === null ? null : shownQuestionOf(entries, screen);
      const isThisQuestion = onScreen?.toolUseId === open.toolUseId && onScreen.activeIndex === questionIndex;
      const shown = screen !== null && isThisQuestion ? ticksShownOn(question, screen) : null;
      if (shown === null) throw new Error(ChatMessage.questionNotShown);
      return shown;
    };
    const press = async (key: ChatKey): Promise<TicksShown> => {
      await this.#sendKeys(agent, [key]);
      await this.#pause();
      return readTicks();
    };
    const ownRow = question.options.length + 1;
    const confirmRow = question.options.length + 2;
    const isWanted = (ticks: TicksShown): boolean =>
      !ticks.isOwnTicked && digitsToTick(ticks.ticked, wanted).length === 0;

    const pressDown = async (from: TicksShown): Promise<TicksShown> => {
      const moved = await press('down');
      if (moved.cursorRow !== from.cursorRow) return moved;
      await this.#pause();
      return readTicks();
    };

    let shown = await readTicks();
    if (shown.isOwnTicked) throw new Error(ChatMessage.ownAnswerAtTerminal);
    if (shown.cursorRow === ownRow) shown = await press('up');
    const cursor = shown.cursorRow;
    if (shown.isOwnTicked || cursor === null || cursor === ownRow) throw new Error(ChatMessage.screenChanged);
    for (const digit of digitsToTick(shown.ticked, wanted)) {
      shown = await press(numberKey(digit));
      if (shown.cursorRow !== cursor) throw new Error(ChatMessage.screenChanged);
    }
    for (let steps = 0; shown.cursorRow !== confirmRow; steps += 1) {
      const isOnTheWay = shown.cursorRow !== null && shown.cursorRow < confirmRow;
      if (!isWanted(shown) || !isOnTheWay || steps >= confirmRow) throw new Error(ChatMessage.screenChanged);
      shown = await pressDown(shown);
    }
    if (!isWanted(shown)) throw new Error(ChatMessage.screenChanged);
    await this.#sendKeys(agent, ['enter']);
  }

  /**
   * Submits a call's answers, or declines the call, at its review step, `review`, as the terminal shows it now for
   * these questions, or `null` when it doesn't, and, to submit, only when it lists the very answers the person saw
   * (ADR 0044).
   */
  async #answerReview(
    agent: HerdrAgent,
    review: QuestionReview | null,
    choice: QuestionAnswerRequest['choice'],
  ): Promise<void> {
    if (choice.kind !== 'submit' && choice.kind !== 'decline') throw new Error(ChatMessage.noSuchAnswer);
    if (review === null) throw new Error(ChatMessage.reviewNotShown);
    if (choice.kind === 'decline') {
      this.#handoffs.cancel(agent.paneId);
      await this.#pressEscape(agent);
      return;
    }
    const isSeen =
      choice.answers.length === review.answers.length &&
      review.answers.every((answer, index) => answer === choice.answers[index]);
    if (!isSeen) throw new Error(ChatMessage.screenChanged);
    await this.#sendKeys(agent, [numberKey(review.submitNumber)]);
  }

  /**
   * Compacts or clears the session's context, or hands off to a fresh session and clears this one, once Claude is
   * idle. While Claude waits at a prompt, Esc backs out of it first (ADR 0064).
   */
  async command(key: string, command: ChatCommand): Promise<void> {
    await this.#act(key, async (agent) => {
      this.#refuseDuringHandoff(agent);
      const ready = await this.#backOutOfPrompts(key, agent);
      if (!isAtRest(ready)) throw new Error(ChatMessage.busy);
      if (command === 'compact') await this.#prompt(ready, '/compact');
      if (command === 'clear') await this.#prompt(ready, '/clear');
      if (command === 'handoff') await this.#startHandoff(key, ready);
      this.#handoffs.forgetUnsentNote(agent.paneId, agent.sessionId);
    });
  }

  /**
   * Presses `terminalKey` in what the session's terminal shows in place of the input box, `shown` being the screen the
   * person chose it on: in a menu (ADR 0068), only while Claude is at rest, the terminal still shows that menu and the
   * menu offers the key; in the terminal fallback (ADR 0069), only while that very screen still shows and the fallback
   * offers the key now. Esc keeps its gap from the last, and Space is typed, as Herdr names no key for it. Nothing is
   * pressed during a handoff.
   */
  async pressTerminalKey(key: string, terminalKey: TerminalKey, shown: string): Promise<void> {
    await this.#act(key, async (agent) => {
      const seen = await this.#seenTerminal(key, agent, shown);
      const offered = seen.overlay?.keys.map((hinted) => hinted.key) ?? seen.fallback?.keys ?? [];
      if (!offered.includes(terminalKey)) throw new Error(ChatMessage.keyNotOffered);
      if (terminalKey === 'esc') await this.#pressEscape(agent);
      else if (terminalKey === 'space') await this.#typeText(agent, ' ');
      else await this.#sendKeys(agent, [terminalKey]);
    });
  }

  /**
   * Types `text`, one line, into what the session's terminal shows in place of the input box, `shown` being the screen
   * the person typed it on: into a menu's search box (ADR 0068), a menu without one taking no typing, as its letters
   * and digits can pick a row; or into the terminal fallback while that very screen still shows and the fallback takes
   * typing now: at rest, and not at a prompt (ADR 0069).
   */
  async typeIntoTerminal(key: string, text: string, shown: string): Promise<void> {
    if (text.trim() === '') throw new Error(ChatMessage.terminalTextEmpty);
    if (text.length > MAX_TERMINAL_TEXT_LENGTH) throw new Error(ChatMessage.terminalTextTooLong);
    if (hasControlCharacters(text) || /[\n\t]/.test(text)) throw new Error(ChatMessage.terminalTextOneLine);
    await this.#act(key, async (agent) => {
      const { overlay, fallback } = await this.#seenTerminal(key, agent, shown);
      if (overlay !== null && !overlay.canType) throw new Error(ChatMessage.noSearchBox);
      if (fallback !== null && !fallback.canType) throw new Error(ChatMessage.terminalNoTyping);
      await this.#typeText(agent, text);
    });
  }

  /**
   * What the person saw on `shown`, when the pane `agent` runs in still shows it: a menu while Claude is at rest, as
   * `#seenOverlay` checks it, or else the terminal fallback (ADR 0069) for that very screen, read afresh and the same
   * but for trailing spaces and blank lines, with what it offers now that Claude is at rest or working. Refuses during a handoff, while
   * Herdr says Claude waits, whose prompt has keys of its own, and once the input box mboard knows is back.
   */
  async #seenTerminal(
    key: string,
    agent: HerdrAgent,
    shown: string,
  ): Promise<{ overlay: TerminalOverlay | null; fallback: TerminalFallback | null }> {
    this.#refuseDuringHandoff(agent);
    if (terminalOverlayOf(shown) !== null && isAtRest(agent)) {
      return { overlay: await this.#seenOverlay(key, agent, shown), fallback: null };
    }
    if (shown.trim() === '' || isInputBoxShownOn(shown)) throw new Error(ChatMessage.menuGone);
    if (agent.status === 'blocked') throw new Error(ChatMessage.blocked);
    if (!isAtRest(agent) && agent.status !== 'working') throw new Error(ChatMessage.busy);
    const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
    if (screen === null) throw new Error(ChatMessage.terminalChanged);
    if (isInputBoxShownOn(screen)) throw new Error(ChatMessage.terminalBack);
    if (!isSameScreenExactly(screen, shown)) throw new Error(ChatMessage.terminalChanged);
    return { overlay: null, fallback: this.#fallbackFor(key, agent.status, screen) };
  }

  /**
   * The terminal fallback for `screen` of the session with `key`, while Herdr says `status` (ADR 0069): an open
   * question on it counts as a prompt, whatever Herdr says (ADR 0063).
   */
  #fallbackFor(key: string, status: HerdrAgentStatus, screen: string): TerminalFallback | null {
    return terminalFallbackOf(screen, {
      isWorking: status === 'working',
      isPrompt: this.#isOpenQuestionOn(key, screen),
    });
  }

  /**
   * The menu the pane `agent` runs in shows now, read afresh, when it is the one the person saw on `shown`: the same
   * title and keys hint, or the same menu lines when it shows no hint. Refuses while the screen shows an open question
   * of the session with `key`, whatever Herdr says (ADR 0063), and while Claude isn't at rest, so nothing lands in a prompt
   * or a turn, and once the input box is back.
   */
  async #seenOverlay(key: string, agent: HerdrAgent, shown: string): Promise<TerminalOverlay> {
    if (agent.status === 'blocked') throw new Error(ChatMessage.blocked);
    if (!isAtRest(agent)) throw new Error(ChatMessage.busy);
    const seen = terminalOverlayOf(shown);
    if (seen === null) throw new Error(ChatMessage.menuGone);
    const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
    if (screen !== null && this.#isOpenQuestionOn(key, screen)) throw new Error(ChatMessage.blocked);
    const overlay = screen === null ? null : terminalOverlayOf(screen);
    if (screen === null || overlay === null) throw new Error(ChatMessage.menuGone);
    const isSame =
      seen.hint === ''
        ? sameScreen(overlay.part, seen.part)
        : overlay.hint === seen.hint && overlay.title === seen.title;
    if (!isSame) throw new Error(ChatMessage.menuChanged);
    return overlay;
  }

  /** Runs one action on the session's agent, read afresh, with no other action under way in its pane. */
  async #act(key: string, action: (agent: HerdrAgent) => Promise<void>): Promise<void> {
    const agent = await this.#agentFor(key);
    if (this.#busyPanes.has(agent.paneId)) throw new Error(ChatMessage.actionRunning);
    this.#busyPanes.add(agent.paneId);
    try {
      await action(agent);
    } finally {
      this.#busyPanes.delete(agent.paneId);
      this.#peek(key);
      this.#pollSoon();
    }
  }

  /** Reads everything once. Polls never overlap. */
  async poll(): Promise<void> {
    this.#polling ??= this.#refresh().finally(() => {
      this.#polling = null;
    });
    await this.#polling;
  }

  /**
   * Adds the question hook to every Claude profile's settings, when the person asks (ADR 0040), and reads again
   * whether the followed session's profile runs it.
   */
  async setUpQuestionHook(): Promise<QuestionHookSetup> {
    const setup = await this.#options.questionHook.setUp();
    if (this.#watched !== null) this.#watched.questionHookAt = 0;
    this.#pollSoon();
    return setup;
  }

  /** Moves every handoff on once, as its own timer does. */
  async stepHandoffs(): Promise<void> {
    await this.#handoffs.step();
  }

  close(): void {
    this.unwatch();
    this.#handoffs.close();
    clearInterval(this.#sweepTimer);
  }

  #sweepAskedQuestions(): void {
    this.#options.askedQuestions.sweep().catch(() => undefined);
  }

  /** Follows the session with `key`, found before the one followed now is let go. */
  #follow(key: string): void {
    const continuation = this.#continuations.get(key);
    const record = this.#options.recordOf(key) ?? continuation?.record;
    if (record === undefined) throw new Error(ChatMessage.gone);
    this.#release();
    this.#watched = {
      key,
      record,
      tail: new TranscriptTail(),
      transcript: null,
      entries: [],
      paneId: continuation?.paneId ?? null,
      agent: null,
      lookupAt: 0,
      isHerdrAnswering: true,
      screen: null,
      continuedAs: null,
      asked: null,
      questionHook: null,
      questionHookAt: 0,
      restScreenAt: 0,
      peekUntil: this.#options.elapsed() + this.#options.peekMs,
      otherReads: 0,
    };
    this.#fingerprint = '';
  }

  #release(): void {
    this.#watched = null;
  }

  async #tick(): Promise<void> {
    if (this.#options.elapsed() > this.#watchedUntil) {
      this.#stopTimer();
      return;
    }
    try {
      await this.poll();
    } catch (error) {
      console.error('mboard could not read the agent chat:', error instanceof Error ? error.message : error);
    }
  }

  /** Reads the terminal of the session with `key` at every poll for a while, as after the drawer acted on it. */
  #peek(key: string): void {
    if (this.#watched?.key === key) this.#watched.peekUntil = this.#options.elapsed() + this.#options.peekMs;
  }

  #pollSoon(): void {
    this.poll().catch((error: unknown) =>
      console.error('mboard could not read the agent chat:', error instanceof Error ? error.message : error),
    );
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  /**
   * Reads what Herdr shows, then the transcript, so a question on the screen always comes with the transcript entry
   * Claude Code wrote before showing it: the drawer never sees a prompt without the question behind it.
   */
  async #refresh(): Promise<void> {
    const watched = this.#watched;
    if (watched === null) return;
    await this.#readAgent(watched);
    await this.#readTranscript(watched);
    await this.#readAskedQuestion(watched);
    await this.#readQuestionHook(watched);
    if (this.#watched === watched) this.#publish();
  }

  /**
   * Reads the question the hook saw the session ask, while it waits at a prompt that none of the transcript's open
   * questions accounts for: Claude Code writes a question asked on its own to the transcript only once it is
   * answered (ADR 0040). Of the questions the hook saw (ADR 0063), only the latest the terminal shows, or whose review
   * step it shows (ADR 0044), counts, so a question left over from a session that ended mid-question never stands in
   * for another prompt.
   */
  async #readAskedQuestion(watched: Watched): Promise<void> {
    const { screen } = watched;
    const isUnaccounted =
      watched.agent?.status === 'blocked' && screen !== null && shownQuestionOf(watched.entries, screen) === null;
    const saved = isUnaccounted
      ? await this.#options.askedQuestions
          .open(watched.record.sessionId, (toolUseId) => isInConversation(watched.entries, toolUseId))
          .catch((): AskedQuestion[] => [])
      : [];
    const shown = saved.filter(
      (asked) => screen !== null && shownQuestionOf(withAskedQuestion([], asked), screen) !== null,
    );
    watched.asked = shown.at(-1) ?? null;
  }

  async #readQuestionHook(watched: Watched): Promise<void> {
    const { elapsed, questionHook } = this.#options;
    if (elapsed() < watched.questionHookAt) return;
    watched.questionHookAt = elapsed() + QUESTION_HOOK_CHECK_MS;
    watched.questionHook = await questionHook
      .status(watched.record.configDir)
      .catch((): QuestionHookStatus => 'unreadable');
  }

  /**
   * Backs out of the prompt the session waits at, as the person would at the terminal before doing something else
   * (ADR 0064). It acts only on a prompt the bottom of the screen shows, while Herdr says Claude is blocked, or says
   * it works and the prompt is an open question of the session the drawer follows. Otherwise it returns the agent as
   * it is, says to answer first wherever typing could land in a prompt (see `#mayTypeInto`), or says to close a menu
   * the terminal shows in place of the input box while Claude is at rest (ADR 0068). Then it presses Esc
   * and reads the pane a step apart. Each new prompt, as each question call of a message shows after the last, gets
   * one Esc, pressed only once the gap since the last Esc has passed and the prompt still shows. It returns once two
   * reads in a row show no prompt and Claude is at rest; a read that fails counts as neither. It throws when the same
   * prompt stays, when Claude never comes to rest, when Herdr stops answering after Esc, or after `ESCAPE_DEADLINE_MS`.
   */
  async #backOutOfPrompts(key: string, agent: HerdrAgent): Promise<HerdrAgent> {
    const first = await this.#readPane(agent);
    const isWaiting =
      first.kind === 'prompt' &&
      (agent.status === 'blocked' || (agent.status === 'working' && this.#isOpenQuestionOn(key, first.screen)));
    if (!isWaiting) {
      if (!this.#mayTypeInto(key, agent, first)) throw new Error(ChatMessage.blocked);
      if (isAtRest(agent) && this.#isMenuOn(key, first)) throw new Error(ChatMessage.menuOpen);
      if (agent.status === 'working' && first.kind === 'clear' && isOtherScreen(first.screen)) {
        throw new Error(ChatMessage.terminalBusy);
      }
      return agent;
    }
    const deadline = Date.now() + ESCAPE_DEADLINE_MS;
    let current = agent;
    let read: PaneRead = first;
    let escapedFrom: string | null = null;
    let escapes = 0;
    let settledReads = 0;
    let stayingReads = 0;
    for (let check = 0; check < ESCAPE_CHECKS && Date.now() < deadline; check += 1) {
      if (read.kind === 'clear') {
        if (isAtRest(current) && this.#isMenuOn(key, read)) throw new Error(ChatMessage.menuOpen);
        const isSettled = isAtRest(current) && !this.#isOpenQuestionOn(key, read.screen);
        settledReads = isSettled ? settledReads + 1 : 0;
        if (settledReads >= SETTLED_READS) return current;
      } else if (read.kind === 'prompt') {
        settledReads = 0;
        const isNewPrompt = escapedFrom === null || promptPartOf(read.screen) !== promptPartOf(escapedFrom);
        const isPressable = isNewPrompt && (escapes === 0 || (await this.#isStillShownAfterGap(current, read.screen)));
        if (isPressable && escapes >= MAX_ESCAPES) throw new Error(ChatMessage.stillWaiting);
        if (isPressable) {
          await this.#pressEscape(current);
          escapedFrom = read.screen;
          escapes += 1;
          stayingReads = 0;
        } else {
          stayingReads += 1;
          if (stayingReads >= STAYING_READS) throw new Error(ChatMessage.stillWaiting);
        }
      } else {
        settledReads = 0;
      }
      await this.#pause();
      current = await this.#readAfterEscape(current);
      read = await this.#readPane(current);
    }
    if (read.kind === 'unreadable') throw new Error(ChatMessage.escapedNotSent);
    const isStillWaiting = read.kind === 'prompt' || current.status === 'blocked';
    throw new Error(isStillWaiting ? ChatMessage.stillWaiting : ChatMessage.busy);
  }

  /**
   * Whether text may be typed into the pane `agent` runs in, as first read, `read`, with no Esc pressed: never while
   * Herdr says blocked, while the bottom of the screen shows a prompt, while the screen shows an open question of the
   * session the drawer follows, whatever its footer, nor when the screen couldn't be read while that session has an
   * open question, so a message never lands in a prompt the person didn't answer.
   */
  #mayTypeInto(key: string, agent: HerdrAgent, read: PaneRead): boolean {
    if (agent.status === 'blocked' || read.kind === 'prompt') return false;
    if (read.kind === 'clear') return !this.#isOpenQuestionOn(key, read.screen);
    const watched = this.#watched?.key === key ? this.#watched : null;
    return watched === null || openQuestionsOf(this.#entriesOf(watched)).length === 0;
  }

  /** What the bottom of the pane `agent` runs in shows now, read whatever Herdr says Claude is doing. */
  async #readPane(agent: HerdrAgent): Promise<PaneRead> {
    const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
    if (screen === null || screen.trim() === '') return { kind: 'unreadable' };
    return isPromptShownOn(screen) ? { kind: 'prompt', screen } : { kind: 'clear', screen };
  }

  /**
   * Whether a menu shows in place of the input box (ADR 0068): on `read`, or, when it couldn't be read, on the last
   * screen read of the session with `key` the drawer follows, so a failed read never lets a message into a menu.
   */
  #isMenuOn(key: string, read: PaneRead): boolean {
    if (read.kind !== 'unreadable') return terminalOverlayOf(read.screen) !== null;
    const last = this.#watched?.key === key ? this.#watched.screen : null;
    return last !== null && terminalOverlayOf(last) !== null;
  }

  /** Whether `screen` shows an open question of the session with `key`, while the drawer follows it (ADR 0063). */
  #isOpenQuestionOn(key: string, screen: string): boolean {
    const watched = this.#watched?.key === key ? this.#watched : null;
    return watched !== null && shownQuestionOf(this.#entriesOf(watched), screen) !== null;
  }

  /**
   * Whether the prompt on `screen` still shows, the same, once the gap since the last Esc on the pane has passed,
   * while Herdr says Claude is blocked or working, so the next Esc lands on it rather than making a double Esc.
   */
  async #isStillShownAfterGap(agent: HerdrAgent, screen: string): Promise<boolean> {
    await this.#waitOutEscapeGap(agent.paneId);
    const now = await this.#readAfterEscape(agent);
    if (now.status !== 'blocked' && now.status !== 'working') return false;
    const shown = await this.#readPane(now);
    return shown.kind === 'prompt' && promptPartOf(shown.screen) === promptPartOf(screen);
  }

  /**
   * Presses Esc in the pane `agent` runs in, never sooner than `escapeGapMs` after the last Esc mboard pressed there,
   * by any action, so two can't make the double Esc that opens Claude Code's rewind menu (ADR 0064).
   */
  async #pressEscape(agent: HerdrAgent): Promise<void> {
    await this.#waitOutEscapeGap(agent.paneId);
    try {
      await this.#sendKeys(agent, ['esc']);
    } finally {
      this.#lastEscapeAt.set(agent.paneId, Date.now());
    }
  }

  /** Waits until `escapeGapMs` has passed since the last Esc mboard pressed in the pane `paneId`. */
  async #waitOutEscapeGap(paneId: string): Promise<void> {
    const last = this.#lastEscapeAt.get(paneId);
    const left = last === undefined ? 0 : last + this.#options.escapeGapMs - Date.now();
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
  }

  /** The agent read afresh after Esc was pressed, saying nothing was sent when Herdr doesn't answer. */
  async #readAfterEscape(agent: HerdrAgent): Promise<HerdrAgent> {
    let read: HerdrAgent | null;
    try {
      read = await this.#options.herdr.get(agent.paneId);
    } catch {
      throw new Error(ChatMessage.escapedNotSent);
    }
    if (read === null) throw new Error(ChatMessage.gone);
    return read;
  }

  /** The conversation as the drawer shows it: the transcript's, with the question the hook saw Claude ask. */
  #entriesOf(watched: Watched): ChatEntry[] {
    return withAskedQuestion(watched.entries, watched.asked);
  }

  /**
   * What the session is doing as the drawer tells it: blocked while the terminal shows one of its open questions,
   * though Herdr says it is working, as Herdr may not say so again for a second question call in the same turn
   * (ADR 0063).
   */
  #statusOf(watched: Watched): HerdrAgentStatus | null {
    const status = watched.agent?.status ?? null;
    if (status !== 'working' || watched.screen === null) return status;
    return shownQuestionOf(this.#entriesOf(watched), watched.screen) === null ? status : 'blocked';
  }

  /**
   * Whether the session with `key`, run by `agent`, waits on the person: Herdr says so, or, while Herdr says it is
   * working, the terminal shows one of its open questions now, read afresh rather than from the last poll.
   */
  async #isWaitingOnYou(key: string, agent: HerdrAgent): Promise<boolean> {
    if (agent.status === 'blocked') return true;
    const watched = this.#watched?.key === key ? this.#watched : null;
    if (agent.status !== 'working' || watched === null) return false;
    const entries = this.#entriesOf(watched);
    if (openQuestionsOf(entries).length === 0) return false;
    const screen = await this.#options.herdr.screen(agent.paneId).catch(() => null);
    return screen !== null && shownQuestionOf(entries, screen) !== null;
  }

  async #readTranscript(watched: Watched): Promise<void> {
    if (watched.transcript === null) {
      const location = await this.#locator.locate(
        watched.record.configDir,
        watched.record.sessionId,
        watched.record.cwd,
      );
      watched.transcript = location?.transcript ?? null;
    }
    if (watched.transcript === null) return;
    const read = await watched.tail.read(watched.transcript);
    if (read === null) return;
    if (read.restarted) watched.entries = foldChat([], read.entries);
    else if (read.entries.length > 0) watched.entries = foldChat(watched.entries, read.entries);
  }

  /**
   * Reads what Herdr says the session's pane is doing. A pane that now runs another session has moved on, after a
   * clear or a handoff: the snapshot names that session, and the pane keeps being followed. Herdr not installed
   * counts as the session not running in Herdr; Herdr not answering is told apart. Either way the session is read
   * only, and Herdr is asked again only now and then, as it is for a session it doesn't run.
   */
  async #readAgent(watched: Watched): Promise<void> {
    const { herdr, elapsed, lookupMs } = this.#options;
    if (elapsed() < watched.lookupAt) return;
    try {
      let agent = watched.paneId === null ? null : await herdr.get(watched.paneId);
      if (watched.paneId !== null && agent === null) watched.paneId = null;
      if (watched.paneId === null) {
        agent = await herdr.findBySession(watched.record.sessionId);
        watched.paneId = agent?.paneId ?? null;
        if (agent === null) watched.lookupAt = elapsed() + lookupMs;
      }
      if (agent !== null) this.#noteContinuation(watched, agent);
      watched.agent = agent;
      watched.isHerdrAnswering = true;
      const isLive = agent !== null && (isAtRest(agent) || agent.status === 'working');
      const isScreenWanted =
        agent?.status === 'blocked' ||
        (agent?.status === 'working' && openQuestionsOf(this.#entriesOf(watched)).length > 0) ||
        (isLive && this.#isLiveScreenDue(watched));
      if (agent !== null && isScreenWanted) {
        const screen = await herdr.screen(agent.paneId).catch(() => null);
        const isFailedRestingRead = isAtRest(agent) && screen === null;
        if (!isFailedRestingRead) {
          watched.screen = screen?.trim() ? screen : null;
          watched.otherReads = this.#isFallbackRead(agent, watched.screen) ? watched.otherReads + 1 : 0;
        }
        if (isLive && !isFailedRestingRead) watched.restScreenAt = elapsed() + this.#options.restScreenMs;
      } else if (!isLive) {
        watched.screen = null;
        watched.otherReads = 0;
      }
    } catch (error) {
      watched.agent = null;
      watched.screen = null;
      watched.otherReads = 0;
      watched.isHerdrAnswering = error instanceof HerdrNotFoundError;
      watched.lookupAt = elapsed() + lookupMs;
    }
  }

  /**
   * Whether `screen`, read while Herdr says `agent` is doing what it does, would show as the terminal fallback: Claude
   * at rest or working, something other than the input box, and no menu the drawer shows at rest (ADR 0069).
   */
  #isFallbackRead(agent: HerdrAgent, screen: string | null): boolean {
    if (!isAtRest(agent) && agent.status !== 'working') return false;
    if (!isOtherScreen(screen) || screen === null) return false;
    return !(isAtRest(agent) && terminalOverlayOf(screen) !== null);
  }

  /**
   * Whether to read the terminal of a session at rest or working at this poll (ADR 0068, ADR 0069): every few seconds,
   * to see a menu, or anything else, take the input box's place; at every poll for a while after the drawer opened the
   * session or acted on it; and at every poll while something other than the input box shows, so the drawer follows it
   * as it changes.
   */
  #isLiveScreenDue(watched: Watched): boolean {
    const now = this.#options.elapsed();
    return isOtherScreen(watched.screen) || now < watched.peekUntil || now >= watched.restScreenAt;
  }

  /** Names the session the pane runs now, when it isn't the one followed, and remembers it so it can be followed. */
  #noteContinuation(watched: Watched, agent: HerdrAgent): void {
    const sessionNow = this.#handoffs.freshSessionOf(agent.paneId) ?? agent.sessionId;
    if (sessionNow === null || sessionNow === watched.record.sessionId) return;
    const key = `${configDirOf(watched.key)}:${sessionNow}`;
    watched.continuedAs = key;
    this.#continuations.delete(key);
    this.#continuations.set(key, { record: { ...watched.record, sessionId: sessionNow }, paneId: agent.paneId });
    while (this.#continuations.size > MAX_CONTINUATIONS) {
      const oldest = this.#continuations.keys().next().value;
      if (oldest === undefined) break;
      this.#continuations.delete(oldest);
    }
  }

  #onHandoffChange(paneId: string): void {
    const watched = this.#watched;
    if (watched === null || watched.paneId !== paneId) return;
    if (watched.agent !== null) this.#noteContinuation(watched, watched.agent);
    this.#publish();
  }

  async #startHandoff(key: string, agent: HerdrAgent): Promise<void> {
    const watched = this.#watched?.key === key ? this.#watched : null;
    const record = watched?.record ?? this.#options.recordOf(key);
    if (record === undefined) throw new Error(ChatMessage.gone);
    const transcript =
      watched?.transcript ??
      (await this.#locator.locate(record.configDir, record.sessionId, record.cwd))?.transcript ??
      null;
    if (transcript === null) throw new Error(ChatMessage.noTranscript);
    await this.#handoffs.start({ paneId: agent.paneId, sessionId: record.sessionId, transcript }, (prompt) =>
      this.#prompt(agent, prompt),
    );
  }

  #refuseDuringHandoff(agent: HerdrAgent): void {
    if (this.#handoffs.stageOf(agent.paneId) !== null) throw new Error(ChatMessage.handoffRunning);
  }

  /**
   * The agent running the session with `key`, read afresh from Herdr: the pane already followed when it still runs
   * the session, else the one `agent list` names for it.
   */
  async #agentFor(key: string): Promise<HerdrAgent> {
    const watched = this.#watched?.key === key ? this.#watched : null;
    const record = watched?.record ?? this.#options.recordOf(key) ?? this.#continuations.get(key)?.record;
    if (record === undefined) throw new Error(ChatMessage.gone);
    const { herdr } = this.#options;
    try {
      const followed = watched?.paneId == null ? null : await herdr.get(watched.paneId);
      const agent =
        followed !== null && followed.sessionId === record.sessionId
          ? followed
          : await herdr.findBySession(record.sessionId);
      if (agent === null) throw new Error(ChatMessage.notInHerdr);
      if (watched !== null) {
        watched.agent = agent;
        watched.paneId = agent.paneId;
        watched.isHerdrAnswering = true;
        watched.lookupAt = 0;
      }
      return agent;
    } catch (error) {
      throw messageOf(error);
    }
  }

  async #prompt(agent: HerdrAgent, text: string): Promise<void> {
    try {
      await this.#options.herdr.prompt(agent.paneId, text);
    } catch (error) {
      throw messageOf(error);
    }
  }

  async #typeText(agent: HerdrAgent, text: string): Promise<void> {
    try {
      await this.#options.herdr.typeText(agent.paneId, text);
    } catch (error) {
      throw messageOf(error);
    }
  }

  #pause(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.#options.answerStepMs));
  }

  async #sendKeys(agent: HerdrAgent, keys: readonly TerminalKey[]): Promise<void> {
    try {
      await this.#options.herdr.sendKeys(agent.paneId, keys);
    } catch (error) {
      throw messageOf(error);
    }
  }

  #snapshot(): AgentChatSnapshot {
    const watched = this.#watched;
    if (watched === null) {
      return {
        key: '',
        entries: [],
        status: null,
        screen: null,
        overlay: null,
        fallback: null,
        handoff: null,
        continuedAs: null,
        isHerdrAnswering: true,
        unsentNote: null,
        questionHook: null,
      };
    }
    const status = this.#statusOf(watched);
    return {
      key: watched.key,
      entries: this.#entriesOf(watched),
      status,
      screen: status === 'blocked' ? watched.screen : null,
      overlay: this.#overlayOf(watched),
      fallback: this.#fallbackOf(watched, status),
      handoff: this.#handoffs.stageOf(watched.paneId),
      continuedAs: watched.continuedAs,
      isHerdrAnswering: watched.isHerdrAnswering,
      unsentNote: this.#handoffs.unsentNoteOf(watched.record.sessionId),
      questionHook: watched.questionHook,
    };
  }

  /** The menu the session's terminal shows in place of the input box while Claude is at rest, if any (ADR 0068). */
  #overlayOf(watched: Watched): TerminalOverlay | null {
    const { agent, screen } = watched;
    if (agent === null || !isAtRest(agent) || screen === null) return null;
    return this.#isOpenQuestionOn(watched.key, screen) ? null : terminalOverlayOf(screen);
  }

  /**
   * The terminal fallback while the session's terminal has shown something other than the input box, and no menu the
   * drawer shows, for two reads in a row, Claude is at rest or working, and no handoff is under way (ADR 0069); else
   * `null`.
   */
  #fallbackOf(watched: Watched, status: HerdrAgentStatus | null): TerminalFallback | null {
    const { screen } = watched;
    const isLive = status === 'idle' || status === 'done' || status === 'working';
    const isHandingOff = this.#handoffs.stageOf(watched.paneId) !== null;
    if (!isLive || isHandingOff || screen === null || watched.otherReads < SETTLED_READS) return null;
    if (this.#overlayOf(watched) !== null) return null;
    return this.#fallbackFor(watched.key, status, screen);
  }

  #publish(): void {
    const snapshot = this.#snapshot();
    const fingerprint = JSON.stringify([
      snapshot.key,
      snapshot.entries.length,
      snapshot.entries.at(-1)?.id,
      snapshot.entries[0]?.id,
      snapshot.entries.filter((entry) => entry.kind === 'question' && entry.answer !== null).length,
      snapshot.status,
      snapshot.screen,
      snapshot.overlay?.part,
      snapshot.fallback?.screen,
      snapshot.fallback?.keys.length,
      snapshot.handoff,
      snapshot.continuedAs,
      snapshot.isHerdrAnswering,
      snapshot.unsentNote,
      snapshot.questionHook,
    ]);
    if (fingerprint === this.#fingerprint) return;
    this.#fingerprint = fingerprint;
    for (const listener of this.#listeners) listener(snapshot);
  }
}
