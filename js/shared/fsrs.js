/* Shared FSRS-6 constants. The scheduler implementation remains page-local
 * for now because the trainer uses additional UI-specific state adapters. */
(function (global) {
  'use strict';
  global.FSRS6_DEFAULT_WEIGHTS = Object.freeze([
    0.40255, 1.18385, 3.173, 15.69105,
    7.1949, 0.5345, 1.4604, 0.0046,
    1.54575, 0.1192, 1.01925, 1.9395,
    0.11, 0.29605, 2.2698, 0.2315,
    2.9898, 0.51655, 0.6621
  ]);

  global.createFsrsContourState = function createFsrsContourState(raw = {}, nowMs = Date.now()) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      status: src.status || 'new',
      stability: typeof src.stability === 'number' && Number.isFinite(src.stability) ? src.stability : 0,
      difficulty: typeof src.difficulty === 'number' && Number.isFinite(src.difficulty) ? src.difficulty : 5.0,
      reps: typeof src.reps === 'number' && Number.isFinite(src.reps) ? src.reps : 0,
      lapses: typeof src.lapses === 'number' && Number.isFinite(src.lapses) ? src.lapses : 0,
      lastReview: typeof src.lastReview === 'number' ? src.lastReview : (src.lastReview || null),
      due: typeof src.due === 'number' && Number.isFinite(src.due) ? src.due : nowMs
    };
  };

  class FSRS6Scheduler {
    constructor(weights = global.FSRS6_DEFAULT_WEIGHTS, requestRetention = 0.90) {
      this.w = weights;
      this.requestRetention = Math.min(0.97, Math.max(0.80, requestRetention));
      this.factor = 19 / 81;
      this.decay = -0.5;
    }
    clampDifficulty(value) { return Math.min(10, Math.max(1, Number.isFinite(value) ? value : 5)); }
    clampStability(value) { return Math.max(0.05, Number.isFinite(value) ? value : 0.1); }
    retrievability(elapsedDays, stability) {
      return Math.pow(1 + this.factor * (Math.max(0, elapsedDays) / this.clampStability(stability)), this.decay);
    }
    nextInterval(stability) {
      const raw = (this.clampStability(stability) / this.factor) * (Math.pow(this.requestRetention, 1 / this.decay) - 1);
      return Math.max(1, Math.round(raw));
    }
    initDifficulty(rating) { return this.clampDifficulty(this.w[4] - Math.exp(this.w[5] * (rating - 1)) + 1); }
    initStability(rating) { return this.clampStability(this.w[Math.min(3, Math.max(0, rating - 1))]); }
    nextDifficulty(difficulty, rating) {
      const initial = this.initDifficulty(3);
      const damped = difficulty - this.w[6] * (rating - 3) * ((10 - difficulty) / 9);
      return this.clampDifficulty(this.w[7] * initial + (1 - this.w[7]) * damped);
    }
    nextRecallStability(difficulty, stability, retrievability, rating) {
      const hardPenalty = rating === 2 ? this.w[15] : 1;
      const easyBonus = rating === 4 ? this.w[16] : 1;
      const increase = Math.exp(this.w[8]) * (11 - difficulty) * Math.pow(stability, -this.w[9]) *
        (Math.exp((1 - retrievability) * this.w[10]) - 1) * hardPenalty * easyBonus + 1;
      return this.clampStability(stability * increase);
    }
    nextForgetStability(difficulty, stability, retrievability) {
      const next = this.w[11] * Math.pow(difficulty, -this.w[12]) *
        (Math.pow(stability + 1, this.w[13]) - 1) * Math.exp((1 - retrievability) * this.w[14]);
      return this.clampStability(Math.min(stability, next));
    }
    review(card, rating, nowMs = Date.now()) {
      const state = global.createFsrsContourState(card, nowMs);
      const elapsed = state.lastReview ? Math.max(0, (nowMs - state.lastReview) / 86400000) : 0;
      if (state.status === 'new' || state.reps === 0) {
        state.difficulty = this.initDifficulty(rating);
        state.stability = this.initStability(rating);
        state.reps = 1;
        state.lastReview = nowMs;
        if (rating === 1) {
          state.status = 'learning'; state.lapses += 1; state.due = nowMs + 60000;
        } else {
          state.status = 'review'; state.due = nowMs + this.nextInterval(state.stability) * 86400000;
        }
        return state;
      }
      const retrievability = this.retrievability(elapsed, state.stability);
      state.reps += 1; state.lastReview = nowMs;
      state.difficulty = this.nextDifficulty(state.difficulty, rating);
      if (rating === 1) {
        state.lapses += 1; state.stability = this.nextForgetStability(state.difficulty, state.stability, retrievability);
        state.status = 'relearning'; state.due = nowMs + 300000;
      } else {
        state.stability = this.nextRecallStability(state.difficulty, state.stability, retrievability, rating);
        state.status = 'review'; state.due = nowMs + this.nextInterval(state.stability) * 86400000;
      }
      return state;
    }
  }
  global.FSRS6SchedulerShared = FSRS6Scheduler;
})(window);
