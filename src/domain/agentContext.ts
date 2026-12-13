/**
 * How full an agent session's context window is (ADR 0026): the tokens at its latest reply, against the window
 * its model has. These are the pure rules; the activity fold reads the tokens and the model.
 */
import type { AgentSessionActivity } from './agentSessions';

/** The context window of current Claude models, and of any model mboard doesn't know yet. */
export const LARGE_CONTEXT_WINDOW = 1_000_000;
/** The context window of Haiku 4.5 and of models before Opus 4.6 and Sonnet 4.6. */
export const SMALL_CONTEXT_WINDOW = 200_000;
/** The share of the window past which an agent is flagged, so the person can hand off or clear in good time. */
export const CONTEXT_WARNING_SHARE = 0.3;

const SMALL_WINDOW_MODELS = /^claude-(?:haiku-4|opus-4-[0-5](?:\D|$)|opus-4$|sonnet-4-[0-5](?:\D|$)|sonnet-4$|3)/;

/**
 * The context window for `model`, from the model id each reply records. Current models have 1M tokens; Haiku 4.5
 * and the models before Opus 4.6 and Sonnet 4.6 have 200k. A `[1m]` suffix, a model mboard doesn't know, or more
 * tokens in use than 200k all mean 1M.
 */
export function contextWindowOf(model: string | null, tokens: number | null): number {
  if (tokens !== null && tokens > SMALL_CONTEXT_WINDOW) return LARGE_CONTEXT_WINDOW;
  if (model === null || model.includes('[1m]')) return LARGE_CONTEXT_WINDOW;
  return SMALL_WINDOW_MODELS.test(model) ? SMALL_CONTEXT_WINDOW : LARGE_CONTEXT_WINDOW;
}

/** The share of its context window an agent has used, from 0 to 1, or `null` before its first reply. */
export function contextShare({
  contextTokens,
  model,
}: Pick<AgentSessionActivity, 'contextTokens' | 'model'>): number | null {
  if (contextTokens === null) return null;
  return Math.min(1, contextTokens / contextWindowOf(model, contextTokens));
}

/** Whether an agent has used enough of its context to be flagged. */
export function isContextHigh(activity: Pick<AgentSessionActivity, 'contextTokens' | 'model'>): boolean {
  const share = contextShare(activity);
  return share !== null && share > CONTEXT_WARNING_SHARE;
}
