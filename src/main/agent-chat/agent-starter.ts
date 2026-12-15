import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  agentWorkspaceLabel,
  configDirLabel,
  hasControlCharacters,
  herdrAgentName,
  withoutControlCharacters,
  isEmptyProjectHome,
  type AgentStartChoices,
  type AgentStartRequest,
  type AgentStartResult,
  type AgentStartSettings,
  type AgentWorkspaceDraft,
  type ProjectHome,
  MAX_WORKSPACES,
  projectHomeOf,
  suggestedWorkspaces,
  workspaceName,
} from '../../domain';
import { HERDR_TIMED_OUT, HerdrCommandError, HerdrNotFoundError, type RunHerdr } from '../agent-sessions/herdr';
import { SerialQueue } from '../fs/serial-queue';

/** The Claude Code option that appends a file's text to its system prompt, in an interactive session too. */
export const SYSTEM_PROMPT_FILE_FLAG = '--append-system-prompt-file';

/** The most Open agent hands over in a file, in bytes (ADR 0058). */
export const MAX_HANDED_OVER_BYTES = 256 * 1024;

/** The first message that asks Open agent's agent to read the prompt and tasks handed over in `file`. */
export function handOverMessage(file: string): string {
  return `Read ${file} and follow it. It holds my prompt and the tasks from my board, too long to send as a message.`;
}

/** The active profile's agent start settings: its default folder and the config folder its last agent used. */
export interface AgentStartSettingsStore {
  read(): Promise<AgentStartSettings>;
  update(patch: Partial<AgentStartSettings>): Promise<void>;
}

/** What starting agents needs from the rest of main. Timings are in milliseconds. */
export interface AgentStarterOptions {
  runHerdr: RunHerdr;
  settings: AgentStartSettingsStore;
  /** The Claude config folders the Agents view reads, by their real paths. */
  configDirs(): Promise<string[]>;
  home: string;
  /** Asks the person for a folder with the system's folder picker, or `null` when they cancel. */
  pickFolder(): Promise<string | null>;
  /**
   * The key the Agents view knows the Claude Code session `sessionId` by, in whichever config folder it runs, after
   * waiting a little for it to show; `null` when it doesn't.
   */
  findSession(sessionId: string): Promise<string | null>;
  /** Tells the person how a start that waited on them went, wherever they are in mboard. */
  onNotice(notice: string): void;
  /**
   * The file holding the system prompt every agent mboard starts is given (ADR 0057), written for the prompt kept now,
   * or `null` when none is kept.
   */
  systemPromptFile(): Promise<string | null>;
  /**
   * Writes a first message too long for the chat to a private file for the agent to read (ADR 0058), and resolves with
   * its path, in a folder the agent is given access to.
   */
  handOver(text: string): Promise<string>;
  sleep?: (milliseconds: number) => Promise<void>;
  /** A clock that always runs, in milliseconds, for deadlines. */
  elapsed?: () => number;
  isDirectory?: (folder: string) => Promise<boolean>;
  randomSuffix?: () => string;
  startTimeoutMs?: number;
  readyTimeoutMs?: number;
  sessionTimeoutMs?: number;
}

/**
 * `projects` with `project`'s home changed by `change`, matched without regard to case and kept under the name it
 * was first kept by. A home left with no folder or workspace is dropped.
 */
function withHome(
  projects: Readonly<Record<string, ProjectHome>>,
  project: string,
  change: (home: ProjectHome) => ProjectHome,
): Record<string, ProjectHome> {
  const key = Object.keys(projects).find((known) => known.toLowerCase() === project.toLowerCase()) ?? project;
  const current = Object.hasOwn(projects, key) ? projects[key] : undefined;
  const next = change(current ?? { folder: null, workspaceId: null });
  const { [key]: _previous, ...rest } = projects;
  return isEmptyProjectHome(next) ? rest : { ...rest, [key]: next };
}

const DEFAULTS = {
  startTimeoutMs: 60_000,
  readyTimeoutMs: 5 * 60_000,
  sessionTimeoutMs: 20_000,
};
const SESSION_POLL_MS = 500;
const HERDR_SLACK_MS = 10_000;
const MAX_PICKED_FOLDERS = 16;

/** What the person is told when an agent can't be started, or how one that waited went. */
export const AgentStartMessage = {
  notPicked: 'Choose the folder again, with Choose folder.',
  notFolder: "That folder isn't there any more. Choose another.",
  unknownConfig: "mboard doesn't know that Claude config folder. Choose one from the list.",
  workspaceUnnamed: 'Give every workspace a name.',
  projectWithoutFolder: 'Choose a folder for this project first.',
  projectFolderChanged: "This project's folder changed. Check it and start again.",
  workspaceNameTaken: 'Two workspaces can’t share a name.',
  workspaceUnknown: "That workspace isn't there any more. Open Settings again.",
  workspaceDuplicate: 'Two workspaces were the same one. Open Settings again.',
  workspaceConfigUnknown: (name: string) =>
    `mboard doesn't read the Claude config folder of ${name} any more. Choose another for it.`,
  tooManyWorkspaces: `mboard keeps up to ${MAX_WORKSPACES} workspaces.`,
  empty: 'Write a first message for the agent.',
  tooLong: `The first message can be up to ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString('en')} characters.`,
  controlCharacters: 'The first message can’t hold control characters.',
  noWorkspace: "Herdr didn't open a workspace for the agent. Check that Herdr is running.",
  notStarted: "Claude didn't start in Herdr, so mboard closed the workspace it opened.",
  sentAfterWait: (label: string) => `mboard sent your first message to the new agent in ${label}.`,
  notReady: (label: string) =>
    `The new agent in ${label} wasn't ready within five minutes, so mboard didn't send your first message. Type it in Herdr.`,
  lostTrack: (label: string) =>
    `mboard lost track of the new agent in ${label}, so it didn't send your first message. Type it in Herdr.`,
  openAgentTooLong:
    'The prompt and its tasks are too long to hand over in one go. Archive some of them, or choose fewer columns or column tags.',
  noConfig: 'mboard found no Claude config folder, such as ~/.claude, to start Claude under.',
  otherConfig: (label: string) =>
    `Claude started under ${label}, not the Claude config you chose. Check CLAUDE_CONFIG_DIR in your shell profile.`,
};

const isTimeout = (error: unknown): boolean =>
  error instanceof HerdrCommandError && (error.code === HERDR_TIMED_OUT || error.code === 'timeout');

const defaultSleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function isFolder(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

type Reply = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Reply {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringAt(value: unknown, ...keys: string[]): string | null {
  let current: unknown = value;
  for (const key of keys) current = isRecord(current) ? current[key] : undefined;
  return typeof current === 'string' ? current : null;
}

/** The workspace Herdr opened for an agent, with its tab and pane. */
interface OpenedWorkspace {
  workspaceId: string;
  tabId: string;
  paneId: string;
}

/**
 * Starts new Claude Code agents in Herdr (ADR 0029, ADR 0030). The folder is the active profile's default folder, set
 * in Settings, or one the person picks with the system's folder picker, which main remembers, so the renderer can't
 * name a folder of its own. The config folder is one of those mboard reads, remembered for the next agent, and the
 * first message is the person's, since Herdr only knows a session once it has had one. mboard opens a workspace for
 * the agent without taking focus, starts Claude in it, sends the message, and returns the session's key for the chat
 * to open on. If Claude asks something first, such as whether to trust the folder, mboard shows that workspace in
 * Herdr and sends the message once Claude is ready.
 */
export class AgentStarter {
  readonly #options: Required<AgentStarterOptions>;
  readonly #picked: string[] = [];
  readonly #edits = new SerialQueue();
  readonly #listeners = new Set<() => void>();

  constructor(options: AgentStarterOptions) {
    this.#options = {
      ...DEFAULTS,
      sleep: defaultSleep,
      elapsed: () => performance.now(),
      isDirectory: isFolder,
      randomSuffix: () => randomBytes(3).toString('hex'),
      ...options,
    };
  }

  /** Tells `listener` each time the active profile's agent start choices change. Returns a function that stops. */
  onChoicesChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #announce(): void {
    for (const listener of this.#listeners) listener();
  }

  /**
   * The Claude config folders an agent can run under, shown as the person knows them, with the active profile's
   * default folder and the config folder its last agent started under, while mboard still reads it.
   */
  async choices(): Promise<AgentStartChoices> {
    const [dirs, saved] = await Promise.all([this.#options.configDirs(), this.#options.settings.read()]);
    return {
      configDirs: dirs.map((dir) => ({ path: dir, label: configDirLabel(dir, this.#options.home) })),
      folder: saved.folder,
      configDir: saved.configDir !== null && dirs.includes(saved.configDir) ? saved.configDir : null,
      workspaces: saved.workspaces ?? suggestedWorkspaces(dirs),
      projects: saved.projects,
      defaultWorkspaceId: saved.defaultWorkspaceId,
    };
  }

  /**
   * Keeps `workspaceId` as the active profile's default workspace (ADR 0057), or none for `null`: that of every
   * project without one of its own, and the one agents without a project and Open agent's run under. Choosing one of
   * the workspaces mboard suggests keeps them as the person's.
   *
   * @throws Error with a user-presentable message when there is no such workspace.
   */
  async setDefaultWorkspace(workspaceId: string | null): Promise<AgentStartChoices> {
    await this.#edits.run(async () => {
      const current = await this.choices();
      if (workspaceId !== null && !current.workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new Error(AgentStartMessage.workspaceUnknown);
      }
      const saved = await this.#options.settings.read();
      await this.#options.settings.update({
        workspaces: saved.workspaces ?? current.workspaces,
        defaultWorkspaceId: workspaceId,
      });
    });
    this.#announce();
    return this.choices();
  }

  /**
   * Keeps `drafts` as the active profile's workspaces (ADR 0051): each with a name and one of the Claude config
   * folders mboard reads; a draft without an id is a new workspace. A project whose workspace is gone keeps its folder
   * and has no workspace.
   *
   * @throws Error with a user-presentable message when a draft has no name, two share one, or one names a config
   * folder mboard doesn't read.
   */
  async saveWorkspaces(drafts: readonly AgentWorkspaceDraft[]): Promise<AgentStartChoices> {
    await this.#edits.run(async () => {
      const dirs = await this.#options.configDirs();
      const saved = await this.#options.settings.read();
      const before = saved.workspaces ?? suggestedWorkspaces(dirs);
      if (drafts.length > MAX_WORKSPACES) throw new Error(AgentStartMessage.tooManyWorkspaces);
      const workspaces = drafts.map((draft) => {
        const name = workspaceName(draft.name);
        if (name === null) throw new Error(AgentStartMessage.workspaceUnnamed);
        const isUnchanged = before.some((kept) => kept.id === draft.id && kept.configDir === draft.configDir);
        if (!isUnchanged && !dirs.includes(draft.configDir)) {
          throw new Error(AgentStartMessage.workspaceConfigUnknown(name));
        }
        return { id: draft.id ?? `workspace-${this.#options.randomSuffix()}`, name, configDir: draft.configDir };
      });
      const names = new Set(workspaces.map((workspace) => workspace.name.toLowerCase()));
      if (names.size !== workspaces.length) throw new Error(AgentStartMessage.workspaceNameTaken);
      if (new Set(workspaces.map((workspace) => workspace.id)).size !== workspaces.length) {
        throw new Error(AgentStartMessage.workspaceDuplicate);
      }
      const ids = new Set(workspaces.map((workspace) => workspace.id));
      const { projects } = saved;
      const kept = Object.fromEntries(
        Object.entries(projects).map(([project, home]) => [
          project,
          { ...home, workspaceId: home.workspaceId !== null && ids.has(home.workspaceId) ? home.workspaceId : null },
        ]),
      );
      const defaultWorkspaceId =
        saved.defaultWorkspaceId !== null && ids.has(saved.defaultWorkspaceId) ? saved.defaultWorkspaceId : null;
      await this.#options.settings.update({ workspaces, projects: kept, defaultWorkspaceId });
    });
    this.#announce();
    return this.choices();
  }

  /**
   * Asks the person for `project`'s folder with the system's folder picker, and keeps it as where the project's
   * agents start (ADR 0051). Nothing changes when they cancel.
   */
  async chooseProjectFolder(project: string): Promise<AgentStartChoices> {
    const folder = await this.#options.pickFolder();
    if (folder !== null) {
      const resolved = path.resolve(folder);
      await this.#editProject(project, (home) => ({ ...home, folder: resolved }));
    }
    return this.choices();
  }

  /**
   * Keeps `workspaceId` as the workspace `project`'s agents start in, or none for `null`. Choosing one of the
   * workspaces mboard suggests keeps them as the person's.
   *
   * @throws Error with a user-presentable message when there is no such workspace.
   */
  async setProjectWorkspace(project: string, workspaceId: string | null): Promise<AgentStartChoices> {
    await this.#edits.run(async () => {
      const current = await this.choices();
      if (workspaceId !== null && !current.workspaces.some((workspace) => workspace.id === workspaceId)) {
        throw new Error(AgentStartMessage.workspaceUnknown);
      }
      const saved = await this.#options.settings.read();
      const projects = withHome(saved.projects, project, (home) => ({ ...home, workspaceId }));
      await this.#options.settings.update({ workspaces: saved.workspaces ?? current.workspaces, projects });
    });
    this.#announce();
    return this.choices();
  }

  /**
   * Moves where `from`'s agents start to `to`, once the board renamed the project: its folder and workspace, matched
   * without regard to case. A project `to` that already has a home keeps it, taking from `from`'s only what it lacks.
   */
  async renameProject(from: string, to: string): Promise<AgentStartChoices> {
    const isMoved = await this.#edits.run(async () => {
      const { projects } = await this.#options.settings.read();
      const moving = projectHomeOf(projects, from);
      if (moving === null || from.toLowerCase() === to.toLowerCase()) return false;
      const fromKey = Object.keys(projects).find((known) => known.toLowerCase() === from.toLowerCase()) ?? from;
      const { [fromKey]: _moved, ...rest } = projects;
      const merged = withHome(rest, to, (kept) => ({
        folder: kept.folder ?? moving.folder,
        workspaceId: kept.workspaceId ?? moving.workspaceId,
      }));
      await this.#options.settings.update({ projects: merged });
      return true;
    });
    if (isMoved) this.#announce();
    return this.choices();
  }

  /** Forgets where `project`'s agents start, so the next one asks again. */
  async forgetProject(project: string): Promise<AgentStartChoices> {
    await this.#edits.run(async () => {
      const { projects } = await this.#options.settings.read();
      const key = Object.keys(projects).find((known) => known.toLowerCase() === project.toLowerCase());
      if (key === undefined) return;
      const { [key]: _forgotten, ...rest } = projects;
      await this.#options.settings.update({ projects: rest });
    });
    this.#announce();
    return this.choices();
  }

  async #editProject(project: string, change: (home: ProjectHome) => ProjectHome): Promise<void> {
    await this.#edits.run(async () => {
      const { projects } = await this.#options.settings.read();
      await this.#options.settings.update({ projects: withHome(projects, project, change) });
    });
    this.#announce();
  }

  /** Asks the person for the folder to start an agent in, and remembers it as one they chose. */
  async pickFolder(): Promise<string | null> {
    const folder = await this.#options.pickFolder();
    if (folder === null) return null;
    return this.#remember(path.resolve(folder));
  }

  /**
   * Asks the person for the folder new agents start in, with the system's folder picker, and keeps it in the active
   * profile. Resolves with the default folder after: the new one, or the one there was when they cancel.
   */
  async chooseDefaultFolder(): Promise<string | null> {
    const folder = await this.#options.pickFolder();
    if (folder === null) return (await this.#options.settings.read()).folder;
    const resolved = path.resolve(folder);
    await this.#edits.run(() => this.#options.settings.update({ folder: resolved }));
    return resolved;
  }

  /** Forgets the active profile's default folder, so new agents ask for one. */
  async clearDefaultFolder(): Promise<void> {
    await this.#edits.run(() => this.#options.settings.update({ folder: null }));
  }

  #remember(resolved: string): string {
    const index = this.#picked.indexOf(resolved);
    if (index !== -1) this.#picked.splice(index, 1);
    this.#picked.push(resolved);
    if (this.#picked.length > MAX_PICKED_FOLDERS) this.#picked.shift();
    return resolved;
  }

  /**
   * Starts an agent as `request` says. Rejects with what to fix when it can't, and starts nothing then. Once Claude
   * runs, nothing rejects: a first message Herdr didn't take is reported as `unsent`, so the person isn't led to start
   * a second agent.
   */
  async start(request: AgentStartRequest): Promise<AgentStartResult> {
    const { folder, configDir, message } = await this.#validate(request);
    const label = agentWorkspaceLabel(request.taskTitle ?? request.project ?? path.basename(folder));
    return this.#launch(folder, configDir, message, label);
  }

  /**
   * Starts Open agent's agent (ADR 0058) in `folder`, the board's, which main names, with `message`, the saved prompt
   * and its tasks, under the profile's default workspace's config folder, or the last one used, or the first mboard
   * reads. It runs on no project. A message too long for the chat is handed over in a file the agent is given access
   * to and asked to read.
   *
   * @throws Error with a user-presentable message when the message is too long, or there is no config to run under.
   */
  async startInFolder(folder: string, message: string, label: string): Promise<AgentStartResult> {
    const trimmed = withoutControlCharacters(message).trim();
    if (trimmed === '') throw new Error(AgentStartMessage.empty);
    if (Buffer.byteLength(trimmed, 'utf8') > MAX_HANDED_OVER_BYTES) throw new Error(AgentStartMessage.openAgentTooLong);
    if (!(await this.#options.isDirectory(folder))) throw new Error(AgentStartMessage.notFolder);
    const dirs = await this.#options.configDirs();
    const saved = await this.#options.settings.read();
    const workspace = (saved.workspaces ?? []).find((each) => each.id === saved.defaultWorkspaceId);
    if (workspace !== undefined && !dirs.includes(workspace.configDir)) {
      throw new Error(AgentStartMessage.workspaceConfigUnknown(workspace.name));
    }
    const lastUsed = saved.configDir !== null && dirs.includes(saved.configDir) ? saved.configDir : undefined;
    const configDir = workspace?.configDir ?? lastUsed ?? dirs[0];
    if (configDir === undefined) throw new Error(AgentStartMessage.noConfig);
    if (trimmed.length <= MAX_CHAT_MESSAGE_LENGTH) {
      return this.#launch(folder, configDir, trimmed, agentWorkspaceLabel(label));
    }
    const file = await this.#options.handOver(trimmed);
    return this.#launch(folder, configDir, handOverMessage(file), agentWorkspaceLabel(label), [
      '--add-dir',
      path.dirname(file),
    ]);
  }

  /**
   * Opens a Herdr workspace for the agent, starts Claude in it with the system prompt kept, if any, and sends it
   * `message`. Rejects only before Claude runs.
   */
  async #launch(
    folder: string,
    configDir: string,
    message: string,
    label: string,
    claudeArguments: readonly string[] = [],
  ): Promise<AgentStartResult> {
    const systemPromptFile = await this.#options.systemPromptFile();
    const agentArguments = [
      ...(systemPromptFile === null ? [] : [SYSTEM_PROMPT_FILE_FLAG, systemPromptFile]),
      ...claudeArguments,
    ];
    const workspace = await this.#openWorkspace(folder, configDir, label);
    await this.#edits
      .run(() => this.#options.settings.update({ configDir }))
      .catch((error: unknown) => {
        console.error('mboard could not remember the Claude config folder:', error);
      });
    const name = herdrAgentName(path.basename(folder), this.#options.randomSuffix());
    try {
      await this.#options.runHerdr(
        [
          'agent',
          'start',
          name,
          '--kind',
          'claude',
          '--pane',
          workspace.paneId,
          '--timeout',
          String(this.#options.startTimeoutMs),
          ...(agentArguments.length === 0 ? [] : ['--', ...agentArguments]),
        ],
        { timeoutMs: this.#options.startTimeoutMs + HERDR_SLACK_MS },
      );
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code === 'agent_not_ready') {
        await this.#show(workspace);
        void this.#sendWhenReady(workspace, message, label);
        return { kind: 'waiting' };
      }
      await this.#options.runHerdr(['workspace', 'close', workspace.workspaceId]).catch(() => null);
      throw new Error(AgentStartMessage.notStarted);
    }
    try {
      await this.#options.runHerdr(['agent', 'prompt', workspace.paneId, message]);
    } catch (error) {
      if (isTimeout(error)) return { kind: 'sent' };
      await this.#show(workspace);
      return { kind: 'unsent' };
    }
    return this.#resultFor(workspace.paneId, configDir);
  }

  /** Opens the chat on the new session once mboard knows it, saying so if it runs under another config folder. */
  async #resultFor(paneId: string, chosenConfig: string): Promise<AgentStartResult> {
    const sessionId = await this.#sessionOf(paneId);
    const key = sessionId === null ? null : await this.#options.findSession(sessionId);
    if (key === null) return { kind: 'sent' };
    const runsUnder = key.slice(0, key.lastIndexOf(':'));
    if (runsUnder !== chosenConfig) {
      this.#options.onNotice(AgentStartMessage.otherConfig(configDirLabel(runsUnder, this.#options.home)));
    }
    return { kind: 'started', key };
  }

  /**
   * The folder and Claude config folder the agent starts in, and its first message trimmed: for an agent on a
   * project, the project's kept folder under its workspace's config (ADR 0052); else a folder picked or the default
   * one, under the config chosen. The folder must still be there, and the config one mboard reads.
   */
  async #validate(request: AgentStartRequest): Promise<{ folder: string; configDir: string; message: string }> {
    const message = request.message.trim();
    if (message === '') throw new Error(AgentStartMessage.empty);
    if (message.length > MAX_CHAT_MESSAGE_LENGTH) throw new Error(AgentStartMessage.tooLong);
    if (hasControlCharacters(message)) throw new Error(AgentStartMessage.controlCharacters);
    const dirs = await this.#options.configDirs();
    const saved = await this.#options.settings.read();
    const { folder, configDir } =
      request.project === null
        ? this.#pickedPlace(request, saved)
        : this.#projectPlace(request.project, request, saved, dirs);
    if (!(await this.#options.isDirectory(folder))) throw new Error(AgentStartMessage.notFolder);
    if (!dirs.includes(configDir)) throw new Error(AgentStartMessage.unknownConfig);
    return { folder, configDir, message };
  }

  /** The folder of an agent on no project: one the person picked or the default folder, under the config chosen. */
  #pickedPlace(request: AgentStartRequest, saved: AgentStartSettings): { folder: string; configDir: string } {
    const folder = [...this.#picked, saved.folder].find((known) => known === request.folder);
    if (folder === undefined || folder === null) throw new Error(AgentStartMessage.notPicked);
    return { folder, configDir: request.configDir };
  }

  /**
   * The folder of an agent on a project: the project's kept folder, which the request must name, under its
   * workspace's config folder, else the profile's default workspace's (ADR 0057), or the config chosen when it has
   * neither (ADR 0052).
   */
  #projectPlace(
    project: string,
    request: AgentStartRequest,
    saved: AgentStartSettings,
    dirs: readonly string[],
  ): { folder: string; configDir: string } {
    const home = projectHomeOf(saved.projects, project);
    if (home?.folder == null) throw new Error(AgentStartMessage.projectWithoutFolder);
    if (home.folder !== request.folder) throw new Error(AgentStartMessage.projectFolderChanged);
    const workspaces = saved.workspaces ?? suggestedWorkspaces(dirs);
    const workspaceId = home.workspaceId ?? saved.defaultWorkspaceId;
    const workspace = workspaces.find((each) => each.id === workspaceId);
    if (workspace !== undefined && !dirs.includes(workspace.configDir)) {
      throw new Error(AgentStartMessage.workspaceConfigUnknown(workspace.name));
    }
    return { folder: home.folder, configDir: workspace?.configDir ?? request.configDir };
  }

  /**
   * Opens a Herdr workspace for the agent in the folder, without taking focus. It runs under the chosen config folder,
   * named through `CLAUDE_CONFIG_DIR` unless it is `~/.claude` (by its real path), which Claude Code uses when none is
   * named.
   */
  async #openWorkspace(folder: string, configDir: string, label: string): Promise<OpenedWorkspace> {
    const defaultConfig = await realpath(path.join(this.#options.home, '.claude')).catch(() =>
      path.join(this.#options.home, '.claude'),
    );
    const env = configDir === defaultConfig ? [] : ['--env', `CLAUDE_CONFIG_DIR=${configDir}`];
    let reply: unknown;
    try {
      reply = await this.#options.runHerdr([
        'workspace',
        'create',
        '--cwd',
        folder,
        '--label',
        label,
        '--no-focus',
        ...env,
      ]);
    } catch (error) {
      if (error instanceof HerdrNotFoundError) throw error;
      throw new Error(AgentStartMessage.noWorkspace);
    }
    const workspaceId = stringAt(reply, 'result', 'workspace', 'workspace_id');
    const tabId = stringAt(reply, 'result', 'tab', 'tab_id');
    const paneId = stringAt(reply, 'result', 'root_pane', 'pane_id');
    if (workspaceId === null || tabId === null || paneId === null) throw new Error(AgentStartMessage.noWorkspace);
    return { workspaceId, tabId, paneId };
  }

  /** Brings the agent's workspace to the front in Herdr, so the person can answer what Claude asks there. */
  async #show(workspace: OpenedWorkspace): Promise<void> {
    const { runHerdr } = this.#options;
    await runHerdr(['workspace', 'focus', workspace.workspaceId]).catch(() => null);
    await runHerdr(['tab', 'focus', workspace.tabId]).catch(() => null);
  }

  /**
   * Waits for Claude to be ready after the person answered it, then sends the first message, and says how it went:
   * sent, not ready in time, or lost track of. A wait mboard quits during ends unsaid.
   */
  async #sendWhenReady(workspace: OpenedWorkspace, message: string, label: string): Promise<void> {
    const { runHerdr, readyTimeoutMs, onNotice } = this.#options;
    try {
      await runHerdr(
        ['agent', 'wait', workspace.paneId, '--until', 'idle', '--until', 'done', '--timeout', String(readyTimeoutMs)],
        { timeoutMs: readyTimeoutMs + HERDR_SLACK_MS },
      );
    } catch (error) {
      onNotice(isTimeout(error) ? AgentStartMessage.notReady(label) : AgentStartMessage.lostTrack(label));
      return;
    }
    try {
      await runHerdr(['agent', 'prompt', workspace.paneId, message]);
      onNotice(AgentStartMessage.sentAfterWait(label));
    } catch (error) {
      onNotice(isTimeout(error) ? AgentStartMessage.sentAfterWait(label) : AgentStartMessage.lostTrack(label));
    }
  }

  /** The Claude Code session the agent in `paneId` runs, once Herdr knows it, or `null` if it doesn't by the deadline. */
  async #sessionOf(paneId: string): Promise<string | null> {
    const { runHerdr, sleep, sessionTimeoutMs, elapsed } = this.#options;
    const deadline = elapsed() + sessionTimeoutMs;
    while (elapsed() <= deadline) {
      const reply = await runHerdr(['agent', 'get', paneId]).catch(() => null);
      const sessionId = stringAt(reply, 'result', 'agent', 'agent_session', 'value');
      if (sessionId !== null && /^[0-9a-f-]{36}$/i.test(sessionId)) return sessionId;
      await sleep(SESSION_POLL_MS);
    }
    return null;
  }
}
