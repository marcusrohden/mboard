import type { ReactNode, Ref } from 'react';
import type { FilterCriteria } from '../../domain';
import type { FilterAction } from '../lib/filters';
import { ProfileMenu } from '../profiles/ProfileMenu';
import { formatShortcut } from '../shortcuts/keymap';
import { ShortcutHint, shortcutAttributes } from '../shortcuts/shortcuts';
import type { BoardLayout } from '../state/use-board-layout';
import { Button } from '../ui/Button';
import { AllColumnsIcon, SingleColumnIcon } from './ColumnViewIcons';
import { FilterControls } from './FilterControls';
import styles from './Header.module.css';
import { SettingsIcon } from './SettingsIcon';

interface HeaderProps {
  boardName: string;
  criteria: FilterCriteria;
  projects: readonly string[];
  isArchivedView: boolean;
  isAgentsView: boolean;
  /** How many agent sessions are waiting on the person, which a dot on Agents flags. */
  waitingAgents: number;
  isFilterActive: boolean;
  boardLayout: BoardLayout;
  /** The agent's columns as a phrase, such as `In progress and Done`, or `null` while they load. */
  agentColumns: string | null;
  searchRef: Ref<HTMLInputElement>;
  dispatch: (action: FilterAction) => void;
  onToggleArchived: () => void;
  onToggleAgents: () => void;
  onOpenAgent: () => void;
  onNewTask: () => void;
  onToggleBoardLayout: () => void;
  onOpenSettings: () => void;
  onEditProject: (project: string) => void;
}

const LAYOUT_TOGGLE = {
  allColumns: { label: 'Show one column', icon: <SingleColumnIcon /> },
  singleColumn: { label: 'Show all columns', icon: <AllColumnsIcon /> },
} as const satisfies Record<BoardLayout, { label: string; icon: ReactNode }>;

/**
 * The board header: the active profile's name, which opens the list of profiles, search, filters, Clear, the
 * Archived and Agents toggles (Agents with a dot while an agent waits on the person), Open agent, New task, the board layout toggle and the Settings gear, each showing its
 * Command shortcut. Open agent opens the dialog where a saved prompt is chosen, edited and started, so it works even
 * while the agent's columns are empty. The layout toggle shows the layout it switches to, and is off in the archived
 * and Agents views, which have no columns. The Agents view shows sessions, not tasks, so search and filters hide there.
 */
export function Header({
  boardName,
  criteria,
  projects,
  isArchivedView,
  isAgentsView,
  waitingAgents,
  isFilterActive,
  boardLayout,
  agentColumns,
  searchRef,
  dispatch,
  onToggleArchived,
  onToggleAgents,
  onOpenAgent,
  onNewTask,
  onToggleBoardLayout,
  onOpenSettings,
  onEditProject,
}: HeaderProps) {
  const layoutToggle = LAYOUT_TOGGLE[boardLayout];
  return (
    <header className={styles.header}>
      <h1 className={styles.name}>
        <ProfileMenu fallbackName={boardName} />
      </h1>
      {!isAgentsView && (
        <>
          <span className={styles.searchBox}>
            <input
              ref={searchRef}
              type="search"
              aria-label="Search tasks"
              placeholder="Search tasks"
              className={styles.search}
              value={criteria.query}
              {...shortcutAttributes('focusSearch')}
              onChange={(event) => dispatch({ type: 'setQuery', query: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') event.currentTarget.blur();
              }}
            />
            <ShortcutHint id="focusSearch" className={styles.searchHint} />
          </span>
          <FilterControls
            criteria={criteria}
            projects={projects}
            showBoardOnlyFilters={!isArchivedView}
            dispatch={dispatch}
            onEditProject={onEditProject}
          />
          {isFilterActive && (
            <Button variant="quiet" shortcut="clearFilters" onClick={() => dispatch({ type: 'clear' })}>
              Clear
            </Button>
          )}
        </>
      )}
      <div className={styles.actions}>
        <Button aria-pressed={isArchivedView} shortcut="toggleArchived" onClick={onToggleArchived}>
          Archived
        </Button>
        <Button
          aria-pressed={isAgentsView}
          title="Show the Claude Code sessions running on this Mac"
          shortcut="toggleAgents"
          onClick={onToggleAgents}
        >
          Agents
          {waitingAgents > 0 && (
            <>
              <span className={styles.pendingDot} aria-hidden="true" />
              <span className="visually-hidden">{`, ${waitingAgents} waiting on you`}</span>
            </>
          )}
        </Button>
        <Button
          title={`Choose a prompt and open your agent with the tasks in ${agentColumns ?? 'its columns'}`}
          shortcut="openAgent"
          onClick={onOpenAgent}
        >
          Open agent
        </Button>
        <Button variant="primary" shortcut="newTask" onClick={onNewTask}>
          New task
        </Button>
        <Button
          variant="quiet"
          className={styles.iconButton}
          aria-label={layoutToggle.label}
          title={`${layoutToggle.label} (${formatShortcut('toggleBoardLayout')})`}
          shortcut="toggleBoardLayout"
          disabled={isArchivedView || isAgentsView}
          onClick={onToggleBoardLayout}
        >
          {layoutToggle.icon}
        </Button>
        <Button
          variant="quiet"
          className={styles.iconButton}
          aria-label="Settings"
          title="Settings (⌘,)"
          shortcutHint="settings"
          onClick={onOpenSettings}
        >
          <SettingsIcon />
        </Button>
      </div>
    </header>
  );
}
