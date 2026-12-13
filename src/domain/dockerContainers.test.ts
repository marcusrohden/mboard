import { describe, expect, it } from 'vitest';
import { MAX_DOCKER_CONTAINERS, parseDockerContainers } from './dockerContainers';

const line = (fields: Record<string, unknown>) => JSON.stringify(fields);

describe('parseDockerContainers', () => {
  it('reads each running container’s id, first name and image, one JSON object a line', () => {
    const output = [
      line({ ID: '1de6636cd01d', Names: 'rathena-map,alias', Image: 'rag-server/rathena:pre-re', State: 'running' }),
      line({ ID: 'c43e2fd23fc1', Names: 'postgres', Image: 'postgres:16', State: 'running' }),
      '',
    ].join('\n');
    expect(parseDockerContainers(output)).toEqual([
      { id: '1de6636cd01d', name: 'rathena-map', image: 'rag-server/rathena:pre-re' },
      { id: 'c43e2fd23fc1', name: 'postgres', image: 'postgres:16' },
    ]);
  });

  it('skips lines it cannot read, containers that are not running, and ones without an id', () => {
    const output = [
      'not json',
      line({ ID: 'a1', Names: 'stopped', Image: 'x', State: 'exited' }),
      line({ Names: 'no-id', Image: 'x', State: 'running' }),
      line({ ID: 'b2', Names: 'ok', Image: 'y' }),
    ].join('\n');
    expect(parseDockerContainers(output)).toEqual([{ id: 'b2', name: 'ok', image: 'y' }]);
  });

  it('drops control characters, and keeps at most a pool’s worth of containers', () => {
    const many = Array.from({ length: MAX_DOCKER_CONTAINERS + 5 }, (_, index) =>
      line({ ID: `id${index}`, Names: `web\u0007${index}`, Image: 'nginx' }),
    ).join('\n');
    const containers = parseDockerContainers(many);
    expect(containers).toHaveLength(MAX_DOCKER_CONTAINERS);
    expect(containers[0]?.name).toBe('web0');
  });
});
