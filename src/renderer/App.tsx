import type { AppState } from '../shared/contract';
import styles from './App.module.css';
import { AgentChatNotices } from './agent-chat/use-agent-chat';
import { AppUpdateNotice } from './app-update/AppUpdateNotice';
import { AppUpdateProvider } from './app-update/AppUpdateProvider';
import { ToastProvider } from './notices/ToastProvider';
import { ProfilesProvider, useProfiles } from './profiles/ProfilesProvider';
import { BoardScreen } from './screens/BoardScreen';
import { SetupScreen } from './screens/SetupScreen';
import { UnavailableScreen } from './screens/UnavailableScreen';
import screenStyles from './screens/Screens.module.css';
import { SettingsProvider } from './settings/SettingsProvider';
import { AgeThresholdsProvider } from './state/age-thresholds';
import { ShortcutProvider } from './shortcuts/shortcuts';
import { useAppState, type AppStateLoad } from './state/use-app-state';
import { ViewPreferencesGate } from './view-preferences/ViewPreferencesGate';

interface AppRoutesProps {
  load: AppStateLoad;
  applyState: (state: AppState) => void;
}

function AppRoutes({ load, applyState }: AppRoutesProps) {
  const { isSwitching } = useProfiles();
  if (isSwitching) {
    return (
      <p role="status" className={screenStyles.status}>
        Switching profile…
      </p>
    );
  }
  if (load.status === 'loading') {
    return (
      <p role="status" className={screenStyles.status}>
        Loading…
      </p>
    );
  }
  if (load.status === 'failed') {
    return (
      <main className={screenStyles.screen}>
        <h1 className={screenStyles.heading}>Something went wrong</h1>
        <p role="alert" className={screenStyles.error}>
          {load.message}
        </p>
      </main>
    );
  }
  const { state } = load;
  switch (state.kind) {
    case 'needsSetup':
      return <SetupScreen onState={applyState} />;
    case 'unavailable':
      return <UnavailableScreen path={state.path} reason={state.reason} onState={applyState} />;
    case 'ready':
      return <BoardScreen key={state.boardPath} boardName={state.boardName} />;
  }
}

function AppShell() {
  const { load, applyState } = useAppState();
  return (
    <AppUpdateProvider>
      <AgeThresholdsProvider>
        <ProfilesProvider>
          <SettingsProvider appState={load.status === 'loaded' ? load.state : null} onAppState={applyState}>
            <div className={styles.app}>
              <AppUpdateNotice />
              <AgentChatNotices />
              <div className={styles.content}>
                <AppRoutes load={load} applyState={applyState} />
              </div>
            </div>
          </SettingsProvider>
        </ProfilesProvider>
      </AgeThresholdsProvider>
    </AppUpdateProvider>
  );
}

/**
 * The application root: shows the setup screen, the "Can't open your board" screen or the board,
 * following the app state from the main process. While a switch of profile runs, none of them shows, so nothing
 * can reach the board being left once the next one starts opening. Each board folder gets a board screen of its
 * own, so a switch of profile starts from a fresh view. Settings, the profiles, the new version notice and the
 * Command shortcuts work on every screen. Nothing shows until the views' preferences are loaded (ADR 0050).
 */
export function App() {
  return (
    <ShortcutProvider>
      <ToastProvider>
        <ViewPreferencesGate>
          <AppShell />
        </ViewPreferencesGate>
      </ToastProvider>
    </ShortcutProvider>
  );
}
