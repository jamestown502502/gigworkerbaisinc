// QoL round 2026-12-20: faster days (sleep through a quiet evening, best job for my energy).
import { describe, it, expect } from 'vitest';
import { makeGame, seededRandom } from './helpers.js';
import { bestForEnergy } from '../../src/ui/listings.js';
import { RUN_LENGTH_DAYS } from '../../src/engine/state.js';

/** Math.random answers `first` once (the ping roll), then a seeded stream (a constant one can
 *  keep the daily board generator from ever finishing). */
function firstThen(first, fn) {
  const orig = Math.random, rnd = seededRandom(7);
  let used = false;
  Math.random = () => (used ? rnd() : ((used = true), first));
  try { return fn(); } finally { Math.random = orig; }
}

function endOfDay(overrides = {}) {
  const { game, state } = makeGame({ day: 5, daysUntilBills: 3, energy: 5, ...overrides });
  game.phase = 'RESULTS';
  game.results = { total: 40 };
  return { game, state };
}

describe('sleep through a quiet evening', () => {
  it('an ordinary end of day is quiet', () => {
    const { game } = endOfDay();
    expect(game.dayOver()).toBe(true);
    expect(game.quietEvening()).toBe(true);
  });
  it('is not offered while the day can go on', () => {
    const { game, state } = endOfDay({ energy: 80, hoursLeft: 8 });
    expect(state.todayGigs.length).toBeGreaterThan(0);
    expect(game.dayOver()).toBe(false);
  });
  it('anything that needs you tonight makes the evening not quiet', () => {
    expect(endOfDay({ daysUntilBills: 1 }).game.quietEvening()).toBe(false);   // bills by tomorrow night: keep the forecast evening
    expect(endOfDay({ unpaidRent: 60 }).game.quietEvening()).toBe(false);
    expect(endOfDay({ phoneCut: true }).game.quietEvening()).toBe(false);
    expect(endOfDay({ day: RUN_LENGTH_DAYS }).game.quietEvening()).toBe(false); // the summary comes next
    const chores = endOfDay();
    chores.state.eveningNoteDay = 5;
    expect(chores.game.quietEvening()).toBe(false);
  });
  it('skips the evening screen and wakes up on the next morning', () => {
    const { game, state } = endOfDay();
    firstThen(0.9, () => game.fastForwardEvening());
    expect(state.day).toBe(6);
    expect(game.phase).toBe('MORNING');
    expect(game.results).toBe(null);
  });
  it('a late ping still reaches you: the evening opens instead', () => {
    const { game, state } = endOfDay();
    firstThen(0.1, () => game.fastForwardEvening());
    expect(state.day).toBe(5);
    expect(game.phase).toBe('EVENING');
    expect(game.ping && game.ping.resolved).toBe(false);
  });
  it('does nothing when the evening is not quiet', () => {
    const { game, state } = endOfDay({ daysUntilBills: 1 });
    game.fastForwardEvening();
    expect(state.day).toBe(5);
    expect(game.phase).toBe('RESULTS');
  });
});

describe('best job for my energy', () => {
  const gig = (title, payout, hours, extra = {}) => ({ title, payout, hours, type: 'creative', ...extra });
  const state = { energyPerTravel: 5, weather: null, hungry: false };
  const all = () => true;
  it('picks the most pay for each point of energy it costs', () => {
    // energy = travel 5 + hours * 3
    const a = gig('Long', 120, 6);        // 120 / 23 = 5.2
    const b = gig('Short', 60, 2);        // 60 / 11 = 5.5
    const c = gig('Remote', 50, 3, { remote: true }); // 50 / 9 = 5.6
    expect(bestForEnergy([a, b, c], all, state)).toBe(c);
  });
  it('skips jobs you cannot take and shift jobs whose pay is decided later', () => {
    const a = gig('Open', 40, 2);
    const b = gig('Too tired', 200, 2);
    const c = gig('Rush', 500, 1, { choiceTree: 'rushShift' });
    expect(bestForEnergy([a, b, c], (g) => g !== b, state)).toBe(a);
  });
  it('returns the only job you can take, and null when there is none', () => {
    const a = gig('Only', 40, 2);
    expect(bestForEnergy([a], all, state)).toBe(a);
    expect(bestForEnergy([a], () => false, state)).toBe(null);
  });
});
