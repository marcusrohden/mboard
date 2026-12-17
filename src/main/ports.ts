import type {
  AgeThresholds,
  AgentPromptDraft,
  AgentPromptId,
  AgentPromptLibrary,
  AgentSettings,
  AppState,
  AppUpdateStatus,
  BoardSnapshot,
  FolderChoice,
  NewTaskInput,
  Preferences,
  ProjectColour,
  ProjectRename,
  ReminderBannerItem,
  RevertExpectation,
  Status,
  Task,
  TaskComment,
  TaskEdit,
  TaskId,
} from '../shared/contract';
import type {
  AgentChatSnapshot,
  AgentStartChoices,
  AgentStartChange,
  ProfileProjects,
  ViewPreferenceKey,
  ViewPreferences,
  AgentStartRequest,
  AgentStartResult,
  AgentSessionsSnapshot,
  ChatCommand,
  ChatKey,
  TerminalKey,
  QuestionAnswerRequest,
  QuestionHookSetup,
  SlashCommand,
  BoardSettings,
  ProfileId,
  ProfileLibrary,
  ProfileList,
} from '../domain';
import type { LaunchConfig } from './launch-config';

/** The single source of "now" in the main process. Tests replace it through `MBOARD_FAKE_NOW`. */
export interface Clock {
  now(): Date;
}

/** Saved position and size of the board window. */
export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The settings every profile shares, kept in `settings.json` in the user-data folder. Never board data. */
export interface AppSettings {
  openAtLogin: boolean;
  windowBounds?: WindowBounds;
  /** The system prompt every agent mboard starts is given, shared by every profile (ADR 0057); none when missing. */
  agentSystemPrompt?: string | null;
}

/** Reads and atomically updates `settings.json`. Missing or invalid settings read as the defaults. */
export interface AppSettingsStore {
  read(): Promise<AppSettings>;
  update(patch: Partial<AppSettings>): Promise<AppSettings>;
}

/**
 * The app's own settings as the rest of main sees them: the active profile's board folder, age colours and agent
 * settings, with the settings every profile shares. Never board data.
 */
export type Settings = AppSettings & BoardSettings;

/**
 * Reads and updates the settings, each in the file it belongs to: the active profile's in `profiles.json`, the
 * shared ones in `settings.json`. Missing or invalid settings read as the defaults.
 */
export interface SettingsStore {
  read(): Promise<Settings>;
  update(patch: Partial<Settings>): Promise<Settings>;
}

/**
 * The profiles, each with its own board folder and board settings, kept in `profiles.json` in the user-data folder
 * (ADR 0019). Each change resolves with every profile as saved.
 */
export interface ProfileStore {
  /**
   * Reads the profiles. The first read ever makes one profile from the board an earlier mboard kept in
   * `settings.json`, and saves it.
   *
   * @throws Error with a user-presentable message when the profiles can't be read or saved.
   */
  load(): Promise<ProfileLibrary>;
  /**
   * Adds a profile with no board folder yet and default settings, and makes it the active one.
   *
   * @throws Error with a user-presentable message when the name can't be used or the profiles can't be saved.
   */
  create(name: string): Promise<ProfileLibrary>;
  /**
   * Renames a profile.
   *
   * @throws Error with a user-presentable message when the profile is gone, the name can't be used or the
   * profiles can't be saved.
   */
  rename(id: ProfileId, name: string): Promise<ProfileLibrary>;
  /**
   * Deletes a profile, making another active when it was the active one. Never touches its board folder.
   *
   * @throws Error with a user-presentable message when the profile is gone or is the last one.
   */
  remove(id: ProfileId): Promise<ProfileLibrary>;
  /**
   * Makes a profile the active one.
   *
   * @throws Error with a user-presentable message when the profile is gone.
   */
  activate(id: ProfileId): Promise<ProfileLibrary>;
  /** Changes some of the active profile's board settings. */
  updateActive(patch: Partial<BoardSettings>): Promise<ProfileLibrary>;
  /**
   * Applies `change` to the agent start settings of the profile `id`, or of the active one for `null` (ADR 0062), in
   * one read and write, and writes nothing when it changes nothing.
   *
   * @throws Error with a user-presentable message when the profile is gone or the profiles can't be saved.
   */
  updateAgentStart(id: ProfileId | null, change: AgentStartChange): Promise<ProfileLibrary>;
}

/**
 * Lists, switches, creates, renames and deletes profiles (ADR 0019). Switching opens the new active profile's
 * board and brings its age colours, agent settings and saved prompts with it. Listeners hear about every change.
 */
export interface Profiles {
  list(): Promise<ProfileList>;
  /**
   * Makes a profile the active one and opens its board.
   *
   * @throws Error with a user-presentable message when the profile is gone.
   */
  switchTo(id: ProfileId): Promise<ProfileList>;
  /**
   * Adds a profile called `name` and switches to it, so its board folder can be chosen.
   *
   * @throws Error with a user-presentable message when the name can't be used.
   */
  create(name: string): Promise<ProfileList>;
  /**
   * Renames a profile.
   *
   * @throws Error with a user-presentable message when the profile is gone or the name can't be used.
   */
  rename(id: ProfileId, name: string): Promise<ProfileList>;
  /**
   * Deletes a profile and moves its saved prompts to the Trash. Deleting the active profile switches to another
   * first. Its board folder is never touched.
   *
   * @throws Error with a user-presentable message when the profile is gone or is the last one.
   */
  remove(id: ProfileId): Promise<ProfileList>;
  onChange(listener: (profiles: ProfileList) => void): () => void;
}

/** The age-colour thresholds, kept with the active profile and announced to listeners when they change. */
export interface AgeThresholdsSetting {
  /** Reads the active profile's thresholds, telling listeners when they differ from the ones in force. */
  load(): Promise<void>;
  get(): AgeThresholds;
  set(next: AgeThresholds): Promise<AgeThresholds>;
  onChange(listener: (thresholds: AgeThresholds) => void): () => void;
}

/** Chooses, checks and reopens the board folder (spec section 4). */
export interface BoardSetupService {
  getAppState(): Promise<AppState>;
  choose(path: string): Promise<FolderChoice>;
  confirm(path: string): Promise<FolderChoice>;
  retry(): Promise<AppState>;
  /**
   * Runs `prepare`, which changes the active profile, then opens the board folder settings now hold, one at a
   * time with every other setup operation. Nothing changes when `prepare` throws.
   */
  reload(prepare: () => Promise<void>): Promise<AppState>;
}

/**
 * Owns the open board: loads every task file, watches the folder and applies every in-app change as a
 * read-modify-write of the file on disk (spec sections 2 and 3). With no board open, `snapshot()`
 * returns an empty task list and commands reject.
 */
export interface BoardService {
  open(boardPath: string): Promise<void>;
  close(): Promise<void>;
  /** The folder of the open board, or `null` with none open. It always matches `snapshot()`. */
  openBoardPath(): string | null;
  snapshot(): BoardSnapshot;
  onChange(listener: (snapshot: BoardSnapshot) => void): () => void;
  rescan(): Promise<void>;
  createTask(input: NewTaskInput): Promise<Task>;
  editTask(id: TaskId, edit: TaskEdit): Promise<Task>;
  addComment(id: TaskId, text: string): Promise<Task>;
  /** Gives a live task's comment another date; date updated follows only the latest comment (ADR 0015). */
  changeCommentDate(id: TaskId, comment: TaskComment, at: string): Promise<Task>;
  /** Changes the text of a live task's comment and marks it edited; date updated stays (ADR 0018). */
  editComment(id: TaskId, comment: TaskComment, text: string): Promise<Task>;
  moveTask(id: TaskId, status: Status, beforeId: TaskId | null, comment?: string | null): Promise<Task>;
  archiveTask(id: TaskId): Promise<Task>;
  archiveAllDone(): Promise<number>;
  restoreTask(id: TaskId): Promise<Task>;
  revertTask(id: TaskId, toEntryIndex: number, expected: RevertExpectation): Promise<Task>;
  deleteTask(id: TaskId): Promise<void>;
  setProjectColour(project: string, colour: ProjectColour | null): Promise<void>;
  renameProject(from: string, to: string): Promise<ProjectRename>;
  /** The absolute path of a project's note, created first when the project has none. */
  projectNotePath(project: string): Promise<string>;
  absolutePath(id: TaskId): string;
}

/**
 * The active profile's saved agent prompts and every version of each, kept in its `agent-prompts.json` (ADR 0014,
 * ADR 0019). Each change resolves with the whole library as saved.
 */
export interface AgentPromptStore {
  /** Reads the library. The first read ever starts it with the prompt `settings.json` used to keep. */
  load(): Promise<AgentPromptLibrary>;
  /**
   * Saves a new prompt as its version 1 and selects it.
   *
   * @throws Error with a user-presentable message when the draft can't be saved.
   */
  create(draft: AgentPromptDraft): Promise<AgentPromptLibrary>;
  /**
   * Saves a draft as the prompt's next version and selects the prompt. A draft that matches the latest version
   * adds nothing.
   *
   * @throws Error with a user-presentable message when the prompt is gone or the draft can't be saved.
   */
  save(id: AgentPromptId, draft: AgentPromptDraft): Promise<AgentPromptLibrary>;
  /**
   * Deletes a prompt with all its versions.
   *
   * @throws Error with a user-presentable message when the prompt is gone or is the last one.
   */
  remove(id: AgentPromptId): Promise<AgentPromptLibrary>;
  /**
   * Makes a prompt the one the Open agent dialog starts on.
   *
   * @throws Error with a user-presentable message when the prompt is gone.
   */
  select(id: AgentPromptId): Promise<AgentPromptLibrary>;
  /**
   * The text of the prompt's latest version.
   *
   * @throws Error with a user-presentable message when the prompt is gone.
   */
  promptText(id: AgentPromptId): Promise<string>;
}

/**
 * Opens the person's AI agent in their terminal, in the board folder, with a saved prompt and the tasks in the
 * agent's columns, and keeps the settings for it in `settings.json` (ADR 0011).
 */
export interface AgentLauncher {
  settings(): Promise<AgentSettings>;
  /**
   * Saves new agent settings and resolves with them as saved.
   *
   * @throws Error with a user-presentable message when `agentSettingsProblem` finds a problem with them.
   */
  saveSettings(next: AgentSettings): Promise<AgentSettings>;
  /** Tells `listener` the settings each time they are saved or reloaded. Returns a function that stops listening. */
  onSettingsChange(listener: (settings: AgentSettings) => void): () => void;
  /** Reads the active profile's agent settings and tells listeners, after a switch of profile. */
  reloadSettings(): Promise<AgentSettings>;
  /**
   * Starts the agent through Herdr in the board folder with the latest version of the saved prompt `promptId` and its
   * tasks as its first message (ADR 0058), and resolves with how the start went.
   *
   * @throws Error with a user-presentable message when no board is open, the prompt is gone, the agent's columns
   * are empty, the message is too long, or the agent can't start.
   */
  open(promptId: AgentPromptId): Promise<AgentStartResult>;
  /** The system prompt every agent mboard starts is given (ADR 0057), or `null` for none. */
  systemPrompt(): Promise<string | null>;
  /** Keeps `prompt` as the agents' system prompt, or none for `null` or a blank one, and resolves with it as kept. */
  saveSystemPrompt(prompt: string | null): Promise<string | null>;
}

/** Moves a deleted task's file somewhere recoverable: the macOS Trash, or a test folder. */
export interface Trash {
  trash(absolutePath: string): Promise<void>;
}

/** A notification to post. A `null` task id opens the board rather than one task. */
export interface NotificationRequest {
  title: string;
  body: string;
  taskId: TaskId | null;
}

/** Posts one notification and reports whether macOS showed it. */
export interface Notifier {
  notify(request: NotificationRequest): Promise<'shown' | 'failed'>;
}

/** What the platform layer needs from the rest of main. */
export interface PlatformDependencies {
  board: BoardService;
  settings: SettingsStore;
  clock: Clock;
  showWindow(taskId?: TaskId): void;
  chooseFolder(): void;
  openSettings(): void;
  quit(): void;
}

/**
 * The menu-bar side of mboard: tray, reminders, notifications and the login item (spec section 6).
 * It reads tasks only through `BoardService.snapshot()` and `onChange`, and never writes task files.
 */
export interface Platform {
  start(dependencies: PlatformDependencies): void;
  stop(): void;
  preferences(): Preferences;
  setOpenAtLogin(enabled: boolean): Promise<Preferences>;
  reminderBanner(): ReminderBannerItem[];
  dismissReminderBanner(): void;
  onBannerChange(listener: (items: ReminderBannerItem[]) => void): () => void;
  onPreferencesChange(listener: (preferences: Preferences) => void): () => void;
}

/** Everything a platform needs to construct itself before `start`. */
export interface PlatformOptions {
  userDataPath: string;
  launchConfig: LaunchConfig;
  /** The board folder an earlier mboard kept, whose fired reminders `reminders.json` may still hold aside. */
  legacyRemindersBoard(): Promise<string | null>;
}

/** Builds the platform layer. Implemented by `src/main/platform`. */
export type PlatformFactory = (options: PlatformOptions) => Platform;

/**
 * Checks GitHub for a new version of mboard and installs it in place (ADR 0004). Failures while checking
 * or installing show in the status rather than rejecting.
 */
export interface AppUpdates {
  status(): AppUpdateStatus;
  onChange(listener: (status: AppUpdateStatus) => void): () => void;
  /** Checks now, showing progress and any failure in the status. */
  check(): Promise<AppUpdateStatus>;
  /**
   * Downloads, checks and installs the available version, then quits so the new one can take over.
   *
   * @throws Error when there is no version this copy can install.
   */
  install(): Promise<void>;
  /** Opens the known release's page in the browser, or the latest release when none is known. */
  openReleasePage(): Promise<void>;
}

/**
 * The Claude Code sessions running on this Mac and their subagents, for the Agents view (ADR 0022). Read from the
 * files Claude Code writes, only while the view watches. Shared by every profile.
 */
export interface AgentSessions {
  /** The latest snapshot, which is empty until the first watch. */
  snapshot(): AgentSessionsSnapshot;
  /** Tells `listener` each new snapshot while watched. Returns a function that stops listening. */
  onChange(listener: (snapshot: AgentSessionsSnapshot) => void): () => void;
  /** Starts reading, or keeps reading for another watch period, and resolves with a fresh snapshot. */
  watch(): Promise<AgentSessionsSnapshot>;
  /** Stops reading until the next watch. */
  unwatch(): void;
  /**
   * Stops the session with this key, still running as `pid`: SIGTERM, or SIGKILL when `force` is set.
   *
   * @throws Error with a user-presentable message when the session is gone, ended, now another process, or its
   * process can't be confirmed or signalled.
   */
  stop(key: string, pid: number, force: boolean): Promise<void>;
  /** Stops reading for good, when mboard quits. */
  close(): void;
}

/** Starts new agents in Herdr from the Agents view and from tasks (ADR 0029, ADR 0030). */
/** How the person last left mboard's views, kept in the app folder and shared by every profile (ADR 0050). */
export interface ViewPreferencesStore {
  read(): Promise<ViewPreferences>;
  /** @throws Error with a user-presentable message when the kept preferences can't be read, rather than write over them. */
  set(key: ViewPreferenceKey, value: string): Promise<ViewPreferences>;
}

export interface AgentStarting {
  choices(): Promise<AgentStartChoices>;
  pickFolder(): Promise<string | null>;
  /** Asks for the active profile's default folder for new agents, and resolves with the default folder after. */
  chooseDefaultFolder(): Promise<string | null>;
  clearDefaultFolder(): Promise<void>;
  /** @throws Error with a user-presentable message when mboard doesn't read `configDir`. */
  setClaudeConfigDir(configDir: string): Promise<AgentStartChoices>;
  /**
   * Asks for `project`'s folder with the system's folder picker, and keeps it in the profile `profileId`, or the active
   * one for `null` (ADR 0062).
   *
   * @throws Error with a user-presentable message when that profile is gone.
   */
  chooseProjectFolder(project: string, profileId: ProfileId | null): Promise<AgentStartChoices>;
  /** Forgets where `project`'s agents start, so the next one asks again. */
  forgetProject(project: string): Promise<AgentStartChoices>;
  /** Moves where `from`'s agents start to `to`, after the board renamed the project. */
  renameProject(from: string, to: string): Promise<AgentStartChoices>;
  /** @throws Error with a user-presentable message when the agent can't be started. */
  start(request: AgentStartRequest): Promise<AgentStartResult>;
  /**
   * Starts Open agent's agent in `folder`, which main names, on no project, under the profile's Claude config.
   *
   * @throws Error with a user-presentable message when the agent can't be started.
   */
  startInFolder(folder: string, message: string, label: string): Promise<AgentStartResult>;
  /** Tells `listener` each time the active profile's agent start choices change. Returns a function that stops. */
  onChoicesChange(listener: () => void): () => void;
}

/** The projects on each profile's board but the active one's, for New agent (ADR 0062). */
export interface ProfileProjectsReader {
  /** Every other profile's projects, with those it keeps a home for; only those for a board that can't be read. */
  list(): Promise<ProfileProjects[]>;
}

/**
 * The conversation of one agent session at a time, for the chat drawer (ADR 0027): read from its transcript while
 * watched, and replied to through Herdr.
 */
export interface AgentChat {
  /** Tells `listener` each change to the conversation followed. Returns a function that stops listening. */
  onChange(listener: (snapshot: AgentChatSnapshot) => void): () => void;
  /** Tells `listener` what the person should hear, such as a handoff that failed, watched or not. */
  onNotice(listener: (notice: string) => void): () => void;
  /** Starts following `key`, or keeps following it for another watch period. */
  watch(key: string): Promise<AgentChatSnapshot>;
  unwatch(): void;
  /** @throws Error with a user-presentable message when the message can't be sent. */
  send(key: string, text: string): Promise<void>;
  interrupt(key: string): Promise<void>;
  answer(key: string, keys: readonly ChatKey[], shown: string): Promise<void>;
  /** @throws Error with a user-presentable message when the menu doesn't show or doesn't offer the key (ADR 0068). */
  pressTerminalKey(key: string, terminalKey: TerminalKey, shown: string): Promise<void>;
  /** @throws Error with a user-presentable message when the text can't be typed into the menu (ADR 0068). */
  typeIntoTerminal(key: string, text: string, shown: string): Promise<void>;
  /** @throws Error with a user-presentable message when the question can't be answered from the chat now. */
  answerQuestion(key: string, request: QuestionAnswerRequest): Promise<void>;
  command(key: string, command: ChatCommand): Promise<void>;
  /** The skills and commands the session can run with `/name` (ADR 0038). @throws Error when the session is gone. */
  slashCommands(key: string): Promise<SlashCommand[]>;
  /** Adds the question hook to every Claude profile's settings (ADR 0040), and says how it went. */
  setUpQuestionHook(): Promise<QuestionHookSetup>;
  close(): void;
}
