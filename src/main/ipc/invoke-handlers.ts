import type { FolderChoice, InvokeMethod, MboardInvokeApi } from '../../shared/contract';
import { normaliseProject } from '../../domain';
import { isFileSystemError } from '../fs/fs-errors';
import type {
  AgeThresholdsSetting,
  AgentLauncher,
  AgentPromptStore,
  AgentChat,
  AgentStarting,
  AgentSessions,
  AppUpdates,
  BoardService,
  BoardSetupService,
  Platform,
  ProfileProjectsReader,
  Profiles,
  ViewPreferencesStore,
} from '../ports';
import { userFacingMessage } from '../user-facing-error';
import {
  expectArguments,
  readAgeThresholds,
  readAgentPromptDraft,
  readAgentPromptId,
  readAgentSessionKey,
  readChatCommand,
  readChatImage,
  readChatKeys,
  readChatScreen,
  readTerminalKey,
  readTerminalText,
  readAgentStartRequest,
  readChatText,
  readAgentSettings,
  readBoolean,
  readFolderPath,
  readNewTaskInput,
  readOpenableLink,
  readEntryIndex,
  readOptionalTaskId,
  readOptionalText,
  readProfileId,
  readProfileName,
  readProjectColour,
  readProcessId,
  readViewPreferenceKey,
  readConfigDir,
  readAgentSystemPromptText,
  readProjectHomeName,
  readViewPreferenceValue,
  readProjectName,
  readRevertExpectation,
  readStatus,
  readTaskComment,
  readTaskEdit,
  readTaskId,
  readText,
  readQuestionAnswerRequest,
  readOptionalProfileId,
} from './argument-validation';

/** The services and native actions the invoke handlers delegate to. */
export interface InvokeHandlerDependencies {
  setup: BoardSetupService;
  profiles: Profiles;
  board: BoardService;
  platform: Pick<Platform, 'preferences' | 'setOpenAtLogin' | 'reminderBanner' | 'dismissReminderBanner'>;
  ageThresholds: Pick<AgeThresholdsSetting, 'get' | 'set'>;
  viewPreferences: ViewPreferencesStore;
  agent: AgentLauncher;
  agentPrompts: AgentPromptStore;
  agentSessions: AgentSessions;
  agentChat: AgentChat;
  /** Saves pictures pasted into the chat that have no file of their own (ADR 0032). */
  chatImages: { save(type: string, bytes: Uint8Array): Promise<string> };
  agentStarter: AgentStarting;
  /** Every other profile's projects, for New agent (ADR 0062). */
  profileProjects: ProfileProjectsReader;
  appUpdates: AppUpdates;
  /** Claims a pending request from the menu to open Settings. */
  settingsRequests: { take(): boolean };
  /** Shows the native folder picker and resolves with the chosen folder, or `null` when cancelled. */
  pickBoardFolder(): Promise<string | null>;
  openInObsidian(absolutePath: string): Promise<void>;
  /** Hands an http, https, mailto or obsidian link to the system, which opens it in its own app. */
  openExternal(url: string): Promise<void>;
}

/** One handler per invoke method. Each takes the raw arguments from the renderer and validates them. */
export type InvokeHandlers = {
  [Method in InvokeMethod]: (...args: unknown[]) => Promise<Awaited<ReturnType<MboardInvokeApi[Method]>>>;
};

const CANCELLED: FolderChoice = { kind: 'cancelled' };

function presentable<Result>(
  handler: (...args: unknown[]) => Promise<Result>,
): (...args: unknown[]) => Promise<Result> {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (isFileSystemError(error) || !(error instanceof Error)) console.error('An mboard command failed:', error);
      throw new Error(userFacingMessage(error));
    }
  };
}

function withoutArguments<Result>(run: () => Result | Promise<Result>): (...args: unknown[]) => Promise<Result> {
  return async (...args) => {
    expectArguments(args, 0);
    return run();
  };
}

function boardHandlers(dependencies: InvokeHandlerDependencies) {
  const { board } = dependencies;
  return {
    getSnapshot: withoutArguments(() => board.snapshot()),
    createTask: async (...args: unknown[]) => board.createTask(readNewTaskInput(expectArguments(args, 1)[0])),
    editTask: async (...args: unknown[]) => {
      const [id, edit] = expectArguments(args, 2);
      return board.editTask(readTaskId(id), readTaskEdit(edit));
    },
    addComment: async (...args: unknown[]) => {
      const [id, text] = expectArguments(args, 2);
      return board.addComment(readTaskId(id), readText(text, 'the comment'));
    },
    changeCommentDate: async (...args: unknown[]) => {
      const [id, comment, at] = expectArguments(args, 3);
      return board.changeCommentDate(readTaskId(id), readTaskComment(comment), readText(at, "the comment's new date"));
    },
    editComment: async (...args: unknown[]) => {
      const [id, comment, text] = expectArguments(args, 3);
      return board.editComment(readTaskId(id), readTaskComment(comment), readText(text, "the comment's new text"));
    },
    moveTask: async (...args: unknown[]) => {
      const [id, status, beforeId, comment] = expectArguments(args, 4);
      return board.moveTask(
        readTaskId(id),
        readStatus(status),
        readOptionalTaskId(beforeId),
        readOptionalText(comment, 'the comment'),
      );
    },
    archiveTask: async (...args: unknown[]) => board.archiveTask(readTaskId(expectArguments(args, 1)[0])),
    archiveAllDone: withoutArguments(() => board.archiveAllDone()),
    restoreTask: async (...args: unknown[]) => board.restoreTask(readTaskId(expectArguments(args, 1)[0])),
    revertTask: async (...args: unknown[]) => {
      const [id, toEntryIndex, expected] = expectArguments(args, 3);
      return board.revertTask(readTaskId(id), readEntryIndex(toEntryIndex), readRevertExpectation(expected));
    },
    deleteTask: async (...args: unknown[]) => board.deleteTask(readTaskId(expectArguments(args, 1)[0])),
    setProjectColour: async (...args: unknown[]) => {
      const [project, colour] = expectArguments(args, 2);
      await board.setProjectColour(readProjectName(project), readProjectColour(colour));
    },
    renameProject: async (...args: unknown[]) => {
      const [from, to] = expectArguments(args, 2);
      const project = readProjectName(from);
      const rename = await board.renameProject(project, readProjectName(to));
      const renamedFrom = normaliseProject(project) ?? project;
      await dependencies.agentStarter.renameProject(renamedFrom, rename.project).catch((error: unknown) => {
        console.error('mboard could not move the renamed project’s folder:', error);
      });
      return rename;
    },
    openProjectNote: async (...args: unknown[]) => {
      const notePath = await board.projectNotePath(readProjectName(expectArguments(args, 1)[0]));
      await dependencies.openInObsidian(notePath);
    },
    openInObsidian: async (...args: unknown[]) => {
      const absolutePath = board.absolutePath(readTaskId(expectArguments(args, 1)[0]));
      await dependencies.openInObsidian(absolutePath);
    },
  };
}

function setupHandlers({ setup, pickBoardFolder }: InvokeHandlerDependencies) {
  return {
    getAppState: withoutArguments(() => setup.getAppState()),
    chooseBoardFolder: withoutArguments(async () => {
      const folder = await pickBoardFolder();
      return folder === null ? CANCELLED : setup.choose(folder);
    }),
    confirmBoardFolder: async (...args: unknown[]) => setup.confirm(readFolderPath(expectArguments(args, 1)[0])),
    retryOpenBoard: withoutArguments(() => setup.retry()),
  };
}

function profileHandlers({ profiles }: InvokeHandlerDependencies) {
  return {
    getProfiles: withoutArguments(() => profiles.list()),
    switchProfile: async (...args: unknown[]) => profiles.switchTo(readProfileId(expectArguments(args, 1)[0])),
    createProfile: async (...args: unknown[]) => profiles.create(readProfileName(expectArguments(args, 1)[0])),
    renameProfile: async (...args: unknown[]) => {
      const [id, name] = expectArguments(args, 2);
      return profiles.rename(readProfileId(id), readProfileName(name));
    },
    deleteProfile: async (...args: unknown[]) => profiles.remove(readProfileId(expectArguments(args, 1)[0])),
  };
}

function platformHandlers({ platform }: InvokeHandlerDependencies) {
  return {
    getPreferences: withoutArguments(() => platform.preferences()),
    setOpenAtLogin: async (...args: unknown[]) =>
      platform.setOpenAtLogin(readBoolean(expectArguments(args, 1)[0], 'open at login')),
    getReminderBanner: withoutArguments(() => platform.reminderBanner()),
    dismissReminderBanner: withoutArguments(() => platform.dismissReminderBanner()),
  };
}

function settingsHandlers({ ageThresholds, agent, viewPreferences }: InvokeHandlerDependencies) {
  return {
    getViewPreferences: withoutArguments(() => viewPreferences.read()),
    setViewPreference: async (...args: unknown[]) => {
      const [key, value] = expectArguments(args, 2);
      await viewPreferences.set(readViewPreferenceKey(key), readViewPreferenceValue(value));
    },
    getAgeThresholds: withoutArguments(() => ageThresholds.get()),
    setAgeThresholds: async (...args: unknown[]) => ageThresholds.set(readAgeThresholds(expectArguments(args, 1)[0])),
    getAgentSettings: withoutArguments(() => agent.settings()),
    setAgentSettings: async (...args: unknown[]) => agent.saveSettings(readAgentSettings(expectArguments(args, 1)[0])),
    getAgentSystemPrompt: withoutArguments(() => agent.systemPrompt()),
    setAgentSystemPrompt: async (...args: unknown[]) =>
      agent.saveSystemPrompt(readAgentSystemPromptText(expectArguments(args, 1)[0])),
  };
}

function agentHandlers({ agent, agentPrompts }: InvokeHandlerDependencies) {
  return {
    openAgent: async (...args: unknown[]) => agent.open(readAgentPromptId(expectArguments(args, 1)[0])),
    getAgentPrompts: withoutArguments(() => agentPrompts.load()),
    createAgentPrompt: async (...args: unknown[]) =>
      agentPrompts.create(readAgentPromptDraft(expectArguments(args, 1)[0])),
    saveAgentPrompt: async (...args: unknown[]) => {
      const [id, draft] = expectArguments(args, 2);
      return agentPrompts.save(readAgentPromptId(id), readAgentPromptDraft(draft));
    },
    deleteAgentPrompt: async (...args: unknown[]) =>
      agentPrompts.remove(readAgentPromptId(expectArguments(args, 1)[0])),
    selectAgentPrompt: async (...args: unknown[]) =>
      agentPrompts.select(readAgentPromptId(expectArguments(args, 1)[0])),
  };
}

function agentSessionHandlers({ agentSessions }: InvokeHandlerDependencies) {
  return {
    watchAgentSessions: withoutArguments(() => agentSessions.watch()),
    unwatchAgentSessions: withoutArguments(() => agentSessions.unwatch()),
    stopAgentSession: async (...args: unknown[]) => {
      const [key, pid, force] = expectArguments(args, 3);
      await agentSessions.stop(readAgentSessionKey(key), readProcessId(pid), readBoolean(force, 'force'));
    },
  };
}

function agentStartHandlers({ agentStarter, profileProjects }: InvokeHandlerDependencies) {
  return {
    getAgentStartChoices: withoutArguments(() => agentStarter.choices()),
    getProfileProjects: withoutArguments(() => profileProjects.list()),
    pickAgentFolder: withoutArguments(() => agentStarter.pickFolder()),
    chooseAgentStartFolder: withoutArguments(() => agentStarter.chooseDefaultFolder()),
    clearAgentStartFolder: withoutArguments(() => agentStarter.clearDefaultFolder()),
    chooseProjectFolder: async (...args: unknown[]) => {
      const [project, profileId] = expectArguments(args, 2);
      return agentStarter.chooseProjectFolder(readProjectHomeName(project), readOptionalProfileId(profileId));
    },
    setProfileClaudeConfig: async (...args: unknown[]) =>
      agentStarter.setClaudeConfigDir(readConfigDir(expectArguments(args, 1)[0])),
    forgetProjectHome: async (...args: unknown[]) =>
      agentStarter.forgetProject(readProjectHomeName(expectArguments(args, 1)[0])),
    startAgent: async (...args: unknown[]) => agentStarter.start(readAgentStartRequest(expectArguments(args, 1)[0])),
  };
}

function agentChatHandlers({ agentChat, chatImages }: InvokeHandlerDependencies) {
  return {
    watchAgentChat: async (...args: unknown[]) => agentChat.watch(readAgentSessionKey(expectArguments(args, 1)[0])),
    unwatchAgentChat: withoutArguments(() => agentChat.unwatch()),
    sendAgentChat: async (...args: unknown[]) => {
      const [key, text] = expectArguments(args, 2);
      await agentChat.send(readAgentSessionKey(key), readChatText(text));
    },
    interruptAgentChat: async (...args: unknown[]) =>
      agentChat.interrupt(readAgentSessionKey(expectArguments(args, 1)[0])),
    answerAgentChat: async (...args: unknown[]) => {
      const [key, keys, shown] = expectArguments(args, 3);
      await agentChat.answer(readAgentSessionKey(key), readChatKeys(keys), readChatScreen(shown));
    },
    pressAgentTerminalKey: async (...args: unknown[]) => {
      const [key, terminalKey, shown] = expectArguments(args, 3);
      await agentChat.pressTerminalKey(readAgentSessionKey(key), readTerminalKey(terminalKey), readChatScreen(shown));
    },
    typeIntoAgentTerminal: async (...args: unknown[]) => {
      const [key, text, shown] = expectArguments(args, 3);
      await agentChat.typeIntoTerminal(readAgentSessionKey(key), readTerminalText(text), readChatScreen(shown));
    },
    commandAgentChat: async (...args: unknown[]) => {
      const [key, command] = expectArguments(args, 2);
      await agentChat.command(readAgentSessionKey(key), readChatCommand(command));
    },
    answerAgentQuestion: async (...args: unknown[]) => {
      const [key, answer] = expectArguments(args, 2);
      await agentChat.answerQuestion(readAgentSessionKey(key), readQuestionAnswerRequest(answer));
    },
    listAgentChatCommands: async (...args: unknown[]) =>
      agentChat.slashCommands(readAgentSessionKey(expectArguments(args, 1)[0])),
    setUpQuestionHook: withoutArguments(() => agentChat.setUpQuestionHook()),
    saveChatImage: async (...args: unknown[]) => {
      const [type, bytes] = expectArguments(args, 2);
      const image = readChatImage(type, bytes);
      return chatImages.save(image.type, image.bytes);
    },
  };
}

function appHandlers({ appUpdates, settingsRequests, openExternal }: InvokeHandlerDependencies) {
  return {
    openLink: async (...args: unknown[]) => openExternal(readOpenableLink(expectArguments(args, 1)[0])),
    getAppUpdateStatus: withoutArguments(() => appUpdates.status()),
    checkForAppUpdate: withoutArguments(() => appUpdates.check()),
    installAppUpdate: withoutArguments(() => appUpdates.install()),
    openAppUpdateReleasePage: withoutArguments(() => appUpdates.openReleasePage()),
    takeOpenSettingsRequest: withoutArguments(() => settingsRequests.take()),
  };
}

/**
 * Builds a handler for every invoke method in the contract. Every argument from the renderer is checked
 * against the contract's shapes before it reaches a service, and every failure rejects with a
 * user-presentable message.
 */
export function createInvokeHandlers(dependencies: InvokeHandlerDependencies): InvokeHandlers {
  const handlers: InvokeHandlers = {
    ...setupHandlers(dependencies),
    ...profileHandlers(dependencies),
    ...boardHandlers(dependencies),
    ...platformHandlers(dependencies),
    ...settingsHandlers(dependencies),
    ...agentHandlers(dependencies),
    ...agentSessionHandlers(dependencies),
    ...agentChatHandlers(dependencies),
    ...agentStartHandlers(dependencies),
    ...appHandlers(dependencies),
  };
  return allPresentable(handlers);
}

function allPresentable<Handlers extends Record<string, (...args: unknown[]) => Promise<unknown>>>(
  handlers: Handlers,
): Handlers {
  const entries = Object.entries(handlers).map(([method, handler]) => [method, presentable(handler)]);
  return Object.fromEntries(entries) as Handlers;
}
