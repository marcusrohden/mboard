import os from 'node:os';
import path from 'node:path';
import { app, dialog, session, shell } from 'electron';
import { agentProfilesOf } from '../domain';
import type { TaskId } from '../shared/contract';
import { OpenAgentLauncher } from './agent/agent-launcher';
import { loginShell } from './agent/login-shell';
import { ProfileAgentPromptStore } from './agent/profile-agent-prompt-store';
import { HandOverFiles } from './agent-chat/hand-over-files';
import { SystemPromptFiles } from './agent-chat/system-prompt-files';
import { ChatImages } from './agent-chat/chat-images';
import { createAgentSessions } from './agent-sessions';
import { registerAppSchemeAsPrivileged, serveRendererBundle } from './app-protocol';
import { createAppUpdateService } from './app-update';
import { FileBoardService } from './board/board-service';
import { createClock } from './clock';
import { createInvokeHandlers } from './ipc/invoke-handlers';
import { registerIpcHandlers } from './ipc/register-ipc-handlers';
import { bridgeRendererEvents } from './ipc/renderer-events';
import { readLaunchConfig, type LaunchConfig } from './launch-config';
import { obsidianOpenUrl } from './obsidian-link';
import { createPlatform } from './platform';
import type { BoardService } from './ports';
import { profileBoardFolderOwners } from './profiles/board-folder-owners';
import { trashProfileData } from './profiles/profile-data';
import { ProfileService } from './profiles/profile-service';
import { profileAgentStartSettings } from './profiles/profile-agent-start-settings';
import { ProfileBoardProjects } from './profiles/profile-board-projects';
import { FileProfileStore } from './profiles/profile-store';
import { resolveRendererSource, type RendererSource } from './renderer-source';
import { ActiveProfileSettings } from './settings/active-profile-settings';
import { StoredAgeThresholds } from './settings/age-thresholds-setting';
import { FileAppSettingsStore } from './settings/settings-store';
import { FileViewPreferencesStore } from './settings/view-preferences-store';
import { FileBoardSetupService } from './setup/board-setup-service';
import { MenuFolderChange } from './setup/menu-folder-change';
import { createTrash } from './trash/create-trash';
import { denyPermissionRequests, hardenWebContents } from './web-contents-security';
import { installAppMenu } from './window/app-menu';
import { MainWindowController } from './window/main-window-controller';
import { createNativeDialogs } from './window/native-dialogs';
import { SettingsRequests } from './window/settings-requests';

const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const RENDERER_BUNDLE_DIRECTORY = path.join(__dirname, '..', 'renderer', MAIN_WINDOW_VITE_NAME);

/**
 * Configures everything that must happen before Electron is ready, then starts the app once it is. The
 * single-instance lock is taken after the user-data override, because the lock lives in the user-data
 * folder.
 */
function bootstrap(): void {
  try {
    const launchConfig = readLaunchConfig(process.env);
    const rendererSource = resolveRendererSource(MAIN_WINDOW_VITE_DEV_SERVER_URL, RENDERER_BUNDLE_DIRECTORY);
    applyLaunchConfig(launchConfig);
    if (!app.requestSingleInstanceLock()) {
      app.quit();
      return;
    }
    registerAppSchemeAsPrivileged();
    app.on('web-contents-created', (_event, contents) => hardenWebContents(contents, rendererSource.trustedOrigin));
    app.on('window-all-closed', keepRunningWithoutWindows);
    app
      .whenReady()
      .then(() => startApp(launchConfig, rendererSource))
      .catch(exitWithStartupError);
  } catch (error) {
    exitWithStartupError(error);
  }
}

function applyLaunchConfig(config: LaunchConfig): void {
  if (config.userDataPath !== undefined) app.setPath('userData', config.userDataPath);
}

/**
 * The composition root: builds the clock, profiles, settings, saved prompts, board, setup, platform, agent launcher,
 * agent sessions and app updates, wires IPC, push events, the app menu and the window, then resolves the launch state before
 * showing the window. The profiles are read first, so the board an earlier mboard kept becomes the first profile
 * before anything else runs (ADR 0019); when they can't be read or saved, mboard doesn't start, and nothing is
 * written.
 */
async function startApp(launchConfig: LaunchConfig, rendererSource: RendererSource): Promise<void> {
  denyPermissionRequests(session.defaultSession);
  if (rendererSource.kind === 'bundle') serveRendererBundle(rendererSource.bundleDirectory);

  const userDataPath = app.getPath('userData');
  const clock = createClock(launchConfig);
  const trash = createTrash(launchConfig);
  const appSettings = new FileAppSettingsStore(userDataPath);
  const profileStore = new FileProfileStore({
    userDataPath,
    clock,
    legacyBoardSettings: () => appSettings.legacyBoardSettings(),
  });
  await profileStore.load();
  const settings = new ActiveProfileSettings(appSettings, profileStore);
  const agentPrompts = new ProfileAgentPromptStore({
    userDataPath,
    clock,
    profiles: profileStore,
    legacyPrompt: () => appSettings.legacyAgentPrompt(),
  });
  await startAgentPrompts(agentPrompts);
  const ageThresholds = new StoredAgeThresholds(settings);
  const board = new FileBoardService({ clock, trash });
  const platform = createPlatform({
    userDataPath,
    launchConfig,
    legacyRemindersBoard: async () => (await appSettings.legacyBoardSettings()).boardPath,
  });
  const appUpdates = createAppUpdateService({ clock, launchConfig });
  const setup = new FileBoardSetupService({
    settings,
    board,
    boardFolderOwners: profileBoardFolderOwners(profileStore),
    launchBoardPath: launchConfig.boardPath,
    onFirstSetup: async () => platform.setOpenAtLogin((await settings.read()).openAtLogin),
  });
  const personShell = loginShell(process.env['SHELL'], os.userInfo().shell);
  const systemPrompts = new SystemPromptFiles({
    folder: path.join(userDataPath, 'system-prompts'),
    currentPrompt: async () => (await appSettings.read()).agentSystemPrompt ?? null,
  });
  const {
    sessions: agentSessions,
    chat: agentChat,
    starter: agentStarter,
  } = createAgentSessions({
    launchConfig,
    clock,
    home: os.homedir(),
    shell: personShell,
    claudeConfigDirEnv: process.env['CLAUDE_CONFIG_DIR'],
    askedQuestionsFolder: path.join(userDataPath, 'asked-questions'),
    systemPrompts,
    handOvers: new HandOverFiles({
      folder: path.join(userDataPath, 'open-agent-prompts'),
      now: () => clock.now().getTime(),
    }),
    pickAgentFolder: () => dialogs.pickAgentFolder(),
    agentProfiles: async () => agentProfilesOf(await profileStore.load()),
    agentStartSettings: profileAgentStartSettings(profileStore),
  });
  const agent = new OpenAgentLauncher({
    settings,
    prompts: agentPrompts,
    board,
    boardPath: async () => {
      const state = await setup.getAppState();
      return state.kind === 'ready' ? state.boardPath : null;
    },
    starter: agentStarter,
    clock,
  });
  const profiles = new ProfileService({
    store: profileStore,
    setup,
    followActiveProfile: async () => {
      platform.dismissReminderBanner();
      await ageThresholds.load();
      await agent.reloadSettings();
    },
    removeProfileData: async (id) => {
      agentPrompts.forget(id);
      await trashProfileData(userDataPath, id, trash);
    },
  });
  const windows = new MainWindowController({
    rendererSource,
    preloadPath: PRELOAD_PATH,
    settings,
    onFocus: () => rescanInBackground(board),
  });
  const dialogs = createNativeDialogs(() => windows.current());
  const folderChange = new MenuFolderChange(setup, dialogs, () => windows.show());
  const showWindow = (taskId?: TaskId): void => {
    windows.show(taskId).catch((error: unknown) => console.error('mboard could not show its window:', error));
  };
  const changeBoardFolder = (): void => void folderChange.run();
  const settingsRequests = new SettingsRequests(
    () => windows.show(),
    () => windows.send('openSettings', undefined),
  );
  const openSettings = (): void => {
    settingsRequests.open().catch((error: unknown) => console.error('mboard could not open Settings:', error));
  };

  registerIpcHandlers(
    rendererSource.trustedOrigin,
    createInvokeHandlers({
      setup,
      profiles,
      board,
      platform,
      ageThresholds,
      viewPreferences: new FileViewPreferencesStore(userDataPath),
      agent,
      agentPrompts,
      agentSessions,
      agentChat,
      chatImages: new ChatImages({ folder: path.join(app.getPath('temp'), 'mboard-chat-images') }),
      agentStarter,
      profileProjects: new ProfileBoardProjects({ store: profileStore }),
      appUpdates,
      settingsRequests,
      pickBoardFolder: () => dialogs.pickBoardFolder(),
      openInObsidian: (absolutePath) => shell.openExternal(obsidianOpenUrl(absolutePath)),
      openExternal: (url) => shell.openExternal(url),
    }),
  );
  setup.onStateChange(() => {
    profiles.refresh().catch((error: unknown) => console.error('mboard could not read its profiles:', error));
  });
  const stopRendererEvents = bridgeRendererEvents(
    { board, setup, profiles, platform, ageThresholds, agent, agentStarter, appUpdates, agentSessions, agentChat },
    windows.send,
  );
  installAppMenu({
    openSettings,
    changeBoardFolder,
    pressShortcut: (shortcut) => windows.send('menuShortcut', shortcut),
  });
  handleAppLifecycle(windows, showWindow, () => {
    stopRendererEvents();
    agentSessions.close();
    agentChat.close();
    platform.stop();
    appUpdates.stop();
    void board.close();
  });

  await ageThresholds.load();
  await setup.start();
  platform.start({
    board,
    settings,
    clock,
    showWindow,
    chooseFolder: changeBoardFolder,
    openSettings,
    quit: () => app.quit(),
  });
  appUpdates.start();
  await windows.show();
}

/**
 * Reads the active profile's saved prompts at launch, so a first launch after the prompts got a file of their own
 * starts them with the prompt Settings kept (ADR 0014). A failure only means the Open agent dialog says so later,
 * so it never stops mboard starting.
 */
async function startAgentPrompts(agentPrompts: ProfileAgentPromptStore): Promise<void> {
  try {
    await agentPrompts.load();
  } catch (error) {
    console.error('mboard could not start its saved prompts:', error);
  }
}

/**
 * A second launch or a Dock click shows the window. Quitting (Cmd+Q, the menu's Quit or `quit()`) first
 * lets the window really close and finishes saving its bounds, then stops the platform and the board.
 */
function handleAppLifecycle(windows: MainWindowController, showWindow: () => void, onQuit: () => void): void {
  app.on('second-instance', () => showWindow());
  app.on('activate', () => showWindow());
  app.on('before-quit', (event) => {
    windows.markQuitting();
    if (!windows.hasUnsavedBounds()) return;
    event.preventDefault();
    void windows.saveBoundsNow().finally(() => app.quit());
  });
  app.once('will-quit', onQuit);
}

function rescanInBackground(board: BoardService): void {
  board.rescan().catch((error: unknown) => console.error('mboard could not rescan the board:', error));
}

/**
 * Follows the macOS convention for a menu-bar app: it stays running after its last window closes, until the
 * user quits.
 */
function keepRunningWithoutWindows(): void {}

function exitWithStartupError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error('mboard could not start:', error);
  dialog.showErrorBox('mboard could not start', message);
  app.exit(1);
}

bootstrap();
