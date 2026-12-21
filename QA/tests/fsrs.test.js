import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(new URL('../../js/shared/fsrs.js', import.meta.url), 'utf8');
const context = { window: {}, Date, Math, Number, Object, String };
context.window = context;
vm.createContext(context);
vm.runInContext(source, context, { filename: 'fsrs.js' });

const Scheduler = context.FSRS6SchedulerShared;
const weights = context.FSRS6_DEFAULT_WEIGHTS;
const now = 1700000000000;

describe('FSRS6Scheduler', () => {
  it('schedules a new card after a good answer', () => {
    const result = new Scheduler(weights, 0.9).review({ status: 'new' }, 3, now);
    expect(result.status).toBe('review');
    expect(result.reps).toBe(1);
    expect(result.due).toBeGreaterThan(now);
  });

  it('puts a new card into learning after Again', () => {
    const result = new Scheduler(weights, 0.9).review({ status: 'new' }, 1, now);
    expect(result.status).toBe('learning');
    expect(result.lapses).toBe(1);
    expect(result.due).toBe(now + 60_000);
  });

  it('puts a review card into relearning after Again', () => {
    const result = new Scheduler(weights, 0.9).review({
      status: 'review', stability: 10, difficulty: 5, reps: 4,
      lapses: 0, lastReview: now - 86_400_000, due: now - 1
    }, 1, now);
    expect(result.status).toBe('relearning');
    expect(result.lapses).toBe(1);
    expect(result.due).toBe(now + 300_000);
  });
});
