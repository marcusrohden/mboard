import type {
  AgeThresholds,
  AgentChatSnapshot,
  AgentStartChoices,
  AgentStartRequest,
  AgentStartResult,
  AgentPromptDraft,
  AgentPromptId,
  AgentPromptLibrary,
  AgentSessionsSnapshot,
  AgentSettings,
  ChatCommand,
  ChatKey,
  TerminalKey,
  LocalDate,
  LocalDateTime,
  QuestionAnswerRequest,
  QuestionHookSetup,
  SlashCommand,
  NewTaskInput,
  ProfileId,
  ProfileList,
  ProfileProjects,
  ProjectColour,
  ProjectColours,
  ReminderBannerItem,
  RevertExpectation,
  Status,
  Task,
  TaskComment,
  TaskEdit,
  TaskId,
  ViewPreferenceKey,
  ViewPreferences,
} from '../domain';

export type {
  AgeThresholds,
  ViewPreferenceKey,
  ViewPreferences,
  AgentPrompt,
  AgentPromptDraft,
  AgentPromptId,
  AgentPromptLibrary,
  AgentPromptVersion,
  AgentChatSnapshot,
  AgentConfigChoice,
  AgentStartChoices,
  AgentStartRequest,
  AgentStartResult,
  ProfileProjects,
  ChatCommand,
  ChatEntry,
  ChatKey,
  TerminalKey,
  TerminalKeyHint,
  TerminalOverlay,
  ChatQuestion,
  ChatQuestionAnswer,
  ChatQuestionEntry,
  ChatQuestionOption,
  QuestionAnswerRequest,
  QuestionHookSetup,
  QuestionHookStatus,
  SlashCommand,
  QuestionChoice,
  HandoffStage,
  HerdrAgentStatus,
  AgentSession,
  AgentSessionActivity,
  AgentSessionRecord,
  AgentSessionState,
  AgentSessionsSnapshot,
  AgentSettings,
  Subagent,
  SubagentState,
  HistoryEntry,
  HistoryLedger,
  LedgerChange,
  LedgerCommentsChange,
  LedgerValueChange,
  LocalDate,
  LocalDateTime,
  NewTaskInput,
  ProfileId,
  ProfileList,
  ProfileSummary,
  ProjectColour,
  ProjectColours,
  ReminderBannerItem,
  RevertExpectation,
  Status,
  Task,
  TaskComment,
  TaskEdit,
  TaskId,
} from '../domain';

/**
 * A file that couldn't be read, with a plain-words reason. It is never written. Usually a task file, a
 * project note in `projects/`, or the board's `projects.md`.
 */
export interface UnreadableFile {
  id: TaskId;
  reason: string;
}

/** A task whose file moved, so its id changed: the id before and the id after. */
export interface TaskIdMove {
  from: TaskId;
  to: TaskId;
}

/**
 * What renaming a project did: the project's name now, which is an existing project's spelling after a
 * merge, how many tasks changed, and the tasks whose id changed because their file moved.
 */
export interface ProjectRename {
  project: string;
  renamed: number;
  moves: TaskIdMove[];
}

/**
 * Everything the renderer needs to draw the board, including each coloured project's colour from its
 * project note, or from `projects.md`. It carries the main process's clock: the renderer never computes "now"
 * or "today" itself.
 */
export interface BoardSnapshot {
  tasks: Task[];
  unreadable: UnreadableFile[];
  projectColours: ProjectColours;
  now: LocalDateTime;
  today: LocalDate;
}

export type UnavailableReason = 'notFound' | 'permissionDenied' | 'notADirectory';

export type AppState =
  | { kind: 'needsSetup' }
  | { kind: 'unavailable'; path: string; reason: UnavailableReason }
  | { kind: 'ready'; boardPath: string; boardName: string };

export type FolderChoice =
  | { kind: 'cancelled' }
  | { kind: 'rejected'; path: string; message: string }
  | { kind: 'needsConfirmation'; path: string; message: string }
  | { kind: 'accepted'; state: AppState };

export interface Preferences {
  openAtLogin: boolean;
  notificationsAvailable: boolean | null;
}

/**
 * How far checking for and installing a new version of mboard has got. `installBlocker` says why this copy
 * can't install the new version itself (it can still be downloaded from GitHub), or is `null` when it can.
 * A failure carries the version it was installing, or `null` when the check itself failed.
 */
export type AppUpdateStage =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'upToDate'; checkedAt: LocalDateTime }
  | { kind: 'available'; version: string; installBlocker: string | null }
  | { kind: 'downloading'; version: string; percent: number }
  | { kind: 'installing'; version: string }
  | { kind: 'failed'; message: string; version: string | null };

/** The running version of mboard, and where an app update has got to. */
export interface AppUpdateStatus {
  currentVersion: string;
  stage: AppUpdateStage;
}

/**
 * The commands the renderer can invoke. A rejected command (an unknown id, a missing file, an edit to an
 * archived task, invalid input) throws an `Error` whose message is user-presentable.
 */
export interface MboardInvokeApi {
  getAppState(): Promise<AppState>;
  chooseBoardFolder(): Promise<FolderChoice>;
  confirmBoardFolder(path: string): Promise<FolderChoice>;
  retryOpenBoard(): Promise<AppState>;

  /** Every profile, in the order they were created, and the active one, whose board is open (ADR 0019). */
  getProfiles(): Promise<ProfileList>;
  /** Makes a profile the active one and opens its board. The new app state arrives as a push. */
  switchProfile(id: ProfileId): Promise<ProfileList>;
  /**
   * Adds a profile called `name`, with no board folder yet and default settings, and switches to it, so its board
   * folder can be chosen. Rejects a name that `profileNameProblem` finds a problem with.
   */
  createProfile(name: string): Promise<ProfileList>;
  /** Renames a profile. Rejects a name that `profileNameProblem` finds a problem with. */
  renameProfile(id: ProfileId, name: string): Promise<ProfileList>;
  /**
   * Deletes a profile and moves its saved prompts to the Trash, switching to another first when it is the active
   * one. Its board folder is never touched. Rejects deleting the last profile.
   */
  deleteProfile(id: ProfileId): Promise<ProfileList>;

  getSnapshot(): Promise<BoardSnapshot>;
  createTask(input: NewTaskInput): Promise<Task>;
  editTask(id: TaskId, edit: TaskEdit): Promise<Task>;
  addComment(id: TaskId, text: string): Promise<Task>;
  /**
   * Gives `comment`, as the person saw it, the date and time `at` (`YYYY-MM-DDTHH:mm` or `YYYY-MM-DD HH:mm`),
   * no later than now and no earlier than the task's creation. When it is the task's latest comment, date
   * updated becomes that date and time; otherwise date updated stays as it was (ADR 0015).
   */
  changeCommentDate(id: TaskId, comment: TaskComment, at: string): Promise<Task>;
  /**
   * Gives `comment`, as the person saw it, the text `text`, trimmed and not empty, and marks it edited unless it
   * is undated. It keeps its date, and date updated stays as it was (ADR 0018).
   */
  editComment(id: TaskId, comment: TaskComment, text: string): Promise<Task>;
  /**
   * Puts a task in `status` above `beforeId`, or at the end with `null`. A `comment` that isn't empty is
   * added by the same update as the move.
   */
  moveTask(id: TaskId, status: Status, beforeId: TaskId | null, comment: string | null): Promise<Task>;
  archiveTask(id: TaskId): Promise<Task>;
  archiveAllDone(): Promise<number>;
  restoreTask(id: TaskId): Promise<Task>;
  revertTask(id: TaskId, toEntryIndex: number, expected: RevertExpectation): Promise<Task>;
  deleteTask(id: TaskId): Promise<void>;
  openInObsidian(id: TaskId): Promise<void>;
  /** Gives a project a colour in its project note, or removes it with `null`. */
  setProjectColour(project: string, colour: ProjectColour | null): Promise<void>;
  /**
   * Renames a project on every task that has it, live and archived, and renames its note. A new name that
   * matches another project ignoring case merges the two. Not an update: each task gains a history entry,
   * but its date updated stays as it was.
   */
  renameProject(from: string, to: string): Promise<ProjectRename>;
  /** Opens a project's note in Obsidian, creating the note first when the project has none. */
  openProjectNote(project: string): Promise<void>;

  getPreferences(): Promise<Preferences>;
  setOpenAtLogin(enabled: boolean): Promise<Preferences>;
  getReminderBanner(): Promise<ReminderBannerItem[]>;
  dismissReminderBanner(): Promise<void>;

  /** How the person last left mboard's views, kept in its app folder and shared by every profile (ADR 0050). */
  getViewPreferences(): Promise<ViewPreferences>;
  /** Keeps how the person left one of mboard's views. Rejects a key mboard doesn't keep or a value it can't. */
  setViewPreference(key: ViewPreferenceKey, value: string): Promise<void>;

  getAgeThresholds(): Promise<AgeThresholds>;
  /** Saves new age-colour thresholds. Rejects thresholds that `ageThresholdsProblem` finds a problem with. */
  setAgeThresholds(thresholds: AgeThresholds): Promise<AgeThresholds>;

  getAgentSettings(): Promise<AgentSettings>;
  /** Saves the columns **Open agent** hands over. Rejects settings that `agentSettingsProblem` finds a problem with. */
  setAgentSettings(settings: AgentSettings): Promise<AgentSettings>;
  /** The system prompt every agent mboard starts is given, shared by every profile (ADR 0057), or `null` for none. */
  getAgentSystemPrompt(): Promise<string | null>;
  /** Keeps the agents' system prompt, or none for `null` or a blank one, and resolves with it as kept. */
  setAgentSystemPrompt(prompt: string | null): Promise<string | null>;
  /**
   * Starts the agent through Herdr in the board folder, on no project, under the profile's Claude config, with the
   * latest version of the saved prompt `promptId` and the tasks in the agent's columns as its first message (ADR 0058).
   * Main reads the prompt's text itself.
   */
  openAgent(promptId: AgentPromptId): Promise<AgentStartResult>;

  /** The saved agent prompts with their versions, and the one the Open agent dialog starts on (ADR 0014). */
  getAgentPrompts(): Promise<AgentPromptLibrary>;
  /** Saves a new prompt as its version 1 and selects it. Rejects drafts that `agentPromptProblem` finds a problem with. */
  createAgentPrompt(draft: AgentPromptDraft): Promise<AgentPromptLibrary>;
  /** Saves a draft as the prompt's next version and selects it. A draft that matches the latest version adds nothing. */
  saveAgentPrompt(id: AgentPromptId, draft: AgentPromptDraft): Promise<AgentPromptLibrary>;
  /** Deletes a prompt with all its versions. Rejects deleting the last prompt. */
  deleteAgentPrompt(id: AgentPromptId): Promise<AgentPromptLibrary>;
  /** Makes a prompt the one the Open agent dialog starts on. */
  selectAgentPrompt(id: AgentPromptId): Promise<AgentPromptLibrary>;

  /**
   * Starts reading the agent sessions on this Mac, or keeps reading for another 30 seconds, and resolves with a
   * fresh snapshot. The Agents view renews it while it shows; new snapshots arrive as pushes (ADR 0022).
   */
  watchAgentSessions(): Promise<AgentSessionsSnapshot>;
  /** Stops reading the agent sessions, when the Agents view closes or hides. */
  unwatchAgentSessions(): Promise<void>;
  /**
   * Stops the agent session with this key, which the view saw running as `pid`: SIGTERM, or SIGKILL with `force`.
   * Main signals the pid it read itself, only after checking the process is still that session's.
   */
  stopAgentSession(key: string, pid: number, force: boolean): Promise<void>;
  /**
   * Starts following the conversation of the session with this key, or keeps following it for another 30 seconds,
   * and resolves with it. The chat drawer renews it while it shows; changes arrive as pushes (ADR 0027).
   */
  watchAgentChat(key: string): Promise<AgentChatSnapshot>;
  /** Stops following the conversation, when the chat drawer closes. */
  unwatchAgentChat(): Promise<void>;
  /** Types `text` into the session through Herdr and submits it. Rejects with the reason when it can't. */
  sendAgentChat(key: string, text: string): Promise<void>;
  /** Presses Esc in the session, which stops Claude's turn. */
  interruptAgentChat(key: string): Promise<void>;
  /**
   * Presses `keys` in the session, to answer the prompt it is blocked at, only while its terminal still shows
   * `shown`, the screen the person answered.
   */
  answerAgentChat(key: string, keys: ChatKey[], shown: string): Promise<void>;
  /**
   * Presses `terminalKey` in the menu the session's terminal shows in place of its input box (ADR 0068), only while
   * the terminal still shows the menu on `shown` and that menu offers the key.
   */
  pressAgentTerminalKey(key: string, terminalKey: TerminalKey, shown: string): Promise<void>;
  /** Types one line into the menu the session's terminal shows, as into its search box, while it still shows `shown`. */
  typeIntoAgentTerminal(key: string, text: string, shown: string): Promise<void>;
  /** Compacts or clears the session, or hands off to a fresh session and clears this one. */
  commandAgentChat(key: string, command: ChatCommand): Promise<void>;
  /**
   * Answers the question Claude is waiting on in the session, through Herdr: picks one of its answers, writes the
   * person's own, or declines it with Esc (ADR 0042). Main checks first that the session still waits on that question
   * and its terminal shows it.
   */
  answerAgentQuestion(key: string, answer: QuestionAnswerRequest): Promise<void>;
  /**
   * Saves a picture pasted into the chat that has no file of its own, such as a screenshot, and resolves with the
   * saved file's absolute path, for the message to name (ADR 0032).
   */
  saveChatImage(type: string, bytes: Uint8Array): Promise<string>;
  /** The skills and commands the session with this key can run by typing `/name`, for the chat's picker (ADR 0038). */
  listAgentChatCommands(key: string): Promise<SlashCommand[]>;
  /**
   * Adds the question hook to the `settings.json` of every Claude profile, so a question Claude asks on its own shows
   * as a card (ADR 0040). Only when the person asks. Resolves with the files it is now in and those it couldn't change.
   */
  setUpQuestionHook(): Promise<QuestionHookSetup>;
  /** The Claude config folders a new agent can run under (ADR 0029). */
  getAgentStartChoices(): Promise<AgentStartChoices>;
  /** Asks for the folder to start an agent in with the system's folder picker. Resolves `null` when cancelled. */
  pickAgentFolder(): Promise<string | null>;
  /**
   * Asks for the active profile's default folder for new agents with the system's folder picker, and keeps it.
   * Resolves with the default folder after: the new one, or the one there was when cancelled (ADR 0030).
   */
  chooseAgentStartFolder(): Promise<string | null>;
  /** Forgets the active profile's default folder for new agents. */
  clearAgentStartFolder(): Promise<void>;
  /**
   * Every other profile's projects, those on its board and those it keeps a home for, for New agent (ADR 0062). Read
   * from their boards each time, so only New agent asks.
   */
  getProfileProjects(): Promise<ProfileProjects[]>;
  /**
   * Asks for the folder `project`'s agents start in with the system's folder picker, and keeps it in the profile
   * `profileId`, or the active one for `null` (ADR 0062).
   */
  chooseProjectFolder(project: string, profileId: ProfileId | null): Promise<AgentStartChoices>;
  /**
   * Keeps the Claude config folder every agent of the active profile runs under (ADR 0061). Rejects one mboard doesn't
   * read.
   */
  setProfileClaudeConfig(configDir: string): Promise<AgentStartChoices>;
  /** Forgets where `project`'s agents start. */
  forgetProjectHome(project: string): Promise<AgentStartChoices>;
  /**
   * Starts Claude in a new Herdr workspace in the default folder or one `pickAgentFolder` returned, under one of the
   * config folders, and sends it the first message. Rejects with what to fix when it can't.
   */
  startAgent(request: AgentStartRequest): Promise<AgentStartResult>;

  getAppUpdateStatus(): Promise<AppUpdateStatus>;
  checkForAppUpdate(): Promise<AppUpdateStatus>;
  /** Downloads and installs the available new version, then restarts mboard. Progress arrives as status pushes. */
  installAppUpdate(): Promise<void>;
  /** Opens the new version's GitHub release page in the browser, or the latest release when none is known. */
  openAppUpdateReleasePage(): Promise<void>;
  /**
   * Opens a link from rendered markdown outside the app: http and https in the browser, mailto in the mail app,
   * obsidian in Obsidian. Rejects any other link (ADR 0016).
   */
  openLink(url: string): Promise<void>;
  /** Whether the app or tray menu asked to open Settings since the last call. Answers `true` once per request. */
  takeOpenSettingsRequest(): Promise<boolean>;
}

/** Each subscription returns a function that unsubscribes. */
export interface MboardEventApi {
  onSnapshot(listener: (snapshot: BoardSnapshot) => void): () => void;
  onAppState(listener: (state: AppState) => void): () => void;
  onProfiles(listener: (profiles: ProfileList) => void): () => void;
  onOpenTask(listener: (id: TaskId) => void): () => void;
  onReminderBanner(listener: (items: ReminderBannerItem[]) => void): () => void;
  onPreferences(listener: (preferences: Preferences) => void): () => void;
  onAgeThresholds(listener: (thresholds: AgeThresholds) => void): () => void;
  onAgentSettings(listener: (settings: AgentSettings) => void): () => void;
  /** Signals that the active profile's agent start choices changed, such as its Claude config; read them again. */
  onAgentStartChoices(listener: () => void): () => void;
  onAppUpdateStatus(listener: (status: AppUpdateStatus) => void): () => void;
  onAgentSessions(listener: (snapshot: AgentSessionsSnapshot) => void): () => void;
  onAgentChat(listener: (snapshot: AgentChatSnapshot) => void): () => void;
  /** Tells the person something about a session's chat no request of theirs is waiting to hear, such as a failed handoff. */
  onAgentChatNotice(listener: (notice: string) => void): () => void;
  /** Signals that the menu asked to open Settings; claim the request with `takeOpenSettingsRequest`. */
  onOpenSettings(listener: () => void): () => void;
  /** A shortcut pressed through the app menu, for the page to run as its own. */
  onMenuShortcut(listener: (shortcut: MenuShortcut) => void): () => void;
}

/** The whole bridge, exposed to the renderer as `window.mboard`. */
export interface MboardApi extends MboardInvokeApi, MboardEventApi {}

export type InvokeMethod = keyof MboardInvokeApi;

/** The payload each push event carries. `snapshot` is delivered to `onSnapshot` listeners, and so on. */
export interface MboardEventPayloads {
  snapshot: BoardSnapshot;
  appState: AppState;
  profiles: ProfileList;
  openTask: TaskId;
  reminderBanner: ReminderBannerItem[];
  preferences: Preferences;
  ageThresholds: AgeThresholds;
  agentSettings: AgentSettings;
  agentStartChoices: void;
  appUpdateStatus: AppUpdateStatus;
  agentSessions: AgentSessionsSnapshot;
  agentChat: AgentChatSnapshot;
  agentChatNotice: string;
  openSettings: void;
  menuShortcut: MenuShortcut;
}

/**
 * A shortcut macOS keeps for itself before the page sees it, such as ⌘`, which mboard takes through an item of its
 * app menu and passes to the page as if pressed there (ADR 0048).
 */
export type MenuShortcut = 'nextAgent';

/** Every `MenuShortcut`, for checking what main sends. */
export const MENU_SHORTCUTS: readonly MenuShortcut[] = ['nextAgent'];

export type EventName = keyof MboardEventPayloads;

/** The listener-subscribing method for each push event. */
export const EVENT_SUBSCRIBERS = {
  snapshot: 'onSnapshot',
  appState: 'onAppState',
  profiles: 'onProfiles',
  openTask: 'onOpenTask',
  reminderBanner: 'onReminderBanner',
  preferences: 'onPreferences',
  ageThresholds: 'onAgeThresholds',
  agentSettings: 'onAgentSettings',
  agentStartChoices: 'onAgentStartChoices',
  appUpdateStatus: 'onAppUpdateStatus',
  agentSessions: 'onAgentSessions',
  agentChat: 'onAgentChat',
  agentChatNotice: 'onAgentChatNotice',
  openSettings: 'onOpenSettings',
  menuShortcut: 'onMenuShortcut',
} as const satisfies Record<EventName, keyof MboardEventApi>;

/**
 * IPC channel names. `invoke` maps every `MboardInvokeApi` method to the channel main handles with
 * `ipcMain.handle`. `events` maps every push event to the channel main sends on with `webContents.send`.
 */
export const IPC = {
  invoke: {
    getAppState: 'app:getAppState',
    chooseBoardFolder: 'app:chooseBoardFolder',
    confirmBoardFolder: 'app:confirmBoardFolder',
    retryOpenBoard: 'app:retryOpenBoard',
    getProfiles: 'profiles:getProfiles',
    switchProfile: 'profiles:switchProfile',
    createProfile: 'profiles:createProfile',
    renameProfile: 'profiles:renameProfile',
    deleteProfile: 'profiles:deleteProfile',
    getSnapshot: 'board:getSnapshot',
    createTask: 'board:createTask',
    editTask: 'board:editTask',
    addComment: 'board:addComment',
    changeCommentDate: 'board:changeCommentDate',
    editComment: 'board:editComment',
    moveTask: 'board:moveTask',
    archiveTask: 'board:archiveTask',
    archiveAllDone: 'board:archiveAllDone',
    restoreTask: 'board:restoreTask',
    revertTask: 'board:revertTask',
    deleteTask: 'board:deleteTask',
    openInObsidian: 'board:openInObsidian',
    setProjectColour: 'board:setProjectColour',
    renameProject: 'board:renameProject',
    openProjectNote: 'board:openProjectNote',
    getPreferences: 'platform:getPreferences',
    setOpenAtLogin: 'platform:setOpenAtLogin',
    getReminderBanner: 'platform:getReminderBanner',
    dismissReminderBanner: 'platform:dismissReminderBanner',
    getViewPreferences: 'settings:getViewPreferences',
    setViewPreference: 'settings:setViewPreference',
    getAgeThresholds: 'settings:getAgeThresholds',
    setAgeThresholds: 'settings:setAgeThresholds',
    getAgentSettings: 'settings:getAgentSettings',
    setAgentSettings: 'settings:setAgentSettings',
    getAgentSystemPrompt: 'settings:getAgentSystemPrompt',
    setAgentSystemPrompt: 'settings:setAgentSystemPrompt',
    openAgent: 'agent:openAgent',
    getAgentPrompts: 'agent:getAgentPrompts',
    createAgentPrompt: 'agent:createAgentPrompt',
    saveAgentPrompt: 'agent:saveAgentPrompt',
    deleteAgentPrompt: 'agent:deleteAgentPrompt',
    selectAgentPrompt: 'agent:selectAgentPrompt',
    watchAgentSessions: 'sessions:watchAgentSessions',
    unwatchAgentSessions: 'sessions:unwatchAgentSessions',
    stopAgentSession: 'sessions:stopAgentSession',
    watchAgentChat: 'chat:watchAgentChat',
    unwatchAgentChat: 'chat:unwatchAgentChat',
    sendAgentChat: 'chat:sendAgentChat',
    interruptAgentChat: 'chat:interruptAgentChat',
    answerAgentChat: 'chat:answerAgentChat',
    pressAgentTerminalKey: 'chat:pressAgentTerminalKey',
    typeIntoAgentTerminal: 'chat:typeIntoAgentTerminal',
    commandAgentChat: 'chat:commandAgentChat',
    answerAgentQuestion: 'chat:answerAgentQuestion',
    saveChatImage: 'chat:saveChatImage',
    listAgentChatCommands: 'chat:listAgentChatCommands',
    setUpQuestionHook: 'chat:setUpQuestionHook',
    getAgentStartChoices: 'agents:getAgentStartChoices',
    getProfileProjects: 'agents:getProfileProjects',
    pickAgentFolder: 'agents:pickAgentFolder',
    chooseAgentStartFolder: 'agents:chooseAgentStartFolder',
    clearAgentStartFolder: 'agents:clearAgentStartFolder',
    chooseProjectFolder: 'agents:chooseProjectFolder',
    setProfileClaudeConfig: 'agents:setProfileClaudeConfig',
    forgetProjectHome: 'agents:forgetProjectHome',
    startAgent: 'agents:startAgent',
    getAppUpdateStatus: 'app:getAppUpdateStatus',
    checkForAppUpdate: 'app:checkForAppUpdate',
    installAppUpdate: 'app:installAppUpdate',
    openAppUpdateReleasePage: 'app:openAppUpdateReleasePage',
    takeOpenSettingsRequest: 'app:takeOpenSettingsRequest',
    openLink: 'app:openLink',
  },
  events: {
    snapshot: 'board:snapshot',
    appState: 'app:state',
    profiles: 'profiles:changed',
    openTask: 'app:openTask',
    reminderBanner: 'platform:reminderBanner',
    preferences: 'platform:preferences',
    ageThresholds: 'settings:ageThresholds',
    agentSettings: 'settings:agentSettings',
    agentStartChoices: 'agents:startChoices',
    appUpdateStatus: 'app:appUpdateStatus',
    agentSessions: 'sessions:snapshot',
    agentChat: 'chat:snapshot',
    agentChatNotice: 'chat:notice',
    openSettings: 'app:openSettings',
    menuShortcut: 'app:menuShortcut',
  },
} as const satisfies {
  invoke: Record<InvokeMethod, string>;
  events: Record<EventName, string>;
};

export type InvokeChannel = (typeof IPC.invoke)[InvokeMethod];
export type EventChannel = (typeof IPC.events)[EventName];

/** For each invoke channel, the argument list and the resolved result of its method. */
export type InvokeChannelMap = {
  [Method in InvokeMethod as (typeof IPC.invoke)[Method]]: {
    args: Parameters<MboardInvokeApi[Method]>;
    result: Awaited<ReturnType<MboardInvokeApi[Method]>>;
  };
};

/** For each push event channel, the payload main sends. */
export type EventChannelMap = {
  [Event in EventName as (typeof IPC.events)[Event]]: MboardEventPayloads[Event];
};

/** What the preload script exposes besides the IPC bridge, as `window.mboardFiles`: the paths of pasted files. */
export interface MboardFiles {
  /** Where `file` lives on disk, or `''` for one with no file of its own, such as a pasted screenshot. */
  pathOf(file: File): string;
}
