import {
  AGENT_PROMPT_MAX_LENGTH,
  CHAT_COMMANDS,
  CHAT_KEYS,
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_PICKABLE_OPTIONS,
  MAX_QUESTION_ANSWER_LENGTH,
  MAX_REVIEWED_ANSWERS,
  MAX_REVIEWED_ANSWER_LENGTH,
  isChatImageType,
  isViewPreferenceKey,
  isProjectHomeName,
  isWorkspaceId,
  MAX_ORCHESTRATED_AGENTS,
  MAX_ORCHESTRATOR_REQUEST_LENGTH,
  MAX_WORKSPACES,
  MAX_WORKSPACE_NAME_LENGTH,
  isViewPreferenceValue,
  MAX_VIEW_PREFERENCE_LENGTH,
  VIEW_PREFERENCE_KEYS,
  hasControlCharacters,
  AGENT_PROMPT_NAME_MAX_LENGTH,
  AGENT_TERMINALS,
  COLUMNS,
  PROFILE_NAME_MAX_LENGTH,
  PROJECT_COLOURS,
  ageThresholdsProblem,
  agentSettingsProblem,
  isAgentPromptId,
  isAgentTerminal,
  isOpenableLink,
  isProfileId,
  isProjectColour,
  isStatus,
} from '../../domain';
import type {
  AgentWorkspaceDraft,
  PlacedAgent,
  ViewPreferenceKey,
  AgeThresholds,
  AgentPromptDraft,
  AgentStartRequest,
  AgentPromptId,
  AgentSettings,
  ChatCommand,
  ChatKey,
  LocalDate,
  QuestionAnswerRequest,
  QuestionChoice,
  NewTaskInput,
  ProfileId,
  ProjectColour,
  RevertExpectation,
  Status,
  TaskComment,
  TaskEdit,
  TaskId,
} from '../../shared/contract';

type PlainObject = Record<string, unknown>;

const NEW_TASK_KEYS = ['description', 'due', 'project', 'status', 'title'] as const;
const TASK_EDIT_KEYS = ['field', 'value'] as const;
const REVERT_EXPECTATION_KEYS = ['at', 'historyLength', 'text'] as const;
const TASK_COMMENT_KEYS = ['at', 'text'] as const;
const EDITED_TASK_COMMENT_KEYS = ['at', 'edited', 'text'] as const;
const AGE_THRESHOLD_KEYS = ['nudgeFrom', 'staleFrom', 'stallingFrom'] as const;
const AGENT_SETTINGS_KEYS = ['columns', 'command', 'terminal'] as const;
const AGENT_PROMPT_DRAFT_KEYS = ['name', 'text'] as const;
/** Room for the whitespace a draft is trimmed of, while keeping what the renderer can send bounded. */
const DRAFT_TEXT_SLACK = 1_000;

/** Builds the error for a request from the renderer that doesn't have the shape the contract describes. */
export function invalidRequest(detail: string): Error {
  return new Error(`That request wasn't valid: ${detail}.`);
}

function isPlainObject(value: unknown): value is PlainObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: PlainObject, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

function readString(value: unknown, what: string): string {
  if (typeof value !== 'string') throw invalidRequest(`${what} must be text`);
  return value;
}

function readNullableString(value: unknown, what: string): string | null {
  return value === null ? null : readString(value, `${what}, when set,`);
}

/**
 * Checks that an invoke call carried exactly `count` arguments and returns them.
 *
 * @throws Error when there are more or fewer.
 */
export function expectArguments(args: readonly unknown[], count: number): unknown[] {
  if (args.length !== count)
    throw invalidRequest(`expected ${count} argument${count === 1 ? '' : 's'}, got ${args.length}`);
  return [...args];
}

/** A task id: any text. Whether it names a task file is the board's decision. */
export function readTaskId(value: unknown): TaskId {
  return readString(value, 'the task id');
}

/** A task id or `null`, as in `moveTask`'s `beforeId`. */
export function readOptionalTaskId(value: unknown): TaskId | null {
  return value === null ? null : readTaskId(value);
}

/** One of the board's columns. */
export function readStatus(value: unknown): Status {
  if (!isStatus(value)) throw invalidRequest(`the column must be one of ${COLUMNS.join(', ')}`);
  return value;
}

function readDue(value: unknown): LocalDate | null {
  return readNullableString(value, 'the due date');
}

/** Free text, such as a comment. */
export function readText(value: unknown, what: string): string {
  return readString(value, what);
}

/** Free text or `null`, such as the comment that may come with a move. */
export function readOptionalText(value: unknown, what: string): string | null {
  return readNullableString(value, what);
}

function readCount(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalidRequest(`${what} must be a whole number from 0`);
  }
  return value;
}

/** The position of a history entry, oldest first: a whole number from 0. */
export function readEntryIndex(value: unknown): number {
  return readCount(value, 'the history entry');
}

/** The history entry a revert expects to find, with exactly `historyLength`, `at` and `text`. */
export function readRevertExpectation(value: unknown): RevertExpectation {
  if (!isPlainObject(value) || !hasExactKeys(value, REVERT_EXPECTATION_KEYS)) {
    throw invalidRequest(`a revert needs exactly these details of the entry: ${REVERT_EXPECTATION_KEYS.join(', ')}`);
  }
  return {
    historyLength: readCount(value['historyLength'], 'the history length'),
    at: readString(value['at'], "the entry's time"),
    text: readString(value['text'], "the entry's text"),
  };
}

/** A comment as the renderer shows it, with exactly `at` and `text`. */
export function readTaskComment(value: unknown): TaskComment {
  if (!isPlainObject(value) || !hasCommentKeys(value)) {
    throw invalidRequest(`a comment needs exactly: ${TASK_COMMENT_KEYS.join(', ')}, and edited only when it is true`);
  }
  const comment = {
    at: readString(value['at'], "the comment's time"),
    text: readString(value['text'], "the comment's text"),
  };
  return value['edited'] === true ? { ...comment, edited: true } : comment;
}

function hasCommentKeys(value: PlainObject): boolean {
  if (hasExactKeys(value, TASK_COMMENT_KEYS)) return true;
  return hasExactKeys(value, EDITED_TASK_COMMENT_KEYS) && value['edited'] === true;
}

/** A folder path, as sent back by the renderer to confirm a folder. */
export function readFolderPath(value: unknown): string {
  return readString(value, 'the folder path');
}

/** The longest agent session key read: a config folder's path, a colon and a session id. */
const AGENT_SESSION_KEY_MAX_LENGTH = 4096;

/** An agent session's key: text naming a session the Agents view shows. Whether it does is the service's decision. */
export function readAgentSessionKey(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > AGENT_SESSION_KEY_MAX_LENGTH)
    throw invalidRequest('the session must be named by its key');
  return value;
}

/** A process id the Agents view saw: a whole number above 1, since 1 and below name launchd or process groups. */
export function readProcessId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 1)
    throw invalidRequest('the process id must be a whole number above 1');
  return value;
}

/** A yes or no setting. */
export function readBoolean(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw invalidRequest(`${what} must be true or false`);
  return value;
}

/** The fields of a new task, with exactly the contract's keys. */
export function readNewTaskInput(value: unknown): NewTaskInput {
  if (!isPlainObject(value) || !hasExactKeys(value, NEW_TASK_KEYS)) {
    throw invalidRequest(`a new task needs exactly these fields: ${NEW_TASK_KEYS.join(', ')}`);
  }
  return {
    title: readString(value['title'], 'the title'),
    status: readStatus(value['status']),
    project: readNullableString(value['project'], 'the project'),
    due: readDue(value['due']),
    description: readString(value['description'], 'the description'),
  };
}

/** A single-field edit, with exactly `field` and `value`, and a value of the right type for the field. */
export function readTaskEdit(value: unknown): TaskEdit {
  if (!isPlainObject(value) || !hasExactKeys(value, TASK_EDIT_KEYS)) {
    throw invalidRequest('an edit needs exactly a field and a value');
  }
  const editedValue = value['value'];
  switch (value['field']) {
    case 'title':
      return { field: 'title', value: readString(editedValue, 'the title') };
    case 'description':
      return { field: 'description', value: readString(editedValue, 'the description') };
    case 'project':
      return { field: 'project', value: readNullableString(editedValue, 'the project') };
    case 'due':
      return { field: 'due', value: readDue(editedValue) };
    default:
      throw invalidRequest('the field must be one of title, description, project, due');
  }
}

/**
 * Age-colour thresholds, with exactly `nudgeFrom`, `stallingFrom` and `staleFrom`.
 *
 * @throws Error naming the problem in plain words when they aren't a usable set.
 */
export function readAgeThresholds(value: unknown): AgeThresholds {
  if (!isPlainObject(value) || !hasExactKeys(value, AGE_THRESHOLD_KEYS)) {
    throw invalidRequest(`age thresholds need exactly ${AGE_THRESHOLD_KEYS.join(', ')}`);
  }
  const thresholds = {
    nudgeFrom: value['nudgeFrom'],
    stallingFrom: value['stallingFrom'],
    staleFrom: value['staleFrom'],
  } as AgeThresholds;
  const problem = ageThresholdsProblem(thresholds);
  if (problem !== null) throw new Error(problem);
  return thresholds;
}

/** A link from rendered markdown that mboard may open outside the app: http, https, mailto or obsidian. */
export function readOpenableLink(value: unknown): string {
  const url = readString(value, 'the link');
  if (!isOpenableLink(url)) throw new Error('mboard only opens web, mail and Obsidian links.');
  return url;
}

/** A project's name, as text. Whether it names a project is the board's decision. */
export function readProjectName(value: unknown): string {
  return readString(value, 'the project');
}

/** One of the palette's project colours, or `null` for none. */
export function readProjectColour(value: unknown): ProjectColour | null {
  if (value === null || isProjectColour(value)) return value;
  throw invalidRequest(`the colour must be one of ${PROJECT_COLOURS.join(', ')}, or null`);
}

/**
 * Agent settings, with exactly `terminal`, `command` and `columns`.
 *
 * @throws Error naming the problem in plain words when they can't be saved.
 */
export function readAgentSettings(value: unknown): AgentSettings {
  if (!isPlainObject(value) || !hasExactKeys(value, AGENT_SETTINGS_KEYS)) {
    throw invalidRequest(`agent settings need exactly ${AGENT_SETTINGS_KEYS.join(', ')}`);
  }
  const terminal = value['terminal'];
  if (!isAgentTerminal(terminal)) throw invalidRequest(`the terminal must be one of ${AGENT_TERMINALS.join(', ')}`);
  const columns = value['columns'];
  if (!Array.isArray(columns)) throw invalidRequest("the agent's columns must be a list");
  const settings: AgentSettings = {
    terminal,
    command: readString(value['command'], 'the agent command'),
    columns: columns.map(readStatus),
  };
  const problem = agentSettingsProblem(settings);
  if (problem !== null) throw new Error(problem);
  return settings;
}

/** A saved prompt's id, as main made it. Whether a prompt has it is the prompt store's decision. */
export function readAgentPromptId(value: unknown): AgentPromptId {
  if (!isAgentPromptId(value)) throw invalidRequest('the prompt id must be letters, digits, - or _');
  return value;
}

function readBoundedString(value: unknown, what: string, maxLength: number): string {
  const text = readString(value, what);
  if (text.length > maxLength + DRAFT_TEXT_SLACK) throw invalidRequest(`${what} is far too long`);
  return text;
}

/**
 * A prompt draft, with exactly `name` and `text`. Whether it can be saved, for example whether its name is
 * taken, is the prompt store's decision.
 */
export function readAgentPromptDraft(value: unknown): AgentPromptDraft {
  if (!isPlainObject(value) || !hasExactKeys(value, AGENT_PROMPT_DRAFT_KEYS)) {
    throw invalidRequest(`a prompt needs exactly ${AGENT_PROMPT_DRAFT_KEYS.join(', ')}`);
  }
  return {
    name: readBoundedString(value['name'], "the prompt's name", AGENT_PROMPT_NAME_MAX_LENGTH),
    text: readBoundedString(value['text'], 'the prompt', AGENT_PROMPT_MAX_LENGTH),
  };
}

/** A profile's id, as main made it. Whether a profile has it is the profile store's decision. */
export function readProfileId(value: unknown): ProfileId {
  if (!isProfileId(value)) throw invalidRequest('the profile id must be letters, digits, - or _');
  return value;
}

/**
 * A profile's name as typed. Whether it can be used, for example whether it is taken, is the profile store's
 * decision.
 */
export function readProfileName(value: unknown): string {
  return readBoundedString(value, "the profile's name", PROFILE_NAME_MAX_LENGTH);
}

/**
 * A chat message: text, up to the chat's limit, with no control characters but newlines and tabs, which the
 * terminal would act on. Whether it is empty once trimmed is the service's to say.
 */
export function readChatText(value: unknown): string {
  const text = readString(value, 'the message');
  if (text.length > 2 * MAX_CHAT_MESSAGE_LENGTH || text.trim().length > MAX_CHAT_MESSAGE_LENGTH) {
    throw invalidRequest('the message is too long');
  }
  if (hasControlCharacters(text)) throw invalidRequest('the message must not hold control characters');
  return text;
}

/**
 * A project's first message as typed, or `null` for none: text up to the chat's limit. Control characters are the
 * starter's to strip, so a pasted one doesn't lose the whole message.
 */
export function readProjectFirstMessageText(value: unknown): string | null {
  if (value === null) return null;
  const text = readString(value, 'the first message');
  if (text.length > MAX_CHAT_MESSAGE_LENGTH) throw invalidRequest('the first message is too long');
  return text;
}

/** The key to press in a session, as a list of one: one of the few the chat allows. */
export function readChatKeys(value: unknown): ChatKey[] {
  const isAllowed = (key: unknown): key is ChatKey => CHAT_KEYS.includes(key as ChatKey);
  if (!Array.isArray(value) || value.length !== 1 || !value.every(isAllowed)) {
    throw invalidRequest(`the keys must be one of ${CHAT_KEYS.join(', ')}`);
  }
  return value;
}

const AGENT_START_PATH_MAX_LENGTH = 4096;
const AGENT_START_TITLE_MAX_LENGTH = 1000;
const AGENT_START_REQUEST_KEYS = ['configDir', 'folder', 'message', 'project', 'taskTitle'] as const;

/**
 * Where to start an agent and its first message. Whether the folder is one the person picked, and the config folder
 * one mboard reads, is the starter's to say.
 */
export function readAgentStartRequest(value: unknown): AgentStartRequest {
  if (!isPlainObject(value) || !hasExactKeys(value, AGENT_START_REQUEST_KEYS)) {
    throw invalidRequest(`a start request needs exactly ${AGENT_START_REQUEST_KEYS.join(', ')}`);
  }
  return {
    folder: readBoundedString(value['folder'], 'the folder', AGENT_START_PATH_MAX_LENGTH),
    configDir: readBoundedString(value['configDir'], 'the config folder', AGENT_START_PATH_MAX_LENGTH),
    message: readChatText(value['message']),
    taskTitle:
      value['taskTitle'] === null
        ? null
        : readBoundedString(value['taskTitle'], 'the task title', AGENT_START_TITLE_MAX_LENGTH),
    project: value['project'] === null ? null : readProjectHomeName(value['project']),
  };
}

/** The longest terminal screen the chat sends back with an answer, in characters. */
const CHAT_SCREEN_MAX_LENGTH = 64 * 1024;

/** The terminal screen the person answered, as the drawer showed it. */
export function readChatScreen(value: unknown): string {
  return readBoundedString(value, 'the screen', CHAT_SCREEN_MAX_LENGTH);
}

/** A chat command: compact, clear or handoff. */
export function readChatCommand(value: unknown): ChatCommand {
  if (!CHAT_COMMANDS.includes(value as ChatCommand)) {
    throw invalidRequest(`the command must be one of ${CHAT_COMMANDS.join(', ')}`);
  }
  return value as ChatCommand;
}

const QUESTION_ANSWER_KEYS = ['choice', 'questionIndex', 'toolUseId'] as const;
const OPTION_CHOICE_KEYS = ['index', 'kind'] as const;
const OWN_CHOICE_KEYS = ['kind', 'text'] as const;
const KIND_ONLY_CHOICE_KEYS = ['kind'] as const;
const SUBMIT_CHOICE_KEYS = ['answers', 'kind'] as const;
const OPTIONS_CHOICE_KEYS = ['indexes', 'kind'] as const;
const TOOL_USE_ID_MAX_LENGTH = 200;

/** The answers ticked: 1 to `MAX_PICKABLE_OPTIONS` distinct indexes, in ascending order. */
function readTickedIndexes(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PICKABLE_OPTIONS) {
    throw invalidRequest(`the answers ticked must be a list of 1 to ${MAX_PICKABLE_OPTIONS}`);
  }
  const indexes = Array.from(value, (index: unknown) => readCount(index, 'an answer ticked'));
  if (new Set(indexes).size !== indexes.length) throw invalidRequest('the answers ticked must differ');
  return indexes.toSorted((a, b) => a - b);
}

/** The answers a review card showed, as the terminal listed them: text, or `null` for one not answered. */
function readReviewedAnswers(value: unknown): (string | null)[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REVIEWED_ANSWERS) {
    throw invalidRequest(`the answers to submit must be a list of 1 to ${MAX_REVIEWED_ANSWERS}`);
  }
  return Array.from(value, (answer: unknown) =>
    answer === null ? null : readBoundedString(answer, 'an answer to submit', MAX_REVIEWED_ANSWER_LENGTH),
  );
}

function readQuestionChoice(value: unknown): QuestionChoice {
  if (isPlainObject(value) && value['kind'] === 'option' && hasExactKeys(value, OPTION_CHOICE_KEYS)) {
    return { kind: 'option', index: readCount(value['index'], 'the answer picked') };
  }
  if (isPlainObject(value) && value['kind'] === 'options' && hasExactKeys(value, OPTIONS_CHOICE_KEYS)) {
    return { kind: 'options', indexes: readTickedIndexes(value['indexes']) };
  }
  if (isPlainObject(value) && value['kind'] === 'own' && hasExactKeys(value, OWN_CHOICE_KEYS)) {
    const text = readBoundedString(value['text'], 'the answer', MAX_QUESTION_ANSWER_LENGTH);
    if (text.trim() === '') throw invalidRequest('the answer must not be empty');
    if (text.trim().length > MAX_QUESTION_ANSWER_LENGTH) throw invalidRequest('the answer is too long');
    if (hasControlCharacters(text) || /[\n\t]/.test(text)) {
      throw invalidRequest('the answer must be one line, with no control characters');
    }
    return { kind: 'own', text: text.trim() };
  }
  if (isPlainObject(value) && value['kind'] === 'decline' && hasExactKeys(value, KIND_ONLY_CHOICE_KEYS)) {
    return { kind: 'decline' };
  }
  if (isPlainObject(value) && value['kind'] === 'submit' && hasExactKeys(value, SUBMIT_CHOICE_KEYS)) {
    return { kind: 'submit', answers: readReviewedAnswers(value['answers']) };
  }
  throw invalidRequest(
    "the choice must pick an answer by its index, tick answers by their indexes, give the person's own text, decline or submit",
  );
}

/** An answer to one of Claude's questions: which call and question it answers, and the answer picked or written. */
export function readQuestionAnswerRequest(value: unknown): QuestionAnswerRequest {
  if (!isPlainObject(value) || !hasExactKeys(value, QUESTION_ANSWER_KEYS)) {
    throw invalidRequest(`an answer needs exactly ${QUESTION_ANSWER_KEYS.join(', ')}`);
  }
  const toolUseId = readBoundedString(value['toolUseId'], 'the question', TOOL_USE_ID_MAX_LENGTH);
  if (toolUseId === '') throw invalidRequest('the question must be named');
  return {
    toolUseId,
    questionIndex: readCount(value['questionIndex'], 'the question'),
    choice: readQuestionChoice(value['choice']),
  };
}

/** A picture pasted into the chat: one of the types the chat takes, and its bytes, no bigger than the chat allows. */
export function readChatImage(type: unknown, bytes: unknown): { type: string; bytes: Uint8Array } {
  const mimeType = readString(type, "the picture's type");
  if (!isChatImageType(mimeType)) throw invalidRequest('the picture must be a PNG, JPEG, GIF or WebP');
  if (!(bytes instanceof Uint8Array)) throw invalidRequest('the picture must be bytes');
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CHAT_IMAGE_BYTES) {
    throw invalidRequest(`the picture must hold between 1 byte and ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB`);
  }
  return { type: mimeType, bytes };
}

/** One of the view preferences mboard keeps (ADR 0050). */
export function readViewPreferenceKey(value: unknown): ViewPreferenceKey {
  if (!isViewPreferenceKey(value)) {
    throw invalidRequest(`the view preference must be one of ${VIEW_PREFERENCE_KEYS.join(', ')}`);
  }
  return value;
}

/** What to keep for a view preference: text of at most `MAX_VIEW_PREFERENCE_LENGTH` characters, on one line. */
export function readViewPreferenceValue(value: unknown): string {
  if (!isViewPreferenceValue(value)) {
    throw invalidRequest(
      `the view preference must be text of at most ${MAX_VIEW_PREFERENCE_LENGTH} characters, with no control characters`,
    );
  }
  return value;
}

const WORKSPACE_DRAFT_KEYS = ['configDir', 'id', 'name'] as const;
const PROJECT_NAME_MAX_LENGTH = 200;

/** A project's name, to keep where its agents start under: one line, at most 200 characters, not blank. */
export function readProjectHomeName(value: unknown): string {
  if (typeof value !== 'string' || value.length > PROJECT_NAME_MAX_LENGTH) {
    throw invalidRequest(`the project must be a name of at most ${PROJECT_NAME_MAX_LENGTH} characters`);
  }
  const name = value.trim().replace(/ +/g, ' ');
  if (hasControlCharacters(name) || !isProjectHomeName(name)) {
    throw invalidRequest('the project must be a name on one line');
  }
  return name;
}

/** A workspace's id, or `null` for none. */
export function readOptionalWorkspaceId(value: unknown): string | null {
  if (value === null) return null;
  if (!isWorkspaceId(value)) throw invalidRequest('the workspace must be named by its id');
  return value;
}

/** The workspaces as the person edited them: each with exactly an id or `null`, a name and a config folder. */
export function readAgentWorkspaceDrafts(value: unknown): AgentWorkspaceDraft[] {
  if (!Array.isArray(value) || value.length > MAX_WORKSPACES + 1) {
    throw invalidRequest(`the workspaces must be a list of at most ${MAX_WORKSPACES + 1}`);
  }
  return Array.from(value, (draft: unknown) => {
    if (!isPlainObject(draft) || !hasExactKeys(draft, WORKSPACE_DRAFT_KEYS)) {
      throw invalidRequest(`a workspace needs exactly ${WORKSPACE_DRAFT_KEYS.join(', ')}`);
    }
    return {
      id: readOptionalWorkspaceId(draft['id']),
      name: readBoundedString(draft['name'], "the workspace's name", MAX_WORKSPACE_NAME_LENGTH * 2),
      configDir: readBoundedString(draft['configDir'], "the workspace's Claude config folder", 1_000),
    };
  });
}

const ORCHESTRATED_AGENT_KEYS = ['configDir', 'folder', 'message', 'project'] as const;
const ORCHESTRATED_PATH_MAX_LENGTH = 1_000;

/** A request for the orchestrator, in the person's words: text of at most `MAX_ORCHESTRATOR_REQUEST_LENGTH`. */
export function readOrchestratorRequest(value: unknown): string {
  return readBoundedString(value, 'the request', MAX_ORCHESTRATOR_REQUEST_LENGTH);
}

/**
 * The planned agents to start: 1 to `MAX_ORCHESTRATED_AGENTS`, each exactly a project, once, a first message, and the
 * folder and Claude config folder the plan showed, which main only compares with its own.
 */
export function readOrchestratedAgents(value: unknown): PlacedAgent[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ORCHESTRATED_AGENTS) {
    throw invalidRequest(`the agents to start must be a list of 1 to ${MAX_ORCHESTRATED_AGENTS}`);
  }
  const agents = Array.from(value, (agent: unknown): PlacedAgent => {
    if (!isPlainObject(agent) || !hasExactKeys(agent, ORCHESTRATED_AGENT_KEYS)) {
      throw invalidRequest(`an agent to start needs exactly ${ORCHESTRATED_AGENT_KEYS.join(', ')}`);
    }
    return {
      project: readProjectHomeName(agent['project']),
      message: readChatText(agent['message']),
      folder:
        agent['folder'] === null
          ? null
          : readBoundedString(agent['folder'], 'the folder', ORCHESTRATED_PATH_MAX_LENGTH),
      configDir: readBoundedString(agent['configDir'], 'the config folder', ORCHESTRATED_PATH_MAX_LENGTH),
    };
  });
  if (new Set(agents.map((agent) => agent.project.toLowerCase())).size !== agents.length) {
    throw invalidRequest('each project can be started once');
  }
  return agents;
}
