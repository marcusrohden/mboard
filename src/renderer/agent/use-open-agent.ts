import { useCallback, useRef, useState } from 'react';
import type { AgentPromptId, AgentStartResult } from '../../shared/contract';
import { useRunCommand } from '../state/use-run-command';

export interface OpenAgent {
  /** Starts the agent with a saved prompt, and resolves with how the start went, or `null` when it didn't start. */
  open: (promptId: AgentPromptId) => Promise<AgentStartResult | null>;
  isOpening: boolean;
}

/**
 * Starts the agent through main, which starts it in Herdr (ADR 0058), showing any failure in a toast. A second press
 * while the first is still on its way does nothing, so one press never starts two agents.
 */
export function useOpenAgent(): OpenAgent {
  const run = useRunCommand();
  const [isOpening, setIsOpening] = useState(false);
  const inFlight = useRef(false);

  const open = useCallback(
    async (promptId: AgentPromptId) => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setIsOpening(true);
      try {
        const result = await run((api) => api.openAgent(promptId));
        return result.ok ? result.value : null;
      } finally {
        inFlight.current = false;
        setIsOpening(false);
      }
    },
    [run],
  );

  return { open, isOpening };
}
