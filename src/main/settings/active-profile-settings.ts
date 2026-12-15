import { activeProfile, type BoardSettings } from '../../domain';
import type { AppSettings, AppSettingsStore, ProfileStore, Settings, SettingsStore } from '../ports';

function boardPatch({ boardPath, ageThresholds, agent, agentStart }: Partial<Settings>): Partial<BoardSettings> {
  return {
    ...(boardPath !== undefined && { boardPath }),
    ...(ageThresholds !== undefined && { ageThresholds }),
    ...(agent !== undefined && { agent }),
    ...(agentStart !== undefined && { agentStart }),
  };
}

function appPatch({ openAtLogin, windowBounds, agentSystemPrompt }: Partial<Settings>): Partial<AppSettings> {
  return {
    ...(openAtLogin !== undefined && { openAtLogin }),
    ...(windowBounds !== undefined && { windowBounds }),
    ...(agentSystemPrompt !== undefined && { agentSystemPrompt }),
  };
}

function isEmpty(patch: object): boolean {
  return Object.keys(patch).length === 0;
}

/**
 * The settings as the rest of main sees them (ADR 0019): the active profile's board folder, age colours, agent
 * and agent start settings from `profiles.json`, with open at login, the window bounds and the agents' system prompt
 * from `settings.json`. An update writes
 * each setting to the file it belongs to.
 */
export class ActiveProfileSettings implements SettingsStore {
  constructor(
    private readonly app: AppSettingsStore,
    private readonly profiles: Pick<ProfileStore, 'load' | 'updateActive'>,
  ) {}

  async read(): Promise<Settings> {
    const [app, library] = await Promise.all([this.app.read(), this.profiles.load()]);
    const { boardPath, ageThresholds, agent, agentStart } = activeProfile(library);
    return { ...app, boardPath, ageThresholds, agent, agentStart };
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    const board = boardPatch(patch);
    const app = appPatch(patch);
    if (!isEmpty(board)) await this.profiles.updateActive(board);
    if (!isEmpty(app)) await this.app.update(app);
    return this.read();
  }
}
