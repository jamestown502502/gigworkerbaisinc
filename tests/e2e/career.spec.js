// Career mode (game/career.js, 2026-12-23) on the real page: every new screen is readable at both
// text sizes, and a career can be started, moved up, evicted and finished by tapping.
import { test, expect } from './fixtures.js';
import { boot, auditText, tapLabel, phase, step, settleMorning } from './helpers.js';

const ALL_FURNITURE = ['bed', 'desk', 'records', 'washer', 'cabinet', 'sofa'];
const career = (home, over = {}) => ({ home, month: 2, furniture: [], evictions: 0, finished: false, log: [], ...over });
const save = (home, over = {}, c = {}) => ({ tutorialSeen: true, characterCreated: true, day: 12, cash: 1840, gigsCompleted: 20, career: career(home, c), ...over });
const month = (home) => ({ home, earned: 7975, gigs: 70, rent: 2400, title: 'The Mover', evicted: false });

// A player who has never started: without characterCreated the loader takes a save for one mid-run.
const NEW = { tutorialSeen: true, characterCreated: false };

const SCREENS = {
  'creator career': [NEW, null],
  'creator quick': [{ ...NEW, startMode: 'quick' }, null],
  'room morning': [save('room'), null],
  'studio morning': [save('studio', { upgradesOwned: ['Bike', 'Laptop', 'Tool Belt', 'Better Shoes', 'Work Gloves', 'Phone Upgrade'] }, { furniture: ['bed', 'desk', 'records'] }), null],
  'apartment morning, furnished': [save('apartment', { upgradesOwned: ['Bike', 'Laptop', 'Tool Belt', 'Better Shoes', 'Work Gloves', 'Phone Upgrade', 'Sturdy Leash'] }, { furniture: ALL_FURNITURE }), null],
  'furniture shop': [save('apartment', {}, { furniture: ['bed'] }), () => { const g = window.__game; g.shopOpen = true; g.shopTab = 'home'; }],
  'uptown listings': [save('apartment'), () => { window.__game.phase = 'BROWSE'; }],
  'day 30, can move': [save('room', { day: 30, runComplete: true, cash: 4100 }), null],
  'day 30, short': [save('room', { day: 30, runComplete: true }), null],
  'day 30, owing': [save('studio', { day: 30, runComplete: true, unpaidRent: 800, unpaidPhone: 40 }), null],
  'recap': [save('apartment', { day: 30, runComplete: true }, { finished: true, evictions: 1, log: [month('room'), month('studio'), month('studio')] }), null],
  'evicted, studio': [save('studio', { unpaidRent: 1600, rentOverdueDays: 14 }), null],
  'evicted, room': [save('room', { unpaidRent: 1200, rentOverdueDays: 14 }), null],
};
for (const [name, [state, go]] of Object.entries(SCREENS)) {
  test(`readable at both text sizes: ${name}`, async ({ page }) => {
    await boot(page, { save: state });
    if (/morning|shop|listings/.test(name)) await settleMorning(page);
    if (go) await page.evaluate(go);
    const want = /creator/.test(name) ? 'CREATE' : /listings/.test(name) ? 'BROWSE' : /evicted/.test(name) ? 'GAMEOVER' : /day 30|recap/.test(name) ? 'SUMMARY' : 'MORNING';
    expect(await phase(page)).toBe(want);   // the screen named is the screen checked
    for (const large of [false, true]) {
      await page.evaluate((l) => { window.__game.state.settings.largeText = l; window.__game.step(2 / 60); }, large);
      if (process.env.CAREER_SHOTS && !large) await page.screenshot({ path: `${process.env.CAREER_SHOTS}/${name.replace(/\W+/g, '-')}.png` });
      expect(await auditText(page, `${name}${large ? ' (large)' : ''}`)).toEqual([]);
    }
  });
}

test('a new player starts a career, and moves up by tapping', async ({ page }) => {
  test.setTimeout(120_000); // the iPhone runner needs 45-60 s for these taps
  await boot(page, { save: NEW });
  expect(await phase(page)).toBe('CREATE');
  await tapLabel(page, 'Start Day 1');
  await step(page, 3);
  expect(await page.evaluate(() => [window.__game.phase, window.__game.state.career?.home, window.__game.state.cash])).toEqual(['MORNING', 'room', 200]);
  await page.evaluate(() => { const g = window.__game; g.state.day = 30; g.state.cash = 4000; g.phase = 'EVENING'; g.sleep(); g.step(3); });
  await tapLabel(page, 'Move up');
  await step(page, 3);
  expect(await page.evaluate(() => { const s = window.__game.state; return [window.__game.phase, s.career.home, s.cash, s.day]; })).toEqual(['MORNING', 'studio', 500, 1]);
  await settleMorning(page);
  await tapLabel(page, 'Shop');
  await tapLabel(page, 'Furniture');
  await tapLabel(page, 'Buy');
  expect(await page.evaluate(() => window.__game.state.career.furniture)).toEqual(['bed']);
});

test('Quick Month starts today\'s game', async ({ page }) => {
  await boot(page, { save: NEW });
  await tapLabel(page, 'Quick Month');
  await tapLabel(page, 'Start Day 1');
  await step(page, 3);
  expect(await page.evaluate(() => [window.__game.phase, window.__game.state.career])).toEqual(['MORNING', null]);
});

test('eviction from the studio leads back to the room', async ({ page }) => {
  await boot(page, { save: SCREENS['evicted, studio'][0] });
  expect(await phase(page)).toBe('GAMEOVER');
  await tapLabel(page, 'Back to the room');
  await step(page, 3);
  expect(await page.evaluate(() => [window.__game.phase, window.__game.state.career.home, window.__game.state.unpaidRent])).toEqual(['MORNING', 'room', 0]);
});
