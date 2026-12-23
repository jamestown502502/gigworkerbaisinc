// Career mode (game/career.js, 2026-12-23): months linked through three homes. The rules that matter
// most are about never losing or duplicating money: moves, debts, prepaid rent, eviction, reloads.
import { describe, it, expect } from 'vitest';
import { makeGame } from './helpers.js';
import { GameState } from '../../src/engine/state.js';
import { Game } from '../../src/game/loop.js';
import { HOMES, FURNITURE, startCareer, homeOf, moveCheck, careerRecap, ALL_CAREER_JOBS, furnitureOpen } from '../../src/game/career.js';
import { generateDailyGigs, gigEnergyCost, findTemplate } from '../../src/game/gigs.js';
import { monthTypeOf, rentSurcharge, monthPay, surpriseFor } from '../../src/game/month.js';
import { sleepRecovery } from '../../src/game/loop.js';
import { clientGreeting } from '../../src/game/clients.js';

const [ROOM, STUDIO, APT] = HOMES;
/** A career standing on the day-30 screen of `home`. */
function atMonthEnd(home = 'room', over = {}) {
  const { game, state } = makeGame({ day: 30 });
  startCareer(state);
  state.career.home = home;
  Object.assign(state, over);
  game.phase = 'EVENING';
  game.sleep();
  expect(game.phase).toBe('SUMMARY');
  return { game, state };
}
/** Close the game and open it again on the same save. */
function reopen() { const state = new GameState(); return { state, game: new Game(state) }; }

describe('homes and the month they make', () => {
  it('three homes, each dearer than the last; the room is the start', () => {
    expect(HOMES.map((h) => h.id)).toEqual(['room', 'studio', 'apartment']);
    expect(HOMES.map((h) => h.rent)).toEqual([600, 800, 1100]);
    expect(ROOM.move).toBe(0);
    expect(APT.move).toBeGreaterThan(STUDIO.move);
    expect(STUDIO.pay).toBeGreaterThan(ROOM.pay);
  });
  it('Quick Month has no career and today\'s numbers', () => {
    const { state } = makeGame();
    expect(state.career).toBe(null);
    expect([monthTypeOf(state).id, rentSurcharge(state), monthPay(state)]).toEqual(['steady', 0, 1]);
  });
  it('a career month sets rent and pay by home, with a surprise every week', () => {
    const { state, game } = makeGame();
    startCareer(state);
    for (const h of HOMES) {
      state.career.home = h.id;
      expect(600 + rentSurcharge(state)).toBe(h.rent);
      expect(monthPay(state)).toBe(h.pay);
      expect(game.rentEarlyAmount()).toBe(h.rent);
    }
    state.day = 4;
    expect(surpriseFor(state)).toBeTruthy();
  });
  it('a save from before careers loads into the same month', () => {
    localStorage.clear();
    localStorage.setItem('gigWorkerState', JSON.stringify({ version: 3, day: 17, cash: 412, characterCreated: true, monthType: 'tight', gigsCompleted: 20 }));
    const { state, game } = reopen();
    expect([state.career, state.day, state.cash, monthTypeOf(state).id, game.phase]).toEqual([null, 17, 412, 'tight', 'MORNING']);
  });
});

describe('moving up', () => {
  it('costs the moving price once, even on a double tap', () => {
    const { game, state } = atMonthEnd('room', { cash: STUDIO.move + 640 });
    game.moveUp(); game.moveUp();
    expect([state.career.home, state.cash, state.day, state.career.month]).toEqual(['studio', 640, 1, 2]);
    expect(state.runComplete).toBe(false);
  });
  it('is refused with a reason when cash is short', () => {
    const { game, state } = atMonthEnd('room', { cash: STUDIO.move - 1 });
    expect(moveCheck(state).ok).toBe(false);
    expect(moveCheck(state).reason).toMatch(/\$1 short/);
    game.moveUp();
    expect([state.career.home, game.phase]).toEqual(['room', 'SUMMARY']);
  });
  it('waits until overdue rent is paid', () => {
    const { game, state } = atMonthEnd('room', { cash: STUDIO.move + 700, unpaidRent: 600, rentOverdueDays: 3 });
    expect(moveCheck(state)).toMatchObject({ ok: false });
    expect(moveCheck(state).reason).toMatch(/rent/);
    game.payDebt('rent');
    game.moveUp();
    expect([state.career.home, state.cash]).toEqual(['studio', 100]);
  });
  it('keeps skills, clients, tools, stars and furniture', () => {
    const { game, state } = atMonthEnd('room', {
      cash: 9000, mastery: { yardWork: 6 }, clientLog: { Marge: { visits: 3, good: 3, bad: 0 } }, repeatClients: ['Marge'], reputation: 3.4,
      upgradesOwned: ['Bike', 'Laptop'], hasBike: true, hasLaptop: true, energyPerTravel: 1, inventory: ['leash'], support: 44,
    });
    state.career.furniture = ['bed'];
    game.moveUp();
    expect(state.mastery).toEqual({ yardWork: 6 });
    expect(state.clientLog.Marge.good).toBe(3);
    expect([state.hasBike, state.hasLaptop, state.energyPerTravel, state.reputation, state.support]).toEqual([true, true, 1, 3.4, 44]);
    expect([state.upgradesOwned, state.inventory, state.career.furniture]).toEqual([['Bike', 'Laptop'], ['leash'], ['bed']]);
  });
  it('gives back rent that was paid early on the old place', () => {
    const { game, state } = atMonthEnd('room', { cash: STUDIO.move, rentPrepaid: true, twist: 'heatwave' });
    game.moveUp();
    expect([state.cash, state.rentPrepaid]).toEqual([600, false]);
  });
  it('keeps a standing booking on its rhythm across the month', () => {
    const c = { client: 'Marge', title: 'Clean Out Garage', payout: 99, every: 5, nextDay: 33 };
    const { game, state } = atMonthEnd('room', { cash: 9000, contracts: [c] });
    game.stayPut();
    expect(state.contracts[0].nextDay).toBe(3);
  });
  it('pays out money still in transit', () => {
    const { game, state } = atMonthEnd('room', { cash: 100, heldCash: 75 });
    game.stayPut();
    expect(state.cash).toBe(175);
  });
  it('is saved whole: closing right after shows the new home and the right cash', () => {
    const { game } = atMonthEnd('room', { cash: STUDIO.move + 50 });
    game.moveUp();
    const again = reopen();
    expect([again.state.career.home, again.state.cash, again.state.day, again.game.phase]).toEqual(['studio', 50, 1, 'MORNING']);
  });
  it('closing on the day-30 screen comes back to it, nothing spent', () => {
    atMonthEnd('room', { cash: 5000 });
    const again = reopen();
    expect([again.game.phase, again.state.cash, again.state.career.home]).toEqual(['SUMMARY', 5000, 'room']);
  });
});

describe('staying', () => {
  it('starts the next month in the same home; debt and prepaid rent follow', () => {
    const { game, state } = atMonthEnd('studio', { cash: 300, unpaidRent: 800, rentOverdueDays: 2, unpaidPhone: 40, phoneCut: true });
    game.stayPut();
    expect([state.career.home, state.day, state.cash, state.unpaidRent, state.rentOverdueDays, state.phoneCut]).toEqual(['studio', 1, 300, 800, 2, true]);
    const b = atMonthEnd('studio', { cash: 300, rentPrepaid: true });
    b.game.stayPut();
    expect([b.state.cash, b.state.rentPrepaid]).toEqual([300, true]);
  });
  it('the same story does not play twice', () => {
    const { game, state } = atMonthEnd('room', { story: { introShown: true, choices: { 6: 0, 13: 1, 20: 0 }, flags: ['x'] }, otisArc: { stage: 3, day: 12 } });
    game.stayPut();
    expect([state.story.choices[6], state.story.introShown, state.otisArc.stage]).toEqual([0, true, 3]);
  });
});

describe('eviction', () => {
  const evict = (home, over = {}) => {
    const { game, state } = makeGame({ day: 21, rentOverdueDays: 13, unpaidRent: 1200, cash: 500, ...over });
    startCareer(state); state.career.home = home; state.cash = over.cash ?? 500;
    game.phase = 'EVENING'; game.sleep();
    expect(game.phase).toBe('GAMEOVER');
    return { game, state };
  };
  it('drops one home and keeps what you can do', () => {
    const { game, state } = evict('apartment', { mastery: { yardWork: 5 }, upgradesOwned: ['Bike'], hasBike: true });
    game.moveDown(); game.moveDown();
    expect([state.career.home, state.day, state.unpaidRent, state.rentOverdueDays, state.career.evictions]).toEqual(['studio', 1, 0, 0, 1]);
    expect([state.mastery.yardWork, state.hasBike]).toEqual([5, true]);
  });
  it('takes the rent owed from your cash first, so not paying is never a way to save', () => {
    const { game, state } = evict('studio', { cash: 3000 });
    game.moveDown();
    expect(state.cash).toBe(1800);
  });
  it('from the room, the month starts again with at least $200', () => {
    const { game, state } = evict('room', { cash: 10 });
    const month = state.career.month;
    game.moveDown();
    expect([state.career.home, state.career.month, state.cash]).toEqual(['room', month, 200]);
  });
  it('closing on the eviction screen comes back to it', () => {
    evict('studio');
    const again = reopen();
    expect(again.game.phase).toBe('GAMEOVER');
    again.game.moveDown();
    expect(again.state.career.home).toBe('room');
  });
});

describe('the ending', () => {
  it('a paid-up month in the apartment finishes the career, and play can go on', () => {
    const { game, state } = atMonthEnd('apartment', { cash: 900, totalEarned: 4000 });
    expect(state.career.finished).toBe(true);
    const r = careerRecap(state);
    expect(r.months).toBe(1);
    expect(r.earned).toBe(4000);
    game.stayPut();
    expect([state.career.home, state.career.finished]).toEqual(['apartment', true]);
    expect(careerRecap(state).earned).toBe(4000);
  });
  it('owing rent does not count as finished', () => {
    const { state } = atMonthEnd('apartment', { unpaidRent: 200, rentOverdueDays: 1 });
    expect(state.career.finished).toBe(false);
  });
  it('a new game ends the career', () => {
    const { game, state } = atMonthEnd('studio');
    game.newGame();
    expect([state.career, game.phase]).toEqual([null, 'CREATE']);
  });
});

describe('districts', () => {
  it('four jobs each, on existing job scenes, with their own clients who greet you', () => {
    for (const d of ['downtown', 'uptown']) expect(ALL_CAREER_JOBS.filter((j) => j.district === d)).toHaveLength(4);
    for (const j of ALL_CAREER_JOBS) {
      expect(findTemplate(j.title)).toBe(j);
      for (const n of j.clients) expect(clientGreeting({}, n), n).toBeTruthy();
    }
  });
  it('only show up once you live there', () => {
    const { state } = makeGame({ reputation: 4 });
    startCareer(state);
    const seen = (home) => { state.career.home = home; const out = new Set(); for (let i = 0; i < 40; i++) for (const g of generateDailyGigs(state)) if (g.district) out.add(g.district); return [...out].sort(); };
    expect(seen('room')).toEqual([]);
    expect(seen('studio')).toEqual(['downtown']);
    expect(seen('apartment')).toEqual(['downtown', 'uptown']);
  });
});

describe('furniture', () => {
  it('opens with each home, is bought once, and is a real help', () => {
    const { game, state } = makeGame({ cash: 5000 });
    startCareer(state); state.cash = 5000;
    expect(furnitureOpen(state)).toEqual([]);
    state.career.home = 'studio';
    expect(furnitureOpen(state)).toHaveLength(3);
    const rest = sleepRecovery(state);
    game.buyFurniture('bed'); game.buyFurniture('bed');
    const bed = FURNITURE.find((f) => f.id === 'bed');
    expect(state.cash).toBe(5000 - bed.cost);
    expect(sleepRecovery(state)).toBe(rest + 6);
    const job = { hours: 3, type: 'physical' };
    const cost = gigEnergyCost(job, state);
    state.career.home = 'apartment';
    game.buyFurniture('washer');
    expect(gigEnergyCost(job, state)).toBe(cost - 3);
  });
  it('cannot be bought before its home', () => {
    const { game, state } = makeGame();
    startCareer(state); state.cash = 5000;
    game.buyFurniture('washer');
    expect([state.cash, state.career.furniture]).toEqual([5000, []]);
  });
});
