import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { matchSlashCommands, slashQueryOf, type SlashCommand } from '../../domain';
import { getMboardApi } from '../mboard-api';

/** The slash picker's state, for the reply box to show and drive. */
export interface SlashPicker {
  /** Whether the picker shows: the message is a slash and the start of a name, and the person didn't dismiss it. */
  isOpen: boolean;
  /** `null` while the session's commands are being read. */
  matches: readonly SlashCommand[] | null;
  /** Whether reading them failed; the next time the picker opens, they are asked for again. */
  hasFailed: boolean;
  activeIndex: number;
  /** The listbox's id, and each option's, for the reply box's `aria-controls` and `aria-activedescendant`. */
  listId: string;
  optionId: (index: number) => string;
  /** Puts `/name ` in the reply box, ready for its arguments. */
  choose: (command: SlashCommand) => void;
  /** Handles the keys the picker takes while it shows, and says whether it took this one. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/**
 * The picker that opens when the person types `/` in the reply box (ADR 0038): the session's skills and commands,
 * read from main the first time it opens, and again after a failed read, matching what follows the slash. ↑ and ↓
 * move through them, Enter or Tab puts the one picked in the box, Enter on a name typed in full, still highlighted,
 * sends it as Claude Code runs it, and Esc closes the picker until the message changes.
 */
export function useSlashPicker(
  chatKey: string,
  draft: string,
  onDraftChange: (text: string) => void,
  isEnabled: boolean,
): SlashPicker {
  const listId = useId();
  const query = isEnabled ? slashQueryOf(draft) : null;
  const [commands, setCommands] = useState<SlashCommand[] | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [active, setActive] = useState({ query, index: 0 });
  const isOpen = query !== null && dismissedFor !== draft;
  const hasFailed = isOpen && failedFor !== null;
  const activeIndex = active.query === query ? active.index : 0;

  useEffect(() => {
    if (isOpen) return;
    setActive({ query: null, index: 0 });
    if (failedFor !== null) setFailedFor(null);
  }, [isOpen, failedFor]);

  useEffect(() => {
    if (!isOpen || commands !== null || failedFor !== null) return;
    let isCurrent = true;
    getMboardApi()
      .listAgentChatCommands(chatKey)
      .then((found) => {
        if (isCurrent) setCommands(found);
      })
      .catch((error: unknown) => {
        console.error('mboard could not list the session’s commands:', error instanceof Error ? error.message : error);
        if (isCurrent) setFailedFor(chatKey);
      });
    return () => {
      isCurrent = false;
    };
  }, [isOpen, commands, failedFor, chatKey]);

  const matches = useMemo(
    () => (commands === null || query === null ? null : matchSlashCommands(commands, query)),
    [commands, query],
  );

  function choose(command: SlashCommand): void {
    onDraftChange(`/${command.name} `);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!isOpen || event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      setDismissedFor(draft);
      return true;
    }
    const count = matches?.length ?? 0;
    if (count === 0) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive({ query, index: (activeIndex + step + count) % count });
      return true;
    }
    const picked = matches?.[activeIndex];
    const isExactName = picked?.name === query;
    if ((event.key === 'Enter' && !event.shiftKey && !isExactName) || event.key === 'Tab') {
      if (picked === undefined) return false;
      event.preventDefault();
      choose(picked);
      return true;
    }
    return false;
  }

  return {
    isOpen,
    matches,
    hasFailed,
    activeIndex,
    listId,
    optionId: (index) => `${listId}-${index}`,
    choose,
    onKeyDown,
  };
}
