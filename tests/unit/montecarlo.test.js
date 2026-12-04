// Reviewer Q20 / Q11 / Q17 (2026-12-03): a 1,080-run Monte Carlo over every month type x
// background x twist (12 runs a cell: four ways of playing, three seeds, the six side goals in
// turn). It looks for what a scripted e2e cannot: unwinnable spirals, NaN or Infinity anywhere the
// month-end screens read, negative or non-finite cash after any step, and runs that never end.
// The numbers it reports (evictions, goals met, Pro reach, titles) are printed, not banded: the
// bands live in balance.test.js. Only the integrity checks are asserted here.
import { describe, it, expect } from 'vitest';
import { makeGame, seededRandom } from './helpers.js';
import { generateDailyGigs } from '../../src/game/gigs.js';
import { RUN_LENGTH_DAYS } from '../../src/engine/state.js';
import { MONTH_TWISTS, SIDE_GOALS } from '../../src/game/twists.js';
import { MONTH_TYPES, applyMonthStart } from '../../src/game/month.js';
import { BACKGROUNDS, applyBackgroundStart, monthInsights, rentForecast } from '../../src/game/depth.js';
import { TRADES, monthTitle } from '../../src/game/mastery.js';
import { appReport } from '../../src/game/app.js';
import { storyEnding, storyOf } from '../../src/game/story.js';
import { listingRate } from '../../src/game/pay.js';
import { monthMath } from '../../src/ui/screens.js';
import { UPGRADES } from '../../src/game/loop.js';

const BAD = /NaN|Infinity|undefined/;

/** Every string or number reachable in a month-end object, flattened. */
function leaves(v, out = []) {
  if (v === null || v === undefined) return out;
  if (typeof v === 'number' || typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (typeof v === 'object') Object.values(v).forEach((x) => leaves(x, out));
  return out;
}

/**
 * One month. `strategy`: balanced / cautious / greedy (the balance.test.js players) or adaptive
 * (a normal player: best estimated $/h it can afford, rests when tired, winds down when stressed),
 * or { only: tree } (takes every job, but only that trade's go well), or 'spread' (takes the job of
 * the trade it has done least).
 */
function playMonth(seed, strategy, setup) {
  const rnd = seededRandom(seed);
  const orig = Math.random;
  Math.random = rnd;
  const problems = [];
  try {
    const { game, state } = makeGame({ characterCreated: true, ...setup });
    applyMonthStart(state);        // what finishCreator does for a new run (game/loop.js)
    applyBackgroundStart(state);
    const startCash = state.cash;
    state.todayGigs = generateDailyGigs(state);
    const only = typeof strategy === 'object' ? strategy.only : null;
    const greedy = strategy === 'greedy';
    let guard = 0, proDay = 0, idleRun = 0, longestIdle = 0, lastDay = state.day, gigsAtDayStart = 0;
    const check = (where) => {
      for (const k of ['cash', 'energy', 'health', 'stress', 'reputation', 'totalEarned']) {
        if (!Number.isFinite(state[k])) problems.push(`${where}: ${k}=${state[k]}`);
      }
      if (state.cash < 0) problems.push(`${where}: cash ${state.cash}`);
    };
    while (game.phase !== 'SUMMARY' && game.phase !== 'GAMEOVER' && guard++ < 6000) {
      if (state.day !== lastDay) {
        idleRun = state.gigsCompleted === gigsAtDayStart ? idleRun + 1 : 0;
        longestIdle = Math.max(longestIdle, idleRun);
        gigsAtDayStart = state.gigsCompleted;
        lastDay = state.day;
      }
      if (!proDay && Object.values(state.mastery || {}).some((n) => n >= 5)) proDay = state.day;
      if (game.phase === 'MORNING') {
        let spins = 0;
        while (!game.morningReady && spins++ < 200) {
          if (game.ticker.idx < game.ticker.lines.length) game.ticker.idx += 1;
          else if (game.activeEvent && game.activeEvent.choices) {
            const opts = game.activeEvent.choices.filter((o) => !(o.disabled && o.disabled(state)));
            game.chooseEventOption(opts[greedy ? 0 : opts.length - 1]);
          } else game.startNextEvent();
        }
        if (!game.morningReady) { problems.push(`day ${state.day}: morning never became ready`); break; }
        if (game.restDay) { game.goEvening(); continue; }
        if (state.unpaidRent > 0 && state.cash >= state.unpaidRent) game.payDebt('rent');
        if (state.phoneCut && state.cash >= state.unpaidPhone) game.payDebt('phone');
        // The adaptive player works toward the side goal it was given.
        if (strategy === 'adaptive' && state.sideGoal === 'laptop' && state.cash >= 400) game.buyUpgrade(UPGRADES.find((u) => u.name === 'Laptop'));
        game.goBrowse();
        if (game.phase !== 'BROWSE') game.goEvening();
      } else if (game.phase === 'BROWSE') {
        const open = state.todayGigs.filter((g) => game.canAffordGig(g).ok);
        const minEnergy = greedy ? 0 : strategy === 'cautious' ? 45 : 25;
        let pick;
        if (strategy === 'adaptive') pick = open.sort((a, b) => listingRate(b, state) - listingRate(a, state))[0];
        else if (strategy === 'spread') pick = open.filter((g) => ((state.mastery || {})[g.choiceTree] || 0) < 4).sort((a, b) => ((state.mastery || {})[a.choiceTree] || 0) - ((state.mastery || {})[b.choiceTree] || 0))[0];
        else if (only) pick = open.find((g) => g.choiceTree === only) || open.sort((a, b) => b.payout - a.payout)[0];
        else pick = open.sort((a, b) => b.payout - a.payout)[0];
        if (!pick || state.energy < minEnergy) { game.goEvening(); continue; }
        game.acceptGig(pick);
        if (game.phase === 'TRAVEL') game.startGig();
      } else if (game.phase === 'GIG') {
        const tree = state.activeGig?.gig?.choiceTree;
        const well = only ? tree === only : strategy === 'spread' ? rnd() < 0.9 : rnd() < (state.stress > 70 ? 0.4 : 0.7);
        if (game.qteKind === 'ei') game.finishEIGame({ success: only ? well : rnd() < (strategy === 'cautious' ? 0.8 : 0.5), score: 60, effects: { rep: 0.2 }, summary: 'x' });
        else if (game.qteKind === 'skill') game.finishGig({ success: well, score: 60 });
        else if (game.pendingOutcome) game.continueOutcome();
        else if (game.node) game.choose(game.node.choices[greedy ? 0 : 1 % game.node.choices.length]);
        else game.afterChoices();
      } else if (game.phase === 'RESULTS') {
        game.continueFromResults();
      } else if (game.phase === 'EVENING') {
        if (game.ping && !game.ping.resolved) game.resolvePing(greedy ? 'accept' : 'decline');
        if (game.billsOpen) { for (const k of ['rent', 'phone', 'food']) game.payBill(k); game.closeBills(); }
        if (game.wrapUpOpen) game.finishWrapUp();
        if (state.eveningDoneDay !== state.day) {
          if (greedy) game.eveningChoice('hustle');
          else if (strategy === 'cautious' || (strategy === 'adaptive' && (state.stress > 60 || ['rested'].includes(state.sideGoal) || state.background === 'nightowl'))) game.eveningChoice('winddown');
        }
        if (game.phase === 'EVENING_GAME') game.finishEveningGame({ success: true, score: 70, effects: { support: 8, stress: -5 }, summary: 'x' });
        game.sleep();
      }
      check(`day ${state.day} ${game.phase}`);
    }
    const done = game.phase === 'SUMMARY', evicted = game.phase === 'GAMEOVER';
    if (!done && !evicted) problems.push(`stuck in ${game.phase} on day ${state.day} (guard ${guard})`);
    // Everything the month-end screens read, with the same state the player would see.
    const texts = leaves([monthMath(state), appReport(state), monthInsights(state), rentForecast(state, 600), storyEnding(state)]);
    for (const t of texts) if ((typeof t === 'number' && !Number.isFinite(t)) || (typeof t === 'string' && BAD.test(t))) problems.push(`month-end text: ${String(t).slice(0, 90)}`);
    const goal = SIDE_GOALS.find((g) => g.id === state.sideGoal);
    return {
      done, evicted, day: state.day, cash: state.cash, startCash, earned: state.totalEarned, problems,
      everLate: !!(state.monthMath?.firstOverdueDay), phoneCutAtEnd: !!state.phoneCut, longestIdle,
      sideGoal: !!(goal && (state.sideGoalDone || goal.check(state))), storyGoal: !!storyOf(state).goal.check(state),
      title: monthTitle(state).title, proDay,
      steadyTrades: Object.values(state.mastery || {}).filter((n) => n >= 2).length,
    };
  } finally { Math.random = orig; }
}

const STRATS = ['balanced', 'cautious', 'greedy', 'adaptive'];
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);

describe('Monte Carlo: 3 month types x 5 backgrounds x 6 twists (reviewer Q20)', () => {
  const runs = [];
  let seed = 70000, cell = 0;
  for (const m of MONTH_TYPES) for (const b of BACKGROUNDS) for (const t of MONTH_TWISTS) {
    cell += 1;
    for (let i = 0; i < 12; i++) {
      const strategy = STRATS[i % 4];
      // Shifted per cell so every side goal meets every way of playing equally often.
      const sideGoal = SIDE_GOALS[(i + cell) % SIDE_GOALS.length].id;
      runs.push({ month: m.id, background: b.id, twist: t.id, strategy, sideGoalId: sideGoal, ...playMonth(seed++, strategy, { monthType: m.id, background: b.id, twist: t.id, sideGoal }) });
    }
  }

  it('reports what it found (visible in the test output)', () => {
    const by = (key) => {
      const out = {};
      for (const r of runs) {
        const k = typeof key === 'function' ? key(r) : r[key];
        const o = (out[k] = out[k] || { n: 0, evicted: 0, late: 0, side: 0, story: 0, cash: 0 });
        o.n += 1; o.evicted += r.evicted; o.late += r.everLate; o.side += r.sideGoal; o.story += r.storyGoal; o.cash += r.cash;
      }
      for (const o of Object.values(out)) {
        o.evicted = pct(o.evicted, o.n); o.late = pct(o.late, o.n); o.side = pct(o.side, o.n); o.story = pct(o.story, o.n); o.cash = Math.round(o.cash / o.n);
      }
      return out;
    };
    // Unwinnable spirals: a cell (month x background x twist) where even the careful players were evicted every time.
    const cells = {};
    for (const r of runs) if (r.strategy === 'cautious' || r.strategy === 'adaptive') {
      const k = `${r.month}/${r.background}/${r.twist}`;
      (cells[k] = cells[k] || []).push(r.evicted);
    }
    const allLost = Object.entries(cells).filter(([, v]) => v.every(Boolean)).map(([k]) => k);
    const adaptive = runs.filter((r) => r.strategy === 'adaptive');
    const report = {
      runs: runs.length,
      problems: runs.reduce((n, r) => n + r.problems.length, 0),
      byMonthStrategy: by((r) => `${r.month}/${r.strategy}`),
      byBackground: by('background'),
      byTwist: by('twist'),
      sideGoalByBackground: by((r) => `${r.background}/${r.sideGoalId}`),
      cellsWhereCarefulPlayAlwaysLost: allLost,
      phoneCutAtEnd: pct(runs.filter((r) => r.phoneCutAtEnd && r.done).length, runs.length),
      longestIdleStreaks: runs.filter((r) => r.longestIdle >= 5).map((r) => `${r.month}/${r.background}/${r.twist}/${r.strategy}: ${r.longestIdle} days`),
      adaptiveProReach: { runs: adaptive.length, reachedPro: pct(adaptive.filter((r) => r.proDay).length, adaptive.length),
        medianProDay: adaptive.filter((r) => r.proDay).map((r) => r.proDay).sort((a, b) => a - b)[Math.floor(adaptive.filter((r) => r.proDay).length / 2)] || null },
      titles: [...new Set(runs.map((r) => r.title))].sort(),
    };
    console.log('montecarlo', JSON.stringify(report));
    expect(report.runs).toBe(1080);
  });

  it('every run ends at the summary or an eviction, by day 30, with no stuck loop', () => {
    for (const r of runs) {
      expect(r.done || r.evicted, `${r.month}/${r.background}/${r.twist}/${r.strategy}`).toBe(true);
      expect(r.day).toBeLessThanOrEqual(RUN_LENGTH_DAYS);
    }
  });

  it('cash stays a finite number at or above $0 after every step, and no month-end text reads NaN, Infinity or undefined', () => {
    const all = runs.flatMap((r) => r.problems.map((p) => `${r.month}/${r.background}/${r.twist}/${r.strategy}: ${p}`));
    expect(all.slice(0, 10)).toEqual([]);
  });

  it('no background starts a hard month with more cash than the month type gives (reviewer Q12)', () => {
    for (const r of runs) expect(r.startCash, `${r.month}/${r.background}`).toBeLessThanOrEqual(MONTH_TYPES.find((m) => m.id === r.month).cash);
  });

  // Q11: are all 16 end-of-month titles reachable? Any of the 1,080 months above counts; on top,
  // a player set on one trade (takes any job to pay rent, but only that trade's go well), a player
  // who spreads out on purpose, and one who does nothing well. The "set on one trade" player is a
  // harsh proxy (failing every other job keeps their stars low), so a trade it misses can still be
  // reached by the ordinary players above.
  it('each of the 14 trade titles, Jack of All Trades and The Newcomer is reached by some player', () => {
    const seen = {};
    for (const r of runs) seen[r.title] = seen[r.title] || `${r.month}/${r.background}/${r.twist}/${r.strategy}`;
    for (const tree of Object.keys(TRADES)) {
      for (let i = 0; i < 4 && !seen[TRADES[tree].title]; i++) {
        // Creative trades as the Art School Dropout, the background made for them (creative opens at 1 star).
        const background = ['creativeGig', 'photoGig'].includes(tree) ? 'artschool' : 'fresh';
        const r = playMonth(81000 + i, { only: tree }, { monthType: 'steady', background, twist: 'touristSeason', sideGoal: 'savings' });
        if (r.title === TRADES[tree].title) seen[r.title] = `only ${tree}, try ${i + 1}`;
      }
    }
    for (let i = 0; i < 4 && !seen['Jack of All Trades']; i++) {
      if (playMonth(82000 + i, 'spread', { monthType: 'steady', twist: 'appBoom', sideGoal: 'savings' }).title === 'Jack of All Trades') seen['Jack of All Trades'] = `spread, try ${i + 1}`;
    }
    if (!seen['The Newcomer'] && playMonth(83000, { only: 'none' }, { monthType: 'steady' }).title === 'The Newcomer') seen['The Newcomer'] = 'nothing done well';
    const want = [...Object.values(TRADES).map((t) => t.title), 'Jack of All Trades', 'The Newcomer'];
    console.log('titles reached', JSON.stringify(seen));
    expect(want.filter((t) => !seen[t])).toEqual([]);
  });
});
