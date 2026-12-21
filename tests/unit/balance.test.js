// Monte Carlo balance bands: three scripted strategies over full 30-day runs. The assertions
// are bands, not point values — the game is random by design; what must hold is that the
// balanced strategy is survivable, greed burns out more than caution, and the evening loop
// changes outcomes by a measurable but not dominating margin.
import { describe, it, expect } from 'vitest';
import { makeGame, seededRandom } from './helpers.js';
import { generateDailyGigs } from '../../src/game/gigs.js';
import { RUN_LENGTH_DAYS } from '../../src/engine/state.js';
import { MONTH_TWISTS } from '../../src/game/twists.js';
import { monthTitle } from '../../src/game/mastery.js';
import { MONTH_TYPES } from '../../src/game/month.js';

function playRun(seed, strategy, twist = null, extra = {}) {
  const rnd = seededRandom(seed);
  const orig = Math.random;
  Math.random = rnd;
  try {
    const { game, state } = makeGame({ ...(twist ? { twist } : {}), ...extra });
    state.todayGigs = generateDailyGigs(state);
    let guard = 0;
    while (game.phase !== 'SUMMARY' && game.phase !== 'GAMEOVER' && guard++ < 5000) {
      if (game.phase === 'MORNING') {
        // resolve the intro
        while (!game.morningReady) {
          if (game.ticker.idx < game.ticker.lines.length) game.ticker.idx += 1;
          else if (game.activeEvent) {
            if (game.activeEvent.choices) {
              const opts = game.activeEvent.choices.filter((o) => !(o.disabled && o.disabled(state)));
              game.chooseEventOption(opts[strategy === 'greedy' ? 0 : opts.length - 1]);
            } else game.startNextEvent();
          } else game.startNextEvent();
        }
        if (game.restDay) { game.goEvening(); continue; }
        if (state.unpaidRent > 0 && state.cash >= state.unpaidRent) game.payDebt('rent');
        if (state.phoneCut && state.cash >= state.unpaidPhone) game.payDebt('phone');
        if (state.hungry && state.cash > 60) game.buyUpgrade({ name: 'Groceries', cost: 18, canBuy: (s) => s.groceriesDay !== s.day, apply: (s) => { s.hungry = false; s.groceriesDay = s.day; } });
        game.goBrowse();
        if (game.phase !== 'BROWSE') game.goEvening();
      } else if (game.phase === 'BROWSE') {
        const affordable = state.todayGigs.filter((g) => game.canAffordGig(g).ok);
        const minEnergy = strategy === 'greedy' ? 0 : strategy === 'cautious' ? 45 : 25;
        const pick = affordable.sort((a, b) => b.payout - a.payout)[0];
        if (!pick || state.energy < minEnergy) { game.goEvening(); continue; }
        game.acceptGig(pick);
        if (game.phase === 'TRAVEL') game.startGig();
      } else if (game.phase === 'GIG') {
        if (game.qteKind === 'ei') game.finishEIGame({ success: rnd() < (strategy === 'cautious' ? 0.8 : 0.5), score: 60, effects: { rep: 0.2 }, summary: 'x' });
        else if (game.qteKind === 'skill') game.finishGig({ success: rnd() < (state.stress > 70 ? 0.4 : 0.7), score: 60 });
        else if (game.pendingOutcome) game.continueOutcome();
        else if (game.node) game.choose(game.node.choices[strategy === 'greedy' ? 0 : 1 % game.node.choices.length]);
        else game.afterChoices();
      } else if (game.phase === 'RESULTS') {
        game.continueFromResults();
      } else if (game.phase === 'EVENING') {
        if (game.ping && !game.ping.resolved) game.resolvePing(strategy === 'greedy' ? 'accept' : 'decline');
        if (game.billsOpen) { for (const k of ['rent', 'phone', 'food']) game.payBill(k); game.closeBills(); }
        if (game.wrapUpOpen) game.finishWrapUp();
        if (state.eveningDoneDay !== state.day) {
          if (strategy === 'greedy') game.eveningChoice('hustle');
          else if (strategy === 'cautious') { game.eveningChoice('winddown'); }
        }
        if (game.phase === 'EVENING_GAME') game.finishEveningGame({ success: true, score: 70, effects: { support: 8, stress: -5 }, summary: 'x' });
        game.sleep();
      }
    }
    return { owed: state.unpaidRent, earned: state.totalEarned, firstLate: state.monthMath.firstOverdueDay || 0, title: monthTitle(state).title, evicted: game.phase === 'GAMEOVER', day: state.day, cash: state.cash, health: state.health, stress: state.stress, gigs: state.gigsCompleted, done: game.phase === 'SUMMARY', otis: { ...(state.otisArc || { stage: 0 }) } };
  } finally { Math.random = orig; }
}

describe('30-day balance bands (Monte Carlo)', () => {
  const N = 120;
  const runs = {};
  for (const strat of ['greedy', 'cautious', 'balanced']) runs[strat] = Array.from({ length: N }, (_, i) => playRun(1000 + i, strat));

  it('every run terminates at SUMMARY or GAMEOVER, never past day 30', () => {
    for (const strat of Object.keys(runs)) for (const r of runs[strat]) {
      expect(r.done || r.evicted).toBe(true);
      expect(r.day).toBeLessThanOrEqual(RUN_LENGTH_DAYS);
    }
  });
  it('the balanced strategy survives most of the time', () => {
    const evictions = runs.balanced.filter((r) => r.evicted).length / N;
    expect(evictions).toBeLessThan(0.35);
  });
  it('greed ends with worse balance than caution', () => {
    const avg = (arr, k) => arr.reduce((a, r) => a + r[k], 0) / arr.length;
    expect(avg(runs.greedy, 'health')).toBeLessThan(avg(runs.cautious, 'health'));
  });
  // Otis's three-beat story (game/otis.js, publisher polish 2026-10-12) is reachable in an ordinary
  // month: every strategy meets him early, and the careful ones see the whole arc.
  it('Otis: met by day 10 in nearly every run, and the arc completes in most', () => {
    for (const strat of Object.keys(runs)) {
      const met = runs[strat].filter((r) => r.otis.stage > 1 || (r.otis.stage === 1 && r.otis.day <= 10)).length / N;
      expect(met, strat).toBeGreaterThan(0.9);
    }
    expect(runs.balanced.filter((r) => r.otis.stage === 3).length / N).toBeGreaterThan(0.6);
  });
  it('the evening loop moves outcomes measurably without deciding them', () => {
    const avg = (arr, k) => arr.reduce((a, r) => a + r[k], 0) / arr.length;
    const dh = avg(runs.cautious, 'health') - avg(runs.balanced, 'health');
    expect(Math.abs(dh)).toBeGreaterThan(1);
    // Was < 45 at 44.8-44.9. Reviewer Q8 (2026-12-03): specialist jobs no longer go to a client you
    // let down, which moved this to 45.8 (bisected to game/mastery.js alone). The band still says
    // the evening loop matters without deciding the month; it is not a target.
    expect(Math.abs(dh)).toBeLessThan(47);
  });
});

// Replayability: every month twist must stay a fair month, not a trap. Same balanced strategy,
// each twist on its own; the band is a little wider than the base game's because a twist is
// supposed to make some months harder.
describe('every month twist is survivable (2026-10-02)', () => {
  for (const t of MONTH_TWISTS) {
    it(`${t.id}: the balanced strategy usually survives`, () => {
      const N = 60;
      const runs = Array.from({ length: N }, (_, i) => playRun(5000 + i, 'balanced', t.id));
      for (const r of runs) expect(r.done || r.evicted).toBe(true);
      expect(runs.filter((r) => r.evicted).length / N).toBeLessThan(0.45);
    }, 20_000);   // 60 full months: ~3-4 s alone, past vitest's 5 s default on a loaded machine (2026-12-20)
  }
});

// Month types (game/month.js, 2026-11-10). Steady is the bands above, untouched. Tight and Brutal
// must be harder in that order, and Tight must still be winnable by a careful player.
describe('month types change how the month ends', () => {
  const N = 80;
  const rate = (id, strat) => {
    const m = MONTH_TYPES.find((x) => x.id === id);
    const runs = Array.from({ length: N }, (_, i) => playRun(9000 + i, strat, null, { monthType: id, cash: m.cash }));
    for (const r of runs) expect(r.done || r.evicted).toBe(true);
    const avg = (k) => Math.round(runs.reduce((x, r) => x + r[k], 0) / N);
    return { evicted: runs.filter((r) => r.evicted).length / N, cash: avg('cash'), earned: avg('earned'), everLate: runs.filter((r) => r.firstLate).length / N, endOwing: runs.filter((r) => r.owed > 0).length / N };
  };
  const table = {};
  for (const id of ['steady', 'tight', 'brutal']) table[id] = { balanced: rate(id, 'balanced'), cautious: rate(id, 'cautious'), greedy: rate(id, 'greedy') };
  it('reports the rates (visible in the test output)', () => { console.log('month types', JSON.stringify(table)); });
  it('Steady cannot be lost by a player who keeps working (the game as it shipped)', () => {
    for (const strat of ['balanced', 'cautious', 'greedy']) expect(table.steady[strat].evicted, strat).toBe(0);
  });
  it('Tight: careful play still makes it, careless play falls behind on rent', () => {
    expect(table.tight.balanced.evicted).toBeLessThan(0.15);
    expect(table.tight.cautious.evicted).toBeLessThan(0.1);
    expect(table.tight.greedy.everLate).toBeGreaterThan(0.3);
  });
  it('Brutal: even careful play is often late, and careless play is often evicted', () => {
    expect(table.brutal.balanced.everLate).toBeGreaterThan(0.2);
    expect(table.brutal.greedy.evicted).toBeGreaterThan(0.25);
    expect(table.brutal.cautious.evicted).toBeLessThan(0.3);   // still winnable
  });
  it('each step up is harder than the last, for every way of playing', () => {
    for (const strat of ['balanced', 'cautious', 'greedy']) {
      expect(table.tight[strat].cash, strat).toBeLessThan(table.steady[strat].cash);
      expect(table.brutal[strat].everLate, strat).toBeGreaterThanOrEqual(table.tight[strat].everLate);
    }
  });
});
