import { describe, expect, it } from 'vitest';
import { DockerContainers } from './docker-containers';

const RUNNING = `${JSON.stringify({ ID: 'abc123', Names: 'postgres', Image: 'postgres:16', State: 'running' })}\n`;

function createLister({ found = '/usr/local/bin/docker' as string | null, output = RUNNING, fails = false } = {}) {
  let clock = 0;
  const runs: string[][] = [];
  const lister = new DockerContainers({
    candidates: ['/opt/homebrew/bin/docker', '/usr/local/bin/docker'],
    isExecutable: async (file) => file === found,
    run: async (bin, args) => {
      runs.push([bin, ...args]);
      if (fails) throw new Error('Cannot connect to the Docker daemon');
      return output;
    },
    elapsed: () => clock,
  });
  return { lister, runs, advance: (ms: number) => (clock += ms) };
}

describe('DockerContainers', () => {
  it('lists the running containers with the first docker it finds', async () => {
    const { lister, runs } = createLister();
    expect(await lister.list()).toEqual([{ id: 'abc123', name: 'postgres', image: 'postgres:16' }]);
    expect(runs).toEqual([['/usr/local/bin/docker', 'ps', '--format', '{{json .}}']]);
  });

  it('asks Docker at most every few seconds, however often it is polled', async () => {
    const { lister, runs, advance } = createLister();
    await lister.list();
    advance(1000);
    await lister.list();
    expect(runs).toHaveLength(1);
    advance(5000);
    await lister.list();
    expect(runs).toHaveLength(2);
  });

  it('shows no containers when Docker is not installed or not running, without failing', async () => {
    expect(await createLister({ found: null }).lister.list()).toEqual([]);
    expect(await createLister({ fails: true }).lister.list()).toEqual([]);
  });

  it('looks for docker again only after a minute when it is not installed', async () => {
    const { lister, runs, advance } = createLister({ found: null });
    await lister.list();
    advance(10_000);
    await lister.list();
    expect(runs).toEqual([]);
  });
});
