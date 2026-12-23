// Career balance (2026-12-23). Whole careers, up to five months each, for two kinds of player:
// - sensible: takes the best job it has the energy for, rests, pays bills, buys the tools that pay
//   for themselves, handles surprises when it can, and moves up only with a cushion left over.
// - careless: works itself flat, chases the biggest number, hustles every night, fumbles more.
// Bands, not point values. CAREERS=n runs more; CAREER_REPORT=1 prints the table.
import { describe, it, expect } from 'vitest';
import { makeGame, seededRandom } from './helpers.js';
import { UPGRADES, CONSUMABLES } from '../../src/game/loop.js';
import { startCareer, moveCheck, furnitureOpen, HOMES, ALL_CAREER_JOBS } from '../../src/game/career.js';
import { generateDailyGigs, gigEnergyCost, travelCost } from '../../src/game/gigs.js';

// Tuning: CAREER_TUNE='{"room":{"pay":0.4},"jobs":{"uptown":0.7}}' tries numbers without editing the game.
const TUNE = JSON.parse(process.env.CAREER_TUNE || '{}');
for (const h of HOMES) Object.assign(h, TUNE[h.id] || {});
for (const j of ALL_CAREER_JOBS) j.payout = j.payout.map((v) => v * (TUNE.jobs?.[j.district] || 1));

const MONTHS = 5;
const TOOLS = ['Work Gloves', 'Better Shoes', 'Tool Belt', 'Bike', 'Laptop'];

function playDay(game, s, kind, rnd) {
  const sensible = kind === 'sensible';
  if (game.phase === 'MORNING') {
    while (!game.morningReady) {
      if (game.ticker.idx < game.ticker.lines.length) game.ticker.idx += 1;
      else if (game.activeEvent?.choices) {
        const opts = game.activeEvent.choices.filter((o) => !(o.disabled && o.disabled(s)));
        game.chooseEventOption(opts[sensible && s.cash < 150 ? opts.length - 1 : 0]);
      } else game.startNextEvent();
    }
    if (game.restDay) { game.goEvening(); return; }
    if (s.unpaidRent > 0 && s.cash >= s.unpaidRent) game.payDebt('rent');
    if (s.phoneCut && s.cash >= s.unpaidPhone) game.payDebt('phone');
    if (s.hungry && s.cash > 60) game.buyUpgrade(CONSUMABLES[0]);
    const spare = s.cash - game.billsDueTotal() * (1 - s.daysUntilBills / 9);
    if (sensible) {
      const tool = UPGRADES.find((u) => TOOLS.includes(u.name) && !s.upgradesOwned.includes(u.name) && spare > u.cost + 80);
      if (tool) game.buyUpgrade(tool);
      const piece = furnitureOpen(s).find((f) => spare > f.cost + 900);
      if (piece) game.buyFurniture(piece.id);
    }
    game.goBrowse();
    if (game.phase !== 'BROWSE') game.goEvening();
  } else if (game.phase === 'BROWSE') {
    const can = s.todayGigs.filter((g) => game.canAffordGig(g).ok);
    const worth = (g) => sensible ? g.payout * (1 - g.risk / 150) / (gigEnergyCost(g, s) + travelCost(g, s) + 4) : g.payout;
    const pick = can.sort((a, b) => worth(b) - worth(a))[0];
    if (!pick || s.energy < (sensible ? 30 : 0)) { game.goEvening(); return; }
    game.acceptGig(pick);
    if (game.phase === 'TRAVEL') game.startGig();
  } else if (game.phase === 'GIG') {
    const skill = (sensible ? 0.72 : 0.45) - (s.stress > 70 ? 0.25 : 0);
    if (game.qteKind === 'ei') game.finishEIGame({ success: rnd() < skill, score: 60, effects: { rep: 0.2 }, summary: 'x' });
    else if (game.qteKind === 'skill') game.finishGig({ success: rnd() < skill, score: 60 });
    else if (game.pendingOutcome) game.continueOutcome();
    else if (game.node) game.choose(game.node.choices[sensible ? Math.floor(rnd() * game.node.choices.length) : 0]);
    else game.afterChoices();
  } else if (game.phase === 'RESULTS') game.continueFromResults();
  else if (game.phase === 'EVENING') {
    if (game.ping && !game.ping.resolved) game.resolvePing(sensible ? 'decline' : 'accept');
    if (game.billsOpen) {
      for (const k of ['rent', 'phone', 'food']) game.payBill(k);
      if (sensible && !game.billsPaid.rent) game.payRentPartial();
      game.closeBills();
    }
    if (game.wrapUpOpen) game.finishWrapUp();
    if (s.eveningDoneDay !== s.day) game.eveningChoice(!sensible ? 'hustle' : s.stress > 35 ? 'winddown' : 'checkin');
    if (game.phase === 'EVENING_GAME') game.finishEveningGame({ success: true, score: 70, effects: { support: 8, stress: -5 }, summary: 'x' });
    game.sleep();
  }
}

function playCareer(seed, kind) {
  const rnd = seededRandom(seed), orig = Math.random;
  Math.random = rnd;
  try {
    const { game, state: s } = makeGame();
    startCareer(s);
    s.todayGigs = generateDailyGigs(s);
    const out = { evictions: 0, months: [], apartmentIn: 0 };
    for (let m = 1; m <= MONTHS; m++) {
      let guard = 0;
      while (game.phase !== 'SUMMARY' && game.phase !== 'GAMEOVER' && guard++ < 5000) playDay(game, s, kind, rnd);
      const home = s.career.home, evicted = game.phase === 'GAMEOVER';
      out.months.push({ home, evicted, cash: Math.round(s.cash), earned: Math.round(s.totalEarned), late: !!s.monthMath.firstOverdueDay, canMove: !evicted && moveCheck(s).ok });
      if (s.career.finished && !out.finishedIn) out.finishedIn = m;
      if (evicted) { out.evictions += 1; game.moveDown(); continue; }
      // a cushion: one week of the next rent on top of the move, unless careless
      if (moveCheck(s).ok && (kind === 'careless' || s.cash >= moveCheck(s).cost + 300)) { game.moveUp(); if (s.career.home === 'apartment') out.apartmentIn = m; }
      else game.stayPut();
    }
    return out;
  } finally { Math.random = orig; }
}

describe('career balance (Monte Carlo)', () => {
  const N = Number(process.env.CAREERS) || 24;
  const runs = Object.fromEntries(['sensible', 'careless'].map((k) => [k, Array.from({ length: N }, (_, i) => playCareer(7000 + i, k))]));
  const share = (k, f) => runs[k].filter(f).length / N;
  if (process.env.CAREER_REPORT) it('report', () => {
    for (const k of Object.keys(runs)) {
      const by = (h) => runs[k].flatMap((r) => r.months.filter((m) => m.home === h));
      const med = (a) => a.length ? a.sort((x, y) => x - y)[a.length >> 1] : null;
      console.log(k, 'first move', share(k, (r) => r.months[0].canMove), 'apartment', share(k, (r) => r.apartmentIn > 0), 'finished', share(k, (r) => r.finishedIn), 'evicted', share(k, (r) => r.evictions > 0),
        'month-1 cash', runs[k].map((r) => r.months[0].cash).sort((a, b) => a - b).filter((_, i) => i % Math.ceil(N / 10) === 0).join(' '),
        ...['room', 'studio', 'apartment'].map((h) => `| ${h} n=${by(h).length} earned ${med(by(h).map((m) => m.earned))} end cash ${med(by(h).map((m) => m.cash))} late ${(by(h).filter((m) => m.late).length / (by(h).length || 1)).toFixed(2)} evicted ${(by(h).filter((m) => m.evicted).length / (by(h).length || 1)).toFixed(2)}`));
    }
  });
  it('a sensible player can afford the first move after one month in half to three quarters of careers', () => {
    expect(share('sensible', (r) => r.months[0].canMove)).toBeGreaterThanOrEqual(0.45);
    expect(share('sensible', (r) => r.months[0].canMove)).toBeLessThanOrEqual(0.8);
  });
  it('...and reaches the apartment within five months in at least 60%', () => {
    expect(share('sensible', (r) => r.apartmentIn > 0)).toBeGreaterThanOrEqual(0.6);
  });
  it('careless play gets evicted sometimes, sensible play rarely', () => {
    expect(share('careless', (r) => r.evictions > 0)).toBeGreaterThan(0.1);
    expect(share('sensible', (r) => r.evictions > 0)).toBeLessThan(share('careless', (r) => r.evictions > 0));
  });
}, 60_000);
