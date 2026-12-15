import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  EMPTY_FILTER,
  agentsWaitingOnYou,
  canStartAgentFor,
  columnTasks,
  describeColumns,
  filterArchivedTasks,
  isFilterActive,
  projectSuggestions,
  type FilterCriteria,
  type TaskId,
} from '../../domain';
import { AgentPromptsDialog } from '../agent/AgentPromptsDialog';
import { NewAgentDialog } from '../agent-chat/NewAgentDialog';
import { StartingAgentsProvider } from '../agent-chat/starting-agents';
import { useStartAgentOnTask } from '../agent-chat/use-start-agent-on-task';
import { AgentsView, type ChatRequest } from '../agent-sessions/AgentsView';
import { useAgentSessions } from '../agent-sessions/use-agent-sessions';
import { ArchivedView } from '../archived/ArchivedView';
import { Board } from '../board/Board';
import { useAddCommentPrompt } from '../comments/use-add-comment-prompt';
import { useDeleteTaskPrompt } from '../delete-task/use-delete-task-prompt';
import { TaskDrawer } from '../drawer/TaskDrawer';
import { Header } from '../header/Header';
import { buildColumnViews } from '../lib/board-view';
import { filterReducer } from '../lib/filters';
import { getMboardApi } from '../mboard-api';
import { useMoveCommentPrompt } from '../move-comment/use-move-comment-prompt';
import { ReminderBanner } from '../notices/ReminderBanner';
import { useToasts } from '../notices/ToastProvider';
import { UnreadableNotice } from '../notices/UnreadableNotice';
import { useProfileSwitchBlock } from '../profiles/ProfilesProvider';
import { useProfileShortcuts } from '../profiles/use-profile-shortcuts';
import { EditProjectDialog } from '../projects/EditProjectDialog';
import { taskCount } from '../projects/project-impact';
import { useSettingsDialog } from '../settings/SettingsProvider';
import { useAgeThresholds } from '../state/age-thresholds';
import { useBoardLayout } from '../state/use-board-layout';
import { ProjectColoursProvider } from '../state/project-colours';
import { useBoardData } from '../state/use-board-data';
import { useLoadedAndPushed } from '../state/use-loaded-and-pushed';
import { useTaskCommands } from '../state/use-task-commands';
import { useTaskSelection } from '../state/use-task-selection';
import { useTaskShortcuts } from '../state/use-task-shortcuts';
import { useShortcut } from '../shortcuts/shortcuts';
import { NewTaskDialog } from '../task-dialog/NewTaskDialog';
import type { ProjectRename } from '../../shared/contract';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import styles from './BoardScreen.module.css';

/** What fills the screen under the header: the board, the archived tasks or the agent sessions. */
type ScreenView = 'board' | 'archived' | 'agents';

/** Why profiles can't be switched while a task is open: its unsaved edits belong to this board. */
const PROFILE_SWITCH_BLOCKED_BY_TASK = 'Close the task to switch profile.';
/** Why profiles can't be switched while the Open agent dialog is open: its unsaved prompt belongs to this profile. */
const PROFILE_SWITCH_BLOCKED_BY_AGENT = 'Close the Open agent dialog to switch profile.';
/** Why profiles can't be switched while an agent starts on a task: its task and settings are this profile's. */
const PROFILE_SWITCH_BLOCKED_BY_STARTING_AGENT = 'Wait for the agent to start to switch profile.';
/** Why profiles can't be switched while the New agent dialog is open: its folder and task are this profile's. */
const PROFILE_SWITCH_BLOCKED_BY_NEW_AGENT = 'Close the New agent dialog to switch profile.';

/** The New agent dialog while it is open: for a task, or for an agent on its own. */
interface NewAgentRequest {
  taskId: TaskId | null;
}

function archivedCriteria(criteria: FilterCriteria): FilterCriteria {
  return { ...EMPTY_FILTER, query: criteria.query, projects: criteria.projects };
}

function renamedMessage(from: string, rename: ProjectRename): string {
  return `Renamed ${from} to ${rename.project} on ${taskCount(rename.renamed)}.`;
}

/**
 * The board screen: header, notices, the board, the archived view or the Agents view, the task detail drawer and the New task,
 * comment, Edit project, Delete task, Archive all and Open agent dialogs, all sharing the board's project colours.
 * Search and filters live here, in memory, and reset on launch and on a switch of profile; renaming a project
 * carries it over in the filter. The board layout is remembered across both. Profiles can be switched only while
 * no task and no Open agent dialog is open.
 */
export function BoardScreen({ boardName }: { boardName: string }) {
  const { snapshot, banner, preferences, dismissBanner } = useBoardData();
  const [criteria, dispatch] = useReducer(filterReducer, EMPTY_FILTER);
  const [view, setView] = useState<ScreenView>('board');
  const isArchivedView = view === 'archived';
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [isConfirmingArchiveAll, setIsConfirmingArchiveAll] = useState(false);
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [isAgentDialogOpen, setIsAgentDialogOpen] = useState(false);
  const [newAgent, setNewAgent] = useState<NewAgentRequest | null>(null);
  const [chatRequest, setChatRequest] = useState<ChatRequest | null>(null);
  const agentSessions = useAgentSessions();
  const boardLayout = useBoardLayout();
  const notify = useToasts();
  const searchRef = useRef<HTMLInputElement>(null);
  const settings = useSettingsDialog();
  const api = getMboardApi();
  const agentSettings = useLoadedAndPushed(api.getAgentSettings, api.onAgentSettings);

  const selection = useTaskSelection(snapshot);
  const tasks = useMemo(() => snapshot?.tasks ?? [], [snapshot]);
  const movePrompt = useMoveCommentPrompt();
  const commands = useTaskCommands(tasks, selection, movePrompt.ask);
  const commentPrompt = useAddCommentPrompt(tasks, commands.addComment);
  const deletePrompt = useDeleteTaskPrompt(tasks, commands.remove);
  const { open: openTask } = selection;

  useEffect(() => getMboardApi().onOpenTask(openTask), [openTask]);

  useShortcut('focusSearch', () => {
    searchRef.current?.focus();
    searchRef.current?.select();
  });
  useTaskShortcuts(selection.selectedTask, tasks, commands, commentPrompt.open, deletePrompt.open, (taskId) =>
    startAgentOnTask(taskId),
  );
  useProfileSwitchBlock(selection.selectedTask === null ? null : PROFILE_SWITCH_BLOCKED_BY_TASK);
  useProfileSwitchBlock(isAgentDialogOpen ? PROFILE_SWITCH_BLOCKED_BY_AGENT : null);
  useProfileSwitchBlock(newAgent !== null ? PROFILE_SWITCH_BLOCKED_BY_NEW_AGENT : null);
  useProfileShortcuts();

  const today = snapshot?.today ?? '';
  const thresholds = useAgeThresholds();
  const views = useMemo(
    () => buildColumnViews(tasks, criteria, today, thresholds),
    [tasks, criteria, today, thresholds],
  );
  const suggestions = useMemo(() => projectSuggestions(tasks), [tasks]);
  const projectOptions = useMemo(
    () => [
      ...new Set([...suggestions, ...[...criteria.projects].filter((project): project is string => project !== null)]),
    ],
    [suggestions, criteria.projects],
  );
  const archivedTasks = useMemo(() => tasks.filter((task) => task.isArchived), [tasks]);
  const shownArchived = useMemo(
    () => filterArchivedTasks(archivedTasks, archivedCriteria(criteria)),
    [archivedTasks, criteria],
  );
  const activeCriteria = isArchivedView ? archivedCriteria(criteria) : criteria;
  const doneCount = columnTasks(tasks, 'Done').length;
  const waitingAgents = useMemo(() => agentsWaitingOnYou(agentSessions?.sessions ?? []), [agentSessions]);
  const newAgentTask = newAgent?.taskId == null ? null : (tasks.find((task) => task.id === newAgent.taskId) ?? null);

  function openNewAgent(): void {
    setNewAgent({ taskId: null });
  }

  const latestTasks = useRef(tasks);
  latestTasks.current = tasks;

  /**
   * Once the new agent has its first message: its task, if any, as it is now, moves to In progress while still being
   * worked on, the person is told what they need to know, and the chat opens on it in the Agents view when mboard knows
   * its session.
   */
  const agentStarted = useCallback(
    (taskId: TaskId | null, key: string | null, notice: string | null): void => {
      if (notice !== null) notify(notice);
      const task = taskId === null ? undefined : latestTasks.current.find((candidate) => candidate.id === taskId);
      if (task !== undefined && task.status !== 'In progress' && canStartAgentFor(task)) {
        void commands.moveToTopOf(task.id, 'In progress');
      }
      if (key === null) return;
      setView('agents');
      setChatRequest((current) => ({ key, sequence: (current?.sequence ?? 0) + 1 }));
    },
    [notify, commands],
  );
  const openNewAgentFor = useCallback((taskId: TaskId) => setNewAgent({ taskId }), []);
  const taskAgents = useStartAgentOnTask({
    projects: suggestions,
    onNeedsDialog: openNewAgentFor,
    onStarted: agentStarted,
  });
  useProfileSwitchBlock(taskAgents.startingTaskIds.size > 0 ? PROFILE_SWITCH_BLOCKED_BY_STARTING_AGENT : null);

  /**
   * Starts a new agent session on a task still being worked on, from its card, ⇧⌘J or the Agents view's tasks: straight
   * away where its project's place is known, else through New agent (ADR 0057).
   */
  function startAgentOnTask(taskId: TaskId): void {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined || !canStartAgentFor(task)) return;
    void taskAgents.start(task);
  }
  const agentColumns = agentSettings === null ? null : describeColumns(agentSettings.columns);

  function dismissReminders(): void {
    dismissBanner();
    void getMboardApi().dismissReminderBanner();
  }

  async function archiveAll(): Promise<void> {
    setIsConfirmingArchiveAll(false);
    await commands.archiveAllDone();
  }

  function projectRenamed(from: string, rename: ProjectRename): void {
    dispatch({ type: 'renameProject', from, to: rename.project });
    notify(renamedMessage(from, rename));
  }

  if (snapshot === null)
    return (
      <p role="status" className={styles.loading}>
        Loading…
      </p>
    );

  return (
    <ProjectColoursProvider colours={snapshot.projectColours}>
      <StartingAgentsProvider value={taskAgents.startingTaskIds}>
        <div className={styles.screen}>
          <Header
            boardName={boardName}
            criteria={criteria}
            projects={projectOptions}
            isArchivedView={isArchivedView}
            isAgentsView={view === 'agents'}
            waitingAgents={waitingAgents}
            isFilterActive={isFilterActive(activeCriteria)}
            boardLayout={boardLayout.layout}
            agentColumns={agentColumns}
            searchRef={searchRef}
            dispatch={dispatch}
            onToggleArchived={() => setView((current) => (current === 'archived' ? 'board' : 'archived'))}
            onToggleAgents={() => setView((current) => (current === 'agents' ? 'board' : 'agents'))}
            onOpenAgent={() => setIsAgentDialogOpen(true)}
            onNewTask={() => setIsNewTaskOpen(true)}
            onToggleBoardLayout={boardLayout.toggleLayout}
            onOpenSettings={settings.open}
            onEditProject={setEditingProject}
          />
          <UnreadableNotice files={snapshot.unreadable} />
          <ReminderBanner
            items={banner}
            notificationsUnavailable={preferences?.notificationsAvailable === false}
            onOpenTask={openTask}
            onDismiss={dismissReminders}
          />
          <div className={styles.workspace}>
            {selection.selectedTask !== null && (
              <TaskDrawer
                task={selection.selectedTask}
                today={snapshot.today}
                projectSuggestions={suggestions}
                commands={commands}
                onClose={selection.close}
              />
            )}
            <main className={styles.main}>
              {view === 'agents' ? (
                <AgentsView
                  snapshot={agentSessions}
                  tasks={tasks}
                  today={snapshot.today}
                  onOpenTask={openTask}
                  onNewAgent={openNewAgent}
                  onStartAgentOnTask={startAgentOnTask}
                  chatRequest={chatRequest}
                  isTaskOpen={selection.selectedTask !== null}
                />
              ) : isArchivedView ? (
                <ArchivedView tasks={shownArchived} hasArchivedTasks={archivedTasks.length > 0} onOpen={openTask} />
              ) : (
                <Board
                  views={views}
                  isFiltered={isFilterActive(criteria)}
                  today={snapshot.today}
                  layout={boardLayout.layout}
                  shownColumn={boardLayout.shownColumn}
                  onShowColumn={boardLayout.showColumn}
                  onOpen={openTask}
                  onArchive={(id) => void commands.archive(id)}
                  onComplete={(id) => void commands.moveToTopOf(id, 'Done')}
                  onComment={commentPrompt.open}
                  onDelete={deletePrompt.open}
                  onStartAgent={startAgentOnTask}
                  onArchiveAll={() => setIsConfirmingArchiveAll(true)}
                  onMove={commands.drop}
                  onNewTask={() => setIsNewTaskOpen(true)}
                />
              )}
            </main>
          </div>
          {isNewTaskOpen && (
            <NewTaskDialog
              today={snapshot.today}
              projectSuggestions={suggestions}
              onCreate={commands.create}
              onSetProjectColour={commands.setProjectColour}
              onClose={() => setIsNewTaskOpen(false)}
            />
          )}
          {editingProject !== null && (
            <EditProjectDialog
              project={editingProject}
              tasks={tasks}
              onRename={commands.renameProject}
              onSetColour={commands.setProjectColour}
              onOpenNote={commands.openProjectNote}
              onRenamed={projectRenamed}
              onClose={() => setEditingProject(null)}
            />
          )}
          {isAgentDialogOpen && (
            <AgentPromptsDialog
              tasks={tasks}
              agentColumns={agentSettings?.columns ?? null}
              projects={suggestions}
              today={snapshot.today}
              onStarted={(key, notice) => {
                setIsAgentDialogOpen(false);
                agentStarted(null, key, notice);
              }}
              onClose={() => setIsAgentDialogOpen(false)}
            />
          )}
          {newAgent !== null && (newAgent.taskId === null || newAgentTask !== null) && (
            <NewAgentDialog
              key={newAgent.taskId ?? 'agent'}
              task={newAgentTask}
              projects={suggestions}
              onStarted={(key, notice) => {
                setNewAgent(null);
                agentStarted(newAgentTask?.id ?? null, key, notice);
              }}
              onClose={() => setNewAgent(null)}
            />
          )}
          {movePrompt.dialog}
          {commentPrompt.dialog}
          {deletePrompt.dialog}
          {isConfirmingArchiveAll && (
            <ConfirmDialog
              title="Archive all done tasks?"
              message={`${doneCount === 1 ? 'The 1 task' : `All ${doneCount} tasks`} in Done will move to the archive.`}
              confirmLabel="Archive all"
              onConfirm={() => void archiveAll()}
              onCancel={() => setIsConfirmingArchiveAll(false)}
            />
          )}
        </div>
      </StartingAgentsProvider>
    </ProjectColoursProvider>
  );
}
