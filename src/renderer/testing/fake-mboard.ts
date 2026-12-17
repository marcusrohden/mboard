import { vi, type Mock } from 'vitest';
import {
  DEFAULT_AGE_THRESHOLDS,
  DEFAULT_AGENT_PROMPT,
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_AGENT_START_SETTINGS,
  activateProfile,
  addAgentPrompt,
  addProfile,
  removeProfile,
  renameProfile,
  summariseProfiles,
  type ProfileLibrary,
  addAgentPromptVersion,
  changeCommentDate,
  editComment,
  removeAgentPrompt,
  selectAgentPrompt,
  startAgentPromptLibrary,
  ageThresholdsProblem,
  agentSettingsProblem,
  normaliseAgentSettings,
  columnTasks,
  normaliseProject,
  projectFolderName,
  type ProjectColour,
  formatLogTimestamp,
  isSameRevertPoint,
  revertDocument,
  toTask,
  type TaskDocument,
} from '../../domain';
import type {
  AgeThresholds,
  AgentPromptLibrary,
  AgentChatSnapshot,
  AgentStartResult,
  AgentSessionsSnapshot,
  AgentSettings,
  AppState,
  AppUpdateStage,
  AppUpdateStatus,
  BoardSnapshot,
  MboardApi,
  AgentStartChoices,
  MenuShortcut,
  ViewPreferences,
  Preferences,
  ProfileId,
  ProfileProjects,
  ProfileList,
  ProjectColours,
  ReminderBannerItem,
  QuestionHookSetup,
  SlashCommand,
  Status,
  Task,
  TaskEdit,
  TaskId,
  UnreadableFile,
} from '../../shared/contract';
import { TEST_NOW, TEST_TODAY } from './builders';

type Listeners<T> = Set<(payload: T) => void>;

type MockedApi = { [Method in keyof MboardApi]: Mock<MboardApi[Method]> };

export interface FakeMboardOptions {
  appState?: AppState;
  tasks?: Task[];
  unreadable?: UnreadableFile[];
  banner?: ReminderBannerItem[];
  preferences?: Preferences;
  ageThresholds?: AgeThresholds;
  /** What starting agents offers: config folders, default folder, the profile's Claude config and project homes. */
  agentStart?: Partial<AgentStartChoices>;
  /** The view preferences main keeps, as in its JSON file. None unless set. */
  viewPreferences?: ViewPreferences;
  agentSettings?: AgentSettings;
  /** The system prompt every agent mboard starts is given. None unless set. */
  agentSystemPrompt?: string | null;
  /** The saved prompts. One prompt, `Default prompt` with id `default`, unless set. */
  agentPrompts?: AgentPromptLibrary;
  projectColours?: ProjectColours;
  appUpdateStatus?: AppUpdateStatus;
  /** The agent sessions main reads while the Agents view watches. None unless set. */
  agentSessions?: AgentSessionsSnapshot;
  agentChat?: AgentChatSnapshot;
  /** Whether the menu asked to open Settings before the app mounted. */
  pendingSettingsRequest?: boolean;
  /** The profiles. One profile, `Board` with id `default` and the ready board's folder, unless set. */
  profiles?: ProfileList;
  /** The tasks on each inactive profile's board, shown after switching to it. */
  profileTasks?: Record<ProfileId, Task[]>;
  /** The projects of every profile but the active one, as New agent lists them. None unless set. */
  profileProjects?: ProfileProjects[];
  now?: string;
  today?: string;
}

export interface FakeMboard {
  api: MockedApi;
  install(): void;
  tasks(): Task[];
  /** The saved prompts as the fake's main process holds them now. */
  agentPrompts(): AgentPromptLibrary;
  setTasks(tasks: Task[]): void;
  setUnreadable(unreadable: UnreadableFile[]): void;
  pushAppState(state: AppState): void;
  pushOpenTask(id: TaskId): void;
  pushBanner(items: ReminderBannerItem[]): void;
  pushPreferences(preferences: Preferences): void;
  pushAgeThresholds(thresholds: AgeThresholds): void;
  pushAppUpdateStage(stage: AppUpdateStage): void;
  /** Does what main does after a poll that changed something: keeps the snapshot and pushes it. */
  pushAgentSessions(snapshot: AgentSessionsSnapshot): void;
  pushAgentChat(snapshot: AgentChatSnapshot): void;
  pushAgentChatNotice(notice: string): void;
  /** The view preferences as the fake's main process keeps them now. */
  viewPreferences(): ViewPreferences;
  /** The profiles as the fake's main process holds them now. */
  profiles(): ProfileList;
  /** Does what the app menu's Settings… does: leaves a request pending and pushes `openSettings`. */
  requestSettings(): void;
  /** Does what an app menu item for a shortcut macOS keeps does: pushes `menuShortcut`. */
  pressMenuShortcut(shortcut: MenuShortcut): void;
}

const READY_STATE: AppState = { kind: 'ready', boardPath: '/vault/Board', boardName: 'Board' };

function libraryOf(list: ProfileList): ProfileLibrary {
  const profiles = list.profiles.map((profile) => ({
    ...profile,
    ageThresholds: { ...DEFAULT_AGE_THRESHOLDS },
    agent: { ...DEFAULT_AGENT_SETTINGS },
    agentStart: { ...DEFAULT_AGENT_START_SETTINGS },
  }));
  return { profiles, activeId: list.activeId };
}

function firstProfiles(appState: AppState): ProfileList {
  const boardPath =
    appState.kind === 'ready' ? appState.boardPath : appState.kind === 'unavailable' ? appState.path : null;
  return { profiles: [{ id: 'default', name: 'Board', boardPath }], activeId: 'default' };
}

function stateForBoard(boardPath: string | null): AppState {
  if (boardPath === null) return { kind: 'needsSetup' };
  return { kind: 'ready', boardPath, boardName: boardPath.slice(boardPath.lastIndexOf('/') + 1) };
}

function nameOf(id: TaskId): string {
  return id.slice(id.lastIndexOf('/') + 1).replace(/\.md$/, '');
}

function idFor(folder: 'tasks' | 'archive', project: string | null, name: string): TaskId {
  const projectFolder = projectFolderName(project);
  return projectFolder === null ? `${folder}/${name}.md` : `${folder}/${projectFolder}/${name}.md`;
}

function documentOf(task: Task): TaskDocument {
  const { id: _id, isArchived: _isArchived, ...fields } = task;
  return { ...fields, rawStatus: null, rawProject: null, unknownFrontmatter: [] };
}

function emitAll<T>(listeners: Listeners<T>, payload: T): void {
  listeners.forEach((listener) => listener(payload));
}

function subscribe<T>(listeners: Listeners<T>, listener: (payload: T) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Builds an in-memory stand-in for the main process: a task list that the bridge commands change and
 * push snapshots from, with every method a `vi.fn` so that tests can assert on calls or force a rejection.
 * It models just enough of the real backend to drive the UI: ids follow titles and folders, new and
 * button-moved tasks go to the top, and every update bumps `updated` and adds one history entry.
 * Test-only: never import it from production code.
 */
export function createFakeMboard(options: FakeMboardOptions = {}): FakeMboard {
  let appState = options.appState ?? READY_STATE;
  let tasks = [...(options.tasks ?? [])];
  let unreadable = [...(options.unreadable ?? [])];
  let banner = [...(options.banner ?? [])];
  let preferences = options.preferences ?? { openAtLogin: true, notificationsAvailable: true };
  let ageThresholds = options.ageThresholds ?? { ...DEFAULT_AGE_THRESHOLDS };
  const viewPreferences: ViewPreferences = { ...options.viewPreferences };
  const agentStart: AgentStartChoices = {
    configDirs: [
      { path: '/Users/me/.claude', label: '~/.claude' },
      { path: '/Users/me/.claude-work', label: '~/.claude-work' },
    ],
    folder: null,
    claudeConfigDir: '/Users/me/.claude',
    projects: {},
    profiles: [],
    activeProfileId: 'default',
    ...options.agentStart,
  };
  const namedAgentProfiles =
    options.agentStart?.profiles === undefined ? null : structuredClone(options.agentStart.profiles);
  let agentSystemPrompt = options.agentSystemPrompt ?? null;
  let agentSettings = options.agentSettings ?? { ...DEFAULT_AGENT_SETTINGS };
  let agentPrompts =
    options.agentPrompts ?? startAgentPromptLibrary('default', DEFAULT_AGENT_PROMPT, new Date(options.now ?? TEST_NOW));
  let promptIds = 0;
  let projectColours: Record<string, ProjectColour> = { ...options.projectColours };
  let appUpdateStatus = options.appUpdateStatus ?? { currentVersion: '0.1.0', stage: { kind: 'idle' } };
  let isSettingsRequested = options.pendingSettingsRequest ?? false;
  let agentSessions: AgentSessionsSnapshot = options.agentSessions ?? {
    sessions: [],
    containers: [],
    now: Date.parse(options.now ?? TEST_NOW),
  };
  let agentChat: AgentChatSnapshot = options.agentChat ?? {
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
  let profileLibrary = libraryOf(options.profiles ?? firstProfiles(appState));
  const profileTasks = new Map<ProfileId, Task[]>(Object.entries(options.profileTasks ?? {}));
  let profileIds = 0;
  const now = options.now ?? TEST_NOW;
  const today = options.today ?? TEST_TODAY;

  const snapshotListeners: Listeners<BoardSnapshot> = new Set();
  const appStateListeners: Listeners<AppState> = new Set();
  const profilesListeners: Listeners<ProfileList> = new Set();
  const openTaskListeners: Listeners<TaskId> = new Set();
  const bannerListeners: Listeners<ReminderBannerItem[]> = new Set();
  const preferencesListeners: Listeners<Preferences> = new Set();
  const ageThresholdsListeners: Listeners<AgeThresholds> = new Set();
  const agentSettingsListeners: Listeners<AgentSettings> = new Set();
  const agentStartChoicesListeners: Listeners<void> = new Set();
  const appUpdateListeners: Listeners<AppUpdateStatus> = new Set();
  const agentSessionsListeners: Listeners<AgentSessionsSnapshot> = new Set();
  const agentChatListeners: Listeners<AgentChatSnapshot> = new Set();
  const agentChatNoticeListeners: Listeners<string> = new Set();
  const openSettingsListeners: Listeners<void> = new Set();
  const menuShortcutListeners: Listeners<MenuShortcut> = new Set();

  const snapshot = (): BoardSnapshot => ({
    tasks: structuredClone(tasks),
    unreadable: [...unreadable],
    projectColours: { ...projectColours },
    now,
    today,
  });
  const publish = (): void => emitAll(snapshotListeners, snapshot());
  const logStamp = formatLogTimestamp(new Date(now));

  function setAppUpdateStage(stage: AppUpdateStage): AppUpdateStatus {
    appUpdateStatus = { ...appUpdateStatus, stage };
    emitAll(appUpdateListeners, appUpdateStatus);
    return appUpdateStatus;
  }

  /**
   * The agent start choices as main gives them: those the test set, with every profile tagged by the active one's
   * Claude config and project folders unless the test named the profiles itself.
   */
  function agentStartChoices(): AgentStartChoices {
    const profiles =
      namedAgentProfiles ??
      profileLibrary.profiles.map(({ id, name }) => ({
        id,
        name,
        claudeConfigDir: id === profileLibrary.activeId ? agentStart.claudeConfigDir : null,
        projects: id === profileLibrary.activeId ? agentStart.projects : {},
      }));
    return structuredClone({ ...agentStart, profiles, activeProfileId: profileLibrary.activeId });
  }

  function changeProfiles(next: ProfileLibrary): ProfileList {
    const previousId = profileLibrary.activeId;
    profileLibrary = next;
    if (next.activeId !== previousId) {
      profileTasks.set(previousId, tasks);
      tasks = [...(profileTasks.get(next.activeId) ?? [])];
      const boardPath = next.profiles.find((profile) => profile.id === next.activeId)?.boardPath ?? null;
      appState = stateForBoard(boardPath);
      publish();
      emitAll(appStateListeners, appState);
    }
    const list = summariseProfiles(profileLibrary);
    emitAll(profilesListeners, list);
    return list;
  }

  function find(id: TaskId): Task {
    const task = tasks.find((candidate) => candidate.id === id);
    if (task === undefined) throw new Error('That task no longer exists.');
    return task;
  }

  function replace(id: TaskId, next: Task): Task {
    tasks = tasks.map((task) => (task.id === id ? next : task));
    publish();
    return structuredClone(next);
  }

  function recorded(task: Task, text: string, changes: Partial<Task>): Task {
    return { ...task, ...changes, updated: now, history: [...task.history, { at: logStamp, text }] };
  }

  function recordedQuietly(task: Task, text: string, changes: Partial<Task>): Task {
    return { ...task, ...changes, history: [...task.history, { at: logStamp, text }] };
  }

  function folderOf(task: Task): 'tasks' | 'archive' {
    return task.isArchived ? 'archive' : 'tasks';
  }

  function changeProject(task: Task, value: string | null): Task {
    const project = normaliseProject(value);
    if (project === task.project) return task;
    return recordedQuietly(task, `Project changed from ${task.project ?? '(none)'} to ${project ?? '(none)'}`, {
      project,
      id: idFor(folderOf(task), project, nameOf(task.id)),
    });
  }

  function colourOf(project: string): ProjectColour | null {
    const wanted = project.toLowerCase();
    return Object.entries(projectColours).find(([name]) => name.toLowerCase() === wanted)?.[1] ?? null;
  }

  function withColour(project: string, colour: ProjectColour | null): void {
    const wanted = project.toLowerCase();
    const others = Object.entries(projectColours).filter(([existing]) => existing.toLowerCase() !== wanted);
    projectColours = Object.fromEntries(colour === null ? others : [...others, [project, colour]]);
  }

  function topOrder(status: Status, excluding: TaskId | null): number {
    const orders = columnTasks(tasks, status)
      .filter((task) => task.id !== excluding)
      .flatMap((task) => (task.order === null ? [] : [task.order]));
    return orders.length === 0 ? 1 : Math.min(...orders) - 1;
  }

  function applyEdit(task: Task, edit: TaskEdit): Task {
    if (task.isArchived && edit.field === 'project') return changeProject(task, edit.value);
    if (task.isArchived) throw new Error("An archived task's project is all that can change.");
    switch (edit.field) {
      case 'title': {
        const title = edit.value.trim();
        if (title === '') throw new Error('A task needs a title.');
        if (title === task.title) return task;
        return recorded(task, `Title changed from "${task.title}" to "${title}"`, {
          title,
          id: idFor('tasks', task.project, title),
        });
      }
      case 'description':
        return edit.value === task.description
          ? task
          : recorded(task, 'Description edited', { description: edit.value });
      case 'project': {
        const project = edit.value === null || edit.value.trim() === '' ? null : edit.value.trim();
        if (project === task.project) return task;
        return recorded(task, `Project changed from ${task.project ?? '(none)'} to ${project ?? '(none)'}`, {
          project,
          id: idFor('tasks', project, nameOf(task.id)),
        });
      }
      case 'due':
        if (edit.value === task.due) return task;
        return recorded(task, `Due date changed from ${task.due ?? '(none)'} to ${edit.value ?? '(none)'}`, {
          due: edit.value,
        });
    }
  }

  function renumberColumn(orderedIds: TaskId[]): void {
    tasks = tasks.map((task) => {
      const position = orderedIds.indexOf(task.id);
      return position === -1 ? task : { ...task, order: position + 1 };
    });
  }

  const api: MockedApi = {
    getAppState: vi.fn(async () => appState),
    chooseBoardFolder: vi.fn(async () => ({ kind: 'cancelled' as const })),
    confirmBoardFolder: vi.fn(async () => ({ kind: 'cancelled' as const })),
    retryOpenBoard: vi.fn(async () => appState),

    getProfiles: vi.fn(async () => summariseProfiles(profileLibrary)),
    switchProfile: vi.fn(async (id) =>
      id === profileLibrary.activeId
        ? summariseProfiles(profileLibrary)
        : changeProfiles(activateProfile(profileLibrary, id)),
    ),
    createProfile: vi.fn(async (name) => {
      profileIds += 1;
      return changeProfiles(addProfile(profileLibrary, `profile-${profileIds}`, name));
    }),
    renameProfile: vi.fn(async (id, name) => changeProfiles(renameProfile(profileLibrary, id, name))),
    deleteProfile: vi.fn(async (id) => changeProfiles(removeProfile(profileLibrary, id))),

    getSnapshot: vi.fn(async () => snapshot()),
    createTask: vi.fn(async (input) => {
      const title = input.title.trim();
      const created: Task = {
        id: idFor('tasks', input.project, title),
        title,
        status: input.status,
        project: input.project,
        due: input.due,
        created: now,
        updated: now,
        archivedAt: null,
        isArchived: false,
        order: topOrder(input.status, null),
        description: input.description,
        comments: [],
        history: [{ at: logStamp, text: `Created in ${input.status}` }],
      };
      tasks = [...tasks, created];
      publish();
      return structuredClone(created);
    }),
    editTask: vi.fn(async (id, edit) => replace(id, applyEdit(find(id), edit))),
    addComment: vi.fn(async (id, text) => {
      const task = find(id);
      const comment = { at: logStamp, text: text.trim() };
      return replace(id, recorded(task, 'Comment added', { comments: [...task.comments, comment] }));
    }),
    changeCommentDate: vi.fn(async (id, comment, at) => {
      const task = find(id);
      if (task.isArchived) throw new Error("Archived tasks can't be changed. Restore the task first.");
      const result = changeCommentDate(documentOf(task), comment, at, new Date(now));
      return result.changed ? replace(id, toTask(result.document, id, false)) : structuredClone(task);
    }),
    editComment: vi.fn(async (id, comment, text) => {
      const task = find(id);
      if (task.isArchived) throw new Error("Archived tasks can't be changed. Restore the task first.");
      const result = editComment(documentOf(task), comment, text, new Date(now));
      return result.changed ? replace(id, toTask(result.document, id, false)) : structuredClone(task);
    }),
    moveTask: vi.fn(async (id, status, beforeId, comment) => {
      const task = find(id);
      const moveComments =
        comment === null || comment.trim() === ''
          ? task.comments
          : [...task.comments, { at: logStamp, text: comment.trim() }];
      const targetIds = columnTasks(tasks, status)
        .map((candidate) => candidate.id)
        .filter((candidateId) => candidateId !== id);
      const insertAt = beforeId === null ? targetIds.length : targetIds.indexOf(beforeId);
      if (insertAt === -1) throw new Error("That task isn't in the column any more.");
      targetIds.splice(insertAt, 0, id);
      const moved =
        status === task.status
          ? task
          : recorded(task, `Moved from ${task.status} to ${status}`, { status, comments: moveComments });
      tasks = tasks.map((candidate) => (candidate.id === id ? moved : candidate));
      renumberColumn(targetIds);
      publish();
      return structuredClone(find(id));
    }),
    archiveTask: vi.fn(async (id) => {
      const task = find(id);
      if (task.status !== 'Done') throw new Error('Only tasks in Done can be archived.');
      const archived = recorded(task, 'Archived', {
        id: idFor('archive', task.project, nameOf(id)),
        isArchived: true,
        archivedAt: now,
        order: null,
      });
      return replace(id, archived);
    }),
    archiveAllDone: vi.fn(async () => {
      const done = columnTasks(tasks, 'Done');
      tasks = tasks.map((task) =>
        done.some((candidate) => candidate.id === task.id)
          ? recorded(task, 'Archived', {
              id: `archive/${nameOf(task.id)}.md`,
              isArchived: true,
              archivedAt: now,
              order: null,
            })
          : task,
      );
      publish();
      return done.length;
    }),
    restoreTask: vi.fn(async (id) => {
      const task = find(id);
      const restored = recorded(task, 'Restored to Done', {
        id: idFor('tasks', task.project, nameOf(id)),
        isArchived: false,
        archivedAt: null,
        status: 'Done',
        order: topOrder('Done', null),
      });
      return replace(id, restored);
    }),
    revertTask: vi.fn(async (id, toEntryIndex, expected) => {
      const task = find(id);
      if (task.isArchived) throw new Error("Archived tasks can't be changed. Restore the task first.");
      if (!isSameRevertPoint(task.history, toEntryIndex, expected)) {
        throw new Error('This task changed since you opened its history. Check it and try again.');
      }
      const reverted = revertDocument(documentOf(task), toEntryIndex, new Date(now));
      const order = reverted.status === task.status ? task.order : topOrder(reverted.status, id);
      return replace(id, toTask({ ...reverted, order }, idFor('tasks', reverted.project, reverted.title), false));
    }),
    deleteTask: vi.fn(async (id) => {
      find(id);
      tasks = tasks.filter((task) => task.id !== id);
      publish();
    }),
    openInObsidian: vi.fn(async () => undefined),
    openLink: vi.fn(async () => undefined),
    setProjectColour: vi.fn(async (project, colour) => {
      const name = normaliseProject(project);
      if (name === null) throw new Error('Choose a project before giving it a colour.');
      withColour(name, colour);
      publish();
    }),
    renameProject: vi.fn(async (from, to) => {
      const source = normaliseProject(from);
      const name = normaliseProject(to);
      if (source === null || name === null) throw new Error('Give the project a name.');
      const others = tasks.flatMap((task) =>
        task.project !== null && task.project.toLowerCase() !== source.toLowerCase() ? [task.project] : [],
      );
      const target = others.find((project) => project.toLowerCase() === name.toLowerCase()) ?? name;
      const colour = colourOf(target) ?? colourOf(source);
      const moves: Array<{ from: TaskId; to: TaskId }> = [];
      let renamed = 0;
      tasks = tasks.map((task) => {
        if (task.project === null || task.project.toLowerCase() !== source.toLowerCase()) return task;
        const next = recordedQuietly(task, `Project renamed from ${task.project} to ${target}`, {
          project: target,
          id: idFor(folderOf(task), target, nameOf(task.id)),
        });
        renamed += 1;
        if (next.id !== task.id) moves.push({ from: task.id, to: next.id });
        return next;
      });
      withColour(source, null);
      withColour(target, colour);
      publish();
      return { project: target, renamed, moves };
    }),
    openProjectNote: vi.fn(async () => undefined),

    getPreferences: vi.fn(async () => preferences),
    setOpenAtLogin: vi.fn(async (enabled) => {
      preferences = { ...preferences, openAtLogin: enabled };
      emitAll(preferencesListeners, preferences);
      return preferences;
    }),
    getViewPreferences: vi.fn(async () => ({ ...viewPreferences })),
    setViewPreference: vi.fn(async (key, value) => {
      viewPreferences[key] = value;
    }),
    getAgeThresholds: vi.fn(async () => ageThresholds),
    setAgeThresholds: vi.fn(async (next) => {
      const problem = ageThresholdsProblem(next);
      if (problem !== null) throw new Error(problem);
      ageThresholds = { ...next };
      emitAll(ageThresholdsListeners, ageThresholds);
      return ageThresholds;
    }),
    getAgentSettings: vi.fn(async () => ({ ...agentSettings })),
    setAgentSettings: vi.fn(async (next) => {
      const problem = agentSettingsProblem(next);
      if (problem !== null) throw new Error(problem);
      agentSettings = normaliseAgentSettings(next);
      emitAll(agentSettingsListeners, { ...agentSettings });
      return { ...agentSettings };
    }),
    getAgentSystemPrompt: vi.fn(async () => agentSystemPrompt),
    setAgentSystemPrompt: vi.fn(async (prompt: string | null) => {
      agentSystemPrompt = prompt === null || prompt.trim() === '' ? null : prompt;
      return agentSystemPrompt;
    }),
    openAgent: vi.fn(async (): Promise<AgentStartResult> => ({ kind: 'started', key: '/Users/me/.claude:open' })),
    getAgentPrompts: vi.fn(async () => structuredClone(agentPrompts)),
    createAgentPrompt: vi.fn(async (draft) => {
      promptIds += 1;
      agentPrompts = addAgentPrompt(agentPrompts, `prompt-${promptIds}`, draft, new Date(now));
      return structuredClone(agentPrompts);
    }),
    saveAgentPrompt: vi.fn(async (id, draft) => {
      agentPrompts = addAgentPromptVersion(agentPrompts, id, draft, new Date(now));
      return structuredClone(agentPrompts);
    }),
    deleteAgentPrompt: vi.fn(async (id) => {
      agentPrompts = removeAgentPrompt(agentPrompts, id);
      return structuredClone(agentPrompts);
    }),
    selectAgentPrompt: vi.fn(async (id) => {
      agentPrompts = selectAgentPrompt(agentPrompts, id);
      return structuredClone(agentPrompts);
    }),
    getReminderBanner: vi.fn(async () => banner),
    dismissReminderBanner: vi.fn(async () => {
      banner = [];
      emitAll(bannerListeners, banner);
    }),

    watchAgentSessions: vi.fn(async () => structuredClone(agentSessions)),
    unwatchAgentSessions: vi.fn(async () => undefined),
    stopAgentSession: vi.fn(async () => undefined),
    watchAgentChat: vi.fn(async (key: string) => structuredClone({ ...agentChat, key })),
    unwatchAgentChat: vi.fn(async () => undefined),
    sendAgentChat: vi.fn(async () => undefined),
    interruptAgentChat: vi.fn(async () => undefined),
    answerAgentChat: vi.fn(async () => undefined),
    pressAgentTerminalKey: vi.fn(async () => undefined),
    typeIntoAgentTerminal: vi.fn(async () => undefined),
    commandAgentChat: vi.fn(async () => undefined),
    listAgentChatCommands: vi.fn(async (): Promise<SlashCommand[]> => []),
    setUpQuestionHook: vi.fn(
      async (): Promise<QuestionHookSetup> => ({ added: ['/Users/me/.claude/settings.json'], failed: [] }),
    ),
    answerAgentQuestion: vi.fn(async () => undefined),
    saveChatImage: vi.fn(async (type: string) => `/tmp/mboard-chat-images/pasted.${type.split('/')[1] ?? 'png'}`),
    getAgentStartChoices: vi.fn(async (): Promise<AgentStartChoices> => agentStartChoices()),
    getProfileProjects: vi.fn(async (): Promise<ProfileProjects[]> => structuredClone(options.profileProjects ?? [])),
    chooseProjectFolder: vi.fn(async (project: string, profileId: ProfileId | null): Promise<AgentStartChoices> => {
      const home = { folder: `/Users/me/Projects/${project}` };
      const other = namedAgentProfiles?.find(
        (profile) => profile.id === profileId && profileId !== profileLibrary.activeId,
      );
      if (other === undefined) agentStart.projects[project] = home;
      else other.projects[project] = home;
      return agentStartChoices();
    }),
    setProfileClaudeConfig: vi.fn(async (configDir: string): Promise<AgentStartChoices> => {
      agentStart.claudeConfigDir = configDir;
      emitAll(agentStartChoicesListeners, undefined);
      return agentStartChoices();
    }),
    forgetProjectHome: vi.fn(async (project: string): Promise<AgentStartChoices> => {
      delete agentStart.projects[project];
      return agentStartChoices();
    }),
    pickAgentFolder: vi.fn(async (): Promise<string | null> => '/Users/me/Projects/mboard'),
    chooseAgentStartFolder: vi.fn(async (): Promise<string | null> => '/Users/me/Projects'),
    clearAgentStartFolder: vi.fn(async () => undefined),
    startAgent: vi.fn(async (): Promise<AgentStartResult> => ({ kind: 'started', key: '/Users/me/.claude:new' })),

    getAppUpdateStatus: vi.fn(async () => appUpdateStatus),
    checkForAppUpdate: vi.fn(async () => setAppUpdateStage({ kind: 'upToDate', checkedAt: now })),
    installAppUpdate: vi.fn(async () => {
      const { stage } = appUpdateStatus;
      if (stage.kind !== 'available') throw new Error("There's no new version to install. Check for updates first.");
      setAppUpdateStage({ kind: 'downloading', version: stage.version, percent: 0 });
    }),
    openAppUpdateReleasePage: vi.fn(async () => undefined),
    takeOpenSettingsRequest: vi.fn(async () => {
      const wasRequested = isSettingsRequested;
      isSettingsRequested = false;
      return wasRequested;
    }),

    onSnapshot: vi.fn((listener) => subscribe(snapshotListeners, listener)),
    onAppState: vi.fn((listener) => subscribe(appStateListeners, listener)),
    onProfiles: vi.fn((listener) => subscribe(profilesListeners, listener)),
    onOpenTask: vi.fn((listener) => subscribe(openTaskListeners, listener)),
    onReminderBanner: vi.fn((listener) => subscribe(bannerListeners, listener)),
    onPreferences: vi.fn((listener) => subscribe(preferencesListeners, listener)),
    onAgeThresholds: vi.fn((listener) => subscribe(ageThresholdsListeners, listener)),
    onAgentSettings: vi.fn((listener) => subscribe(agentSettingsListeners, listener)),
    onAgentStartChoices: vi.fn((listener) => subscribe(agentStartChoicesListeners, listener)),
    onAppUpdateStatus: vi.fn((listener) => subscribe(appUpdateListeners, listener)),
    onAgentSessions: vi.fn((listener) => subscribe(agentSessionsListeners, listener)),
    onAgentChat: vi.fn((listener) => subscribe(agentChatListeners, listener)),
    onAgentChatNotice: vi.fn((listener) => subscribe(agentChatNoticeListeners, listener)),
    onOpenSettings: vi.fn((listener) => subscribe(openSettingsListeners, listener)),
    onMenuShortcut: vi.fn((listener) => subscribe(menuShortcutListeners, listener)),
  };

  return {
    api,
    install() {
      Object.defineProperty(window, 'mboard', { value: api, configurable: true, writable: true });
    },
    tasks: () => structuredClone(tasks),
    agentPrompts: () => structuredClone(agentPrompts),
    setTasks(next) {
      tasks = [...next];
      publish();
    },
    setUnreadable(next) {
      unreadable = [...next];
      publish();
    },
    pushAppState(state) {
      appState = state;
      emitAll(appStateListeners, state);
    },
    pushOpenTask: (id) => emitAll(openTaskListeners, id),
    pushBanner(items) {
      banner = [...items];
      emitAll(bannerListeners, banner);
    },
    pushPreferences(next) {
      preferences = next;
      emitAll(preferencesListeners, preferences);
    },
    pushAgeThresholds(next) {
      ageThresholds = { ...next };
      emitAll(ageThresholdsListeners, ageThresholds);
    },
    pushAppUpdateStage: (stage) => void setAppUpdateStage(stage),
    pushAgentSessions(next) {
      agentSessions = structuredClone(next);
      emitAll(agentSessionsListeners, structuredClone(agentSessions));
    },
    pushAgentChatNotice(notice) {
      emitAll(agentChatNoticeListeners, notice);
    },
    pushAgentChat(next) {
      agentChat = structuredClone(next);
      emitAll(agentChatListeners, structuredClone(agentChat));
    },
    viewPreferences: () => ({ ...viewPreferences }),
    profiles: () => summariseProfiles(profileLibrary),
    requestSettings() {
      isSettingsRequested = true;
      emitAll(openSettingsListeners, undefined);
    },
    pressMenuShortcut(shortcut) {
      emitAll(menuShortcutListeners, shortcut);
    },
  };
}
