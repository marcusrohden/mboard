import { useEffect, useState } from 'react';
import type { AgentStartChoices } from '../../domain';
import { getMboardApi } from '../mboard-api';

/**
 * The active profile's agent start choices: its Claude config, project homes and every profile (ADR 0051, ADR 0061),
 * read on mount and again whenever main says they changed, as when Settings or New agent changed a folder, or the
 * profile changed. `null` until first read, and while they can't be read.
 */
export function useAgentStartChoices(): AgentStartChoices | null {
  const [choices, setChoices] = useState<AgentStartChoices | null>(null);

  useEffect(() => {
    const api = getMboardApi();
    let isMounted = true;
    let reads = 0;
    const read = (): void => {
      reads += 1;
      const thisRead = reads;
      api
        .getAgentStartChoices()
        .then((next) => {
          if (isMounted && thisRead === reads) setChoices(next);
        })
        .catch((error: unknown) => console.error('mboard could not read the choices for new agents:', error));
    };
    const stopChoices = api.onAgentStartChoices(read);
    const stopProfiles = api.onProfiles(read);
    read();
    return () => {
      isMounted = false;
      stopChoices();
      stopProfiles();
    };
  }, []);

  return choices;
}
