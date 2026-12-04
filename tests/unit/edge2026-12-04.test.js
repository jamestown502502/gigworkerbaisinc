// Edge cases, second round (2026-12-04): closing or interrupting the game must never charge twice,
// lose money already paid, or undo bad luck.
import { describe, expect, it } from 'vitest';
import { makeGame, withRandom } from './helpers.js';
import { fakeCtx } from './setup.js';
import { GameState } from '../../src/engine/state.js';
import { Game, RENT, PHONE } from '../../src/game/loop.js';
import { EVENTS, rollDailyEvents } from '../../src/game/events.js';
import { GIG_TEMPLATES } from '../../src/game/gigs.js';

/** Close the tab and open the game again: only what was saved survives. */
function reload() {
  const state = new GameState();
  const game = new Game(state);
  game.ctx = fakeCtx();
  game.setPhase = function (next) { this.phase = next; };
  return { game, state };
}

const billsNight = (over = {}) => {
  const { game, state } = makeGame({ cash: 2000, day: 8, daysUntilBills: 0, ...over });
  game.goEvening();
  return { game, state };
};

describe('bills night survives a reload', () => {
  it('a bill already paid stays paid and is not charged again', () => {
    const a = billsNight();
    a.game.payBill('rent');
    a.game.payBill('phone');
    const cash = a.state.cash;
    const b = reload();
    expect(b.game.billsOpen).toBe(true);
    expect(b.game.phase).toBe('EVENING');
    b.game.payBill('rent');
    b.game.payBill('phone');
    expect(b.state.cash).toBe(cash);
  });
  it('rent paid early is still ticked after a reload', () => {
    const a = billsNight({ rentPrepaid: true });
    a.state.save();
    const b = reload();
    expect(b.game.billsPaid.rent).toBe(true);
  });
  it('part of the rent already paid still counts', () => {
    const a = billsNight({ cash: 400 });
    a.game.payRentPartial(300);
    const owed = a.game.billAmount('rent');
    expect(reload().game.billAmount('rent')).toBe(owed);
  });
  it('the weekly wrap-up is not skipped, so the week still advances', () => {
    const a = billsNight();
    for (const k of ['rent', 'phone', 'food']) a.game.payBill(k);
    a.game.closeBills();
    const week = a.state.weekNumber;
    const b = reload();
    expect(b.game.wrapUpOpen).toBe(true);
    b.game.finishWrapUp();
    expect(b.state.weekNumber).toBe(week + 1);
    expect(reload().game.wrapUpOpen).toBe(false);
  });
});

describe('bad luck survives a reload', () => {
  const car = () => EVENTS.find((e) => e.id === 'car-trouble');
  const morning = () => {
    const { game, state } = makeGame({ cash: 500, day: 4 });
    state.owedCards = { day: 4, events: ['car-trouble'] };
    state.save();
    return { game, state };
  };
  it('an unanswered costly morning card comes back', () => {
    morning();
    const b = reload();
    expect(b.game.eventQueue.map((e) => e.id)).toContain('car-trouble');
  });
  it('once answered it does not come back', () => {
    morning();
    const b = reload();
    b.game.eventQueue = [];
    b.game.activeEvent = { ...car() };
    b.game.chooseEventOption(car().choices[0]);
    expect(reload().game.eventQueue.map((e) => e.id)).not.toContain('car-trouble');
  });
  it('a second tap queued behind the first cannot pay twice', () => {
    const { game, state } = makeGame({ cash: 500 });
    game.activeEvent = { ...car() };
    game.chooseEventOption(car().choices[0]);
    game.chooseEventOption(car().choices[0]);
    expect(state.cash).toBe(350);
  });
  it('a fumbled challenge cannot be undone by closing on the result card', () => {
    const t = GIG_TEMPLATES.find((x) => x.hasQTE && x.choiceTree === 'dogWalking');
    const { game, state } = makeGame({ energy: 100 });
    const gig = { title: t.title, type: t.type, payout: 50, hours: 2, risk: 0, location: 'safe', skillReq: t.skillReq, hasQTE: true, choiceTree: t.choiceTree, clientReliability: 5, client: 'Kip', remote: true };
    state.todayGigs = [gig];
    withRandom([0.9], () => game.acceptGig(gig));
    game.node = null;
    game.pendingOutcome = null;
    game.afterChoices();
    game.qteIntroHold = false;
    game.qteReadyT = 99;
    game.qte.update = function () { this.done = true; this.result = { success: false, score: 0 }; };
    game.update(1 / 60);
    const cash = state.cash;
    const b = reload();
    expect(b.state.gigsCompleted).toBe(1);
    expect(b.game.phase).toBe('RESULTS');
    expect(b.state.cash).toBeGreaterThan(cash);   // the fumbled job paid its reduced pay, once
    expect(b.state.todayGigs.some((g) => g.title === gig.title && g.client === 'Kip')).toBe(false);
    expect(reload().state.gigsCompleted).toBe(1);
  });
  it('being too sick to work is not cured by reopening', () => {
    const { game, state } = makeGame({ health: 0 });
    game.beginMorning();
    expect(game.restDay).toBe(true);
    expect(reload().game.restDay).toBe(true);
    expect(state.health).toBeGreaterThan(0);
  });
});

describe('the same bad event does not repeat day after day', () => {
  it('a harmful event just seen is left out for three days', () => {
    const { state } = makeGame({ day: 5 });
    state.eventSeen = { 'phone-dies': 4 };
    for (let i = 0; i < 400; i++) expect(rollDailyEvents(state).map((e) => e.id)).not.toContain('phone-dies');
  });
});

describe('phone cut with no money', () => {
  it('says how to get out', () => {
    const { game } = makeGame({ phoneCut: true, unpaidPhone: PHONE, cash: 0 });
    game.goBrowse();
    expect(game.message).toMatch(/side hustle/i);
  });
});
