import { describe, expect, it } from 'vitest';
import { createSerialQueue } from '../serialQueue.ts';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('createSerialQueue', () => {
  it('executes overlapping async calls strictly sequentially without interleaving', async () => {
    const exclusive = createSerialQueue();
    const events: string[] = [];

    const task = exclusive(async (label: string, ms: number) => {
      events.push(`start:${label}`);
      await delay(ms);
      events.push(`end:${label}`);
      return label;
    });

    const results = await Promise.all([task('a', 20), task('b', 5)]);

    expect(results).toEqual(['a', 'b']);
    expect(events).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  it('continues running subsequent calls after a rejection', async () => {
    const exclusive = createSerialQueue();

    const fail = exclusive(async () => {
      await delay(5);
      throw new Error('boom');
    });
    const succeed = exclusive(async (value: number) => {
      return value * 2;
    });

    await expect(fail()).rejects.toThrow('boom');
    await expect(succeed(21)).resolves.toBe(42);
  });
});
