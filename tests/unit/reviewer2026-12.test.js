// Reviewer's 20 questions (2026-12-03): one regression test per real bug found, and an automated
// guard for each "already handled" answer that could quietly stop being true.
import { describe, expect, it } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { makeGame, withRandom } from './helpers.js';
import { GameState } from '../../src/engine/state.js';
import { createQTE, shakeOffset, stressEdge, UntangleLeash, MICROGAME_BY_TREE } from '../../src/game/microgames.js';
import { difficultyFactor, ReadClient, READ_CLIENT_SCENARIOS, FACE_WORDS, TEXT_BACK_THREADS, CHECK_IN_THREADS, ThreadGame } from '../../src/game/qte.js';
import { monthMath, MONTH_REVIEW_PAGES } from '../../src/ui/screens.js';
import { appOf, appReport, questStatus, appNight } from '../../src/game/app.js';
import { monthInsights, applyBackgroundStart, BACKGROUNDS, rentForecast } from '../../src/game/depth.js';
import { applyMonthStart, MONTH_TYPES } from '../../src/game/month.js';
import { listingRate, SHIFT_JOBS } from '../../src/game/pay.js';
import { bestPerHour } from '../../src/ui/listings.js';
import { GIG_TEMPLATES } from '../../src/game/gigs.js';
import { specialistGig, TRADES, monthTitle } from '../../src/game/mastery.js';
import { CLIENTS, CLIENT_NAMES } from '../../src/game/clients.js';
import { storyBeatCard } from '../../src/game/story.js';
import { MarketDay, RushShift, MIN_STOCK, stockBudget } from '../../src/game/longform.js';
import { weekPlan } from '../../src/game/week.js';
import { MONTH_TWISTS, SIDE_GOALS } from '../../src/game/twists.js';

const gigOf = (tree, extra = {}) => {
  const t = GIG_TEMPLATES.find((x) => x.choiceTree === tree);
  return { title: t.title, type: t.type, payout: t.payout[1], hours: t.hours[0], risk: 0, location: 'safe', skillReq: t.skillReq, hasQTE: t.hasQTE, choiceTree: tree, outdoor: !!t.outdoor, clientReliability: 5, client: 'Kip', isRepeat: false, standing: 'new', description: '', ...extra };
};

describe('Q1 stress shake vs Reduce Motion', () => {
  const HOT = { stress: 100, energy: 0, health: 0, settings: {} };
  it('Reduce Motion stops the shake in every challenge; the still edge carries the stress instead', () => {
    for (const tree of Object.keys(MICROGAME_BY_TREE)) {
      const q = createQTE({ choiceTree: tree }, { ...HOT, settings: { reduceMotion: true } });
      expect(q.still, tree).toBe(true);
    }
    const still = createQTE({ choiceTree: 'dogWalking' }, { ...HOT, settings: { reduceMotion: true } });
    const moving = createQTE({ choiceTree: 'dogWalking' }, HOT);
    const at = (q, t) => { q.t = t; return q.dogPos(q.dogs[0]); };
    expect(at(still, 0.3)).toEqual(at(still, 1.7));
    expect(at(moving, 0.3)).not.toEqual(at(moving, 1.7));
    expect(stressEdge(still.d)).toBeGreaterThan(0.2);   // the edge shows at this stress
    expect(stressEdge(1)).toBe(0);
  });
  it('difficulty stays bounded when stress, exhaustion, low balance and the toggles stack', () => {
    let worst = 0, worstToggle = 0;
    for (const stress of [0, 50, 70, 100]) for (const energy of [0, 40, 80]) for (const health of [0, 50, 100]) for (const calm of [false, true]) {
      const d = difficultyFactor({ stress, energy, health, calm, settings: {} });
      const dt = difficultyFactor({ stress, energy, health, calm, settings: { reduceTimingPressure: true } });
      expect(dt).toBeLessThanOrEqual(d);
      worst = Math.max(worst, d); worstToggle = Math.max(worstToggle, dt);
    }
    expect(worst).toBeLessThanOrEqual(1.8);
    expect(worstToggle).toBeLessThanOrEqual(1.36 + 1e-9);   // every window at least 1/1.36 of the calm one
  });
});

describe('Q3 UNTANGLE! hitboxes', () => {
  it('no two dog hitboxes overlap at the worst shake, so a tap can only ever land on one dog', () => {
    for (let n = 0; n < 300; n++) {
      const g = new UntangleLeash({ stress: 100, energy: 0, health: 0, settings: {} });
      for (const t of [0, 0.4, 1.1, 2.7, 5]) {
        g.t = t;
        const p = g.dogs.map((d) => g.dogPos(d));
        for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) expect(Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y)).toBeGreaterThan(68);
      }
    }
  });
});

describe('Q4 month review math', () => {
  it('the hours-for-rent line uses this month\'s real rent', () => {
    for (const m of MONTH_TYPES) {
      const s = { totalEarned: 1000, monthMath: { paidHours: 50 }, monthType: m.id, twist: null };
      expect(monthMath(s).weekRent).toBe(600 + m.rent);
      expect(monthMath(s).hoursForRent).toBe(Math.ceil((600 + m.rent) / 20));
    }
    expect(monthMath({ totalEarned: 1000, monthMath: { paidHours: 50 }, twist: 'rentHike' }).weekRent).toBe(660);
  });
  it('zero app jobs, zero own jobs, or no work at all: no NaN or Infinity anywhere', () => {
    const cases = [
      { pickHours: 0, pickPay: 0, otherHours: 0, otherPay: 0 },
      { pickHours: 10, pickPay: 140, otherHours: 0, otherPay: 0 },
      { pickHours: 0, pickPay: 0, otherHours: 12, otherPay: 300 },
    ];
    for (const c of cases) {
      const s = { app: { ...appOf({}), ...c }, monthMath: {}, totalEarned: 0, runComplete: true };
      const r = appReport(s);
      for (const line of r.lines) expect(line).not.toMatch(/NaN|Infinity|undefined/);
      expect(Number.isFinite(r.pickRate) && Number.isFinite(r.otherRate)).toBe(true);
    }
    const only = appReport({ app: { ...appOf({}), pickHours: 10, pickPay: 140 }, monthMath: {} });
    expect(only.lines.join(' ')).toContain('$14.00 an hour');
    const k = monthMath({ totalEarned: 0, monthMath: {} });
    expect(Object.values(k).every((v) => v === null || Number.isFinite(v))).toBe(true);
    for (const line of monthInsights({ monthMath: {}, totalEarned: 0 })) expect(line).not.toMatch(/NaN|Infinity/);
  });
  it('a scam roll on a job run at a loss no longer hands money back off the receipt', () => {
    const { game, state } = makeGame({ cash: 100, energy: 100, twist: null });
    const gig = gigOf('marketDay', { payout: 6, risk: 60, clientReliability: 1 });
    state.todayGigs = [gig];
    expect(game.acceptGig(gig)).toBe(true);
    withRandom([0.01], () => game.finishGig({ success: false, score: 10, items: [{ label: 'Sales (0 items)', amount: 0 }, { label: 'Thrift stock', amount: -30 }] }));
    const r = game.results;
    expect(r.items.some((i) => /Client/.test(i.label))).toBe(false);
    expect(r.total).toBe(r.deltas.cash);
  });
});

describe('Q5 the board rate matches the receipt', () => {
  it('a Pro\'s plain job: the card\'s ~$/h is exactly the receipt\'s per hour', () => {
    for (const tree of Object.keys(TRADES).filter((t) => !SHIFT_JOBS.includes(t))) {
      const { game, state } = makeGame({ cash: 100, energy: 100, twist: null, mastery: { [tree]: 5 } });
      const gig = { ...gigOf(tree), remote: true };
      const shown = listingRate(gig, state);
      state.todayGigs = [gig];
      game.acceptGig(gig);
      game.finishGig(null);
      expect(game.results.net.perHour, tree).toBe(shown);
    }
  });
  it('the BEST $/HOUR badge never goes to a shift job, whose pay is decided in the shift', () => {
    const gigs = [gigOf('rushShift', { payout: 300, hours: 3 }), gigOf('tutoring', { payout: 30, hours: 2 }), gigOf('yardWork', { payout: 40, hours: 3 })];
    expect(bestPerHour(gigs, () => true).choiceTree).toBe('tutoring');
  });
});

describe('Q6 cash cannot be spent twice or conjured', () => {
  it('MARKET! stock comes out of your own cash, and the stall waits until you can buy one item', () => {
    expect(stockBudget({ cash: 12.7 })).toBe(12);
    expect(stockBudget({ cash: 500 })).toBe(30);
    const m = new MarketDay({ stress: 0, energy: 80, health: 100, cash: 12, settings: {} });
    m.toggle(1);   // records, $12
    m.toggle(3);   // board game, $4: over the $12 budget
    expect(m.spent()).toBe(12);
    const { game } = makeGame({ cash: MIN_STOCK - 1, energy: 100 });
    expect(game.canAffordGig(gigOf('marketDay')).ok).toBe(false);
    expect(game.canAffordGig(gigOf('tutoring')).ok).toBe(true);
  });
  it('a story morning that costs money is not open to a player who cannot pay; another choice always is', () => {
    const s = { day: 6, background: 'fresh', cash: 30, story: {} };
    const card = storyBeatCard(s);
    const open = card.choices.filter((c) => !(c.disabled && c.disabled(s)));
    expect(open.length).toBeGreaterThan(0);
    expect(card.choices.find((c) => /\$60/.test(c.text)).disabled(s)).toBe(true);
  });
});

describe('Q7 days 29 and 30', () => {
  it('the two days after the fourth bills night carry no quest that could not be reached', () => {
    expect(questStatus({ weekNumber: 4, weekStats: { gigsDone: 3 }, app: appOf({}) }).none).toBeUndefined();
    expect(questStatus({ weekNumber: 5, weekStats: { gigsDone: 3 } }).none).toBe(true);
    expect(questStatus({ weekNumber: 5, freePlay: true, weekStats: {} }).none).toBeUndefined();
  });
  it('day 30 is counted for the app once, at the summary, and Free Play does not count it again', () => {
    const { game, state } = makeGame({ day: 30, weekNumber: 5, eveningDoneDay: 30 });
    const app = appOf(state);
    app.priorityDrop = true; app.streak = 2; app.lastPickDay = 30;
    game.phase = 'EVENING';
    game.sleep();
    expect(game.phase).toBe('SUMMARY');
    expect(app.dropDays).toBe(1);
    expect(appReport(state).lines.join(' ')).toContain('Your streak stood at 2 of 3');
    game.startFreePlay();
    expect(state.day).toBe(31);
    expect(app.dropDays).toBe(1);
    expect(appNight(state, 0)).toBe('');
  });
});

describe('Q8 specialist jobs come from clients who like you', () => {
  it('a wary or estranged client never asks for you by name', () => {
    const clientLog = { Marge: { visits: 2, good: 0, bad: 2, lastGood: false }, Tony: { visits: 1, good: 0, bad: 1, lastGood: false }, Rosa: { visits: 3, good: 3, bad: 0, lastGood: true } };
    for (const bad of ['Marge', 'Tony']) {
      const s = { day: 3, mastery: { movingHelp: 5 }, clientLog };
      const g = specialistGig(s, GIG_TEMPLATES, (t) => ({ ...gigOf(t.choiceTree), client: bad, standing: 'wary', payout: 90 }), CLIENT_NAMES);
      expect(g.specialist).toBe(true);
      expect(g.client).toBe('Rosa');
      expect(g.standing).toBe('regular');
      expect(g.payout).toBe(Math.round(Math.round(90 / 0.9) * 1.6));
    }
    const none = specialistGig({ day: 3, mastery: { movingHelp: 5 }, clientLog: { Marge: clientLog.Marge } }, GIG_TEMPLATES, (t) => ({ ...gigOf(t.choiceTree), client: 'Marge', standing: 'done' }), CLIENT_NAMES);
    expect(none.client).not.toBe('Marge');
    expect(none.standing).toBe('new');
  });
});

describe('Q9 faces reach a screen reader as words, without naming the feeling', () => {
  const FEELINGS = ['rushed', 'wary', 'lonely', 'embarrassed', 'frustrated', 'grateful', 'suspicious', 'angry'];
  it('every face description is features only', () => {
    for (const w of Object.values(FACE_WORDS)) for (const f of FEELINGS) expect(w.toLowerCase()).not.toContain(f);
  });
  it('the read is revealed in words at the same moments as the picture', () => {
    for (const sc of READ_CLIENT_SCENARIOS) {
      const g = new ReadClient({ eiDecks: {} }, sc);
      expect(g.a11yText()).toBe(`They say: ${sc.line}`);
      g.readT = 0.8;
      expect(g.a11yText()).toContain(`Their face: ${FACE_WORDS[sc.feeling]}`);
      g.readT = 5;
      for (const cue of sc.cues || []) expect(g.a11yText()).toContain(cue);
    }
  });
  it('RUSH! orders and Text Back messages have words too', () => {
    const r = new RushShift({ stress: 0, energy: 80, health: 100, settings: {} });
    for (let i = 0; i < 120 && !r.order; i++) r.update(1 / 60);
    expect(r.a11yText()).toMatch(/^New order: \$[\d.]+ for [\d.]+ miles/);
    const t = new ThreadGame('client', TEXT_BACK_THREADS[0]);
    t.update(2);
    expect(t.a11yText()).toBe(`The client says: ${TEXT_BACK_THREADS[0].msgs[0].text}`);
  });
});

describe('Q12 carry-overs across month types and restarts', () => {
  it('Art School costs $80 on every month type, never a head start', () => {
    for (const m of MONTH_TYPES) {
      const s = { monthType: m.id, background: 'artschool', upgradesOwned: [], weekStats: {} };
      applyMonthStart(s);
      applyBackgroundStart(s);
      expect(s.cash, m.id).toBe(Math.max(0, m.cash - 80));
      expect(s.cash).toBeLessThan(m.cash);
    }
  });
  it('starting over before playing does not count as a run (no free background unlocks)', () => {
    const { game, state } = makeGame({ runNumber: 2, day: 1, gigsCompleted: 0, characterCreated: true });
    game.newGame();
    expect(state.runNumber).toBe(2);
    game.newGame();
    expect(state.runNumber).toBe(2);
    const played = makeGame({ runNumber: 2, day: 9, gigsCompleted: 12 });
    played.game.newGame();
    expect(played.state.runNumber).toBe(3);
    expect(played.state.twist).not.toBe(played.state.lastTwist);
  });
});

describe('Q13 the forecast and the week board', () => {
  it('a Tight month\'s week board marks the surprise-cost morning; Steady has none', () => {
    const bills = { rent: 750, phone: 40, food: 50 };
    const tight = weekPlan({ day: 2, daysUntilBills: 5, monthType: 'tight', unpaidRent: 0, contracts: [] }, bills);
    expect(tight.find((d) => d.day === 4).items.map((i) => i.text)).toContain('Surprise cost');
    const steady = weekPlan({ day: 2, daysUntilBills: 5, monthType: 'steady', unpaidRent: 0, contracts: [] }, bills);
    expect(steady.flatMap((d) => d.items).some((i) => i.text === 'Surprise cost')).toBe(false);
  });
  it('a put-off deposit is in the next forecast', () => {
    const s = { cash: 100, daysUntilBills: 3, paceLog: [], unpaidRent: 110 };
    expect(rentForecast(s, 600 + 110 + 90).line).toContain('$800');
  });
});

describe('Q19 the press kit counts match the code', () => {
  const html = readFileSync(new URL('../../public/presskit/index.html', import.meta.url), 'utf8');
  const num = (re) => { const m = html.match(re); if (!m) throw new Error(`press kit has no ${re}`); return Number(m[1]); };
  it('every count in "What\'s inside"', () => {
    const titles = new Set([...Object.values(TRADES).map((t) => t.title), monthTitle({ mastery: {} }).title,
      monthTitle({ mastery: { movingHelp: 2, yardWork: 2, tutoring: 2, dogWalking: 2 } }).title]);
    expect(num(/(\d+) job challenges/)).toBe(Object.keys(MICROGAME_BY_TREE).length);
    expect(num(/(\d+) job types/)).toBe(GIG_TEMPLATES.length);
    expect(num(/all (\d+) trades/)).toBe(Object.keys(TRADES).length);
    expect(num(/(\d+) titles/)).toBe(titles.size);
    expect(num(/(\d+) backgrounds/)).toBe(BACKGROUNDS.length);
    expect(num(/(\d+) recurring clients/)).toBe(CLIENTS.length);
    expect(num(/(\d+) client reads/)).toBe(READ_CLIENT_SCENARIOS.length);
    expect(num(/(\d+) text threads/)).toBe(TEXT_BACK_THREADS.length);
    expect(num(/(\d+) check-in calls/)).toBe(CHECK_IN_THREADS.length);
    expect(num(/(\d+) month twists/)).toBe(MONTH_TWISTS.length);
    expect(num(/(\d+) side goals/)).toBe(SIDE_GOALS.length);
    expect(num(/(\d+) month types/)).toBe(MONTH_TYPES.length);
    expect(html).toContain(`${['zero', 'one', 'two', 'three', 'four', 'five', 'six'][MONTH_REVIEW_PAGES.length]}-page month review`);
  });
  it('every accessibility setting it names exists in Settings, and the zip size is right', () => {
    const screens = readFileSync(new URL('../../src/ui/screens.js', import.meta.url), 'utf8');
    for (const [copy, toggle] of [['Large Text', 'Large Text'], ['Reduce Motion', 'Reduce Motion'], ['widens every timing window', 'Reduce Timing Pressure']]) {
      expect(html).toContain(copy);
      expect(screens).toContain(`toggleRow(ctx, 196, y, '${toggle}'`);
    }
    const mb = num(/zip, ([\d.]+) MB/);
    const real = statSync(new URL('../../public/presskit/side-hustle-city-press-kit.zip', import.meta.url)).size / 1e6;
    expect(Math.abs(mb - real)).toBeLessThan(0.1);
    expect(html).not.toMatch(/four rounds of paid external QA/);
  });
});

describe('Q10 the service worker never touches the save', () => {
  it('the worker only manages its own caches, under the name the offline test opens', () => {
    const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
    expect(sw).toContain("const CACHE_NAME = 'gigworker-v1';");
    expect(sw).not.toMatch(/localStorage|indexedDB/);
    // a new worker deletes only OTHER caches, and the save lives in localStorage, out of its reach
    expect(sw).toMatch(/keys\.filter\(\(k\) => k !== CACHE_NAME\)/);
    const s = new GameState();
    expect(Object.keys(JSON.parse(JSON.stringify(s)))).toContain('day');
  });
});
