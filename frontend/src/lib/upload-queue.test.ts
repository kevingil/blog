import { describe, expect, it } from 'bun:test';
import { runWithConcurrencyLimit } from './upload-queue';

describe('runWithConcurrencyLimit', () => {
  it('never exceeds the configured concurrency limit and preserves result order', async () => {
    let active = 0;
    let peak = 0;
    const inputs = [1, 2, 3, 4, 5, 6, 7];

    const results = await runWithConcurrencyLimit(inputs, 2, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      if (value === 4) {
        throw new Error('boom');
      }
      return value * 10;
    });

    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBe(2);
    expect(results).toHaveLength(inputs.length);
    expect(results[0]).toEqual({ status: 'fulfilled', item: 1, value: 10 });
    expect(results[3]?.status).toBe('rejected');
    expect(results[6]).toEqual({ status: 'fulfilled', item: 7, value: 70 });
  });
});
