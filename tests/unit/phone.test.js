// Phone Hub (QoL 2026-12-20): the inbox, the notification banners, and what each app tab shows.
import { describe, it, expect } from 'vitest';
import { makeGame, seededRandom } from './helpers.js';
import { notify, unreadCount, markRead, stepToasts, currentToast, bankSummary, ratingsSummary, INBOX_MAX, TOAST_SECS, PHONE_TABS } from '../../src/ui/phone.js';
import { generateDailyGigs } from '../../src/game/gigs.js';

describe('inbox and banners', () => {
  it('a notification lands in the inbox, unread, and queues a banner', () => {
    const { game, state } = makeGame({ day: 4 });
    notify(game, 'bank', '+$40 from Dog Walking');
    expect(state.inbox.at(-1)).toMatchObject({ app: 'bank', text: '+$40 from Dog Walking', day: 4, read: false });
    expect(unreadCount(state)).toBe(1);
    expect(game.toasts).toHaveLength(1);
    markRead(state);
    expect(unreadCount(state)).toBe(0);
  });
  it('the inbox keeps only the newest messages', () => {
    const { game, state } = makeGame();
    for (let i = 0; i < INBOX_MAX + 5; i++) notify(game, 'hustl', `note ${i}`);
    expect(state.inbox).toHaveLength(INBOX_MAX);
    expect(state.inbox[0].text).toBe('note 5');
  });
  it('banners wait out a job and show one at a time, each for a few seconds', () => {
    const { game } = makeGame();
    notify(game, 'bank', 'one'); notify(game, 'hustl', 'two');
    game.phase = 'GIG';
    stepToasts(game, 10);
    expect(currentToast(game)).toBe(null);   // never over a minigame
    expect(game.toasts).toHaveLength(2);
    game.phase = 'RESULTS';
    expect(currentToast(game).text).toBe('one');
    stepToasts(game, TOAST_SECS + 0.01);
    expect(currentToast(game).text).toBe('two');
    stepToasts(game, TOAST_SECS + 0.01);
    expect(currentToast(game)).toBe(null);
  });
  it('a finished job pays into the bank and the client rates you, both as notifications', () => {
    const orig = Math.random; Math.random = seededRandom(11);
    try {
      const { game, state } = makeGame({ day: 3, energy: 100 });
      state.todayGigs = generateDailyGigs(state);
      const gig = state.todayGigs.find((g) => game.canAffordGig(g).ok);
      game.acceptGig(gig);
      if (game.phase === 'TRAVEL') game.startGig();
      game.finishGig({ success: true, score: 80 });
      expect(game.phase).toBe('RESULTS');
      const apps = state.inbox.map((n) => n.app);
      expect(apps).toContain('ratings');
      if (game.results.payout > 0) expect(state.inbox.find((n) => n.app === 'bank').text).toContain(`+$${game.results.payout}`);
    } finally { Math.random = orig; }
  });
});

describe('the apps', () => {
  it('has the four tabs', () => {
    expect(PHONE_TABS.map((t) => t.id)).toEqual(['hustl', 'texts', 'bank', 'ratings']);
  });
  it('bank: cash, today, the bills and the last payouts', () => {
    const { game, state } = makeGame({ day: 5, cash: 321, daysUntilBills: 2 });
    state.gigHistory = [{ day: 4, title: 'A', payout: 10 }, { day: 5, title: 'B', payout: 30 }, { day: 5, title: 'C', payout: 25 }];
    const b = bankSummary(state, (k) => game.billAmount(k));
    expect(b.cash).toBe(321);
    expect(b.today).toBe(55);
    expect(b.bills.map((x) => x.label)).toEqual(['Rent', 'Phone', 'Food']);
    expect(b.recent[0]).toMatchObject({ title: 'C', payout: 25 });
    expect(b.days).toBe(2);
  });
  it('ratings: the stars and the latest reviews, newest first', () => {
    const { game, state } = makeGame({ reputation: 3.2 });
    notify(game, 'ratings', 'first'); notify(game, 'bank', 'x'); notify(game, 'ratings', 'second');
    const r = ratingsSummary(state);
    expect(r.stars).toBe(3.2);
    expect(r.reviews.map((n) => n.text)).toEqual(['second', 'first']);
  });
});
