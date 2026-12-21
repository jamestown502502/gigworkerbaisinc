// Phone Hub (QoL 2026-12-20): your phone as one place for the day's messages. Four apps (Hustl, Texts,
// Bank, Ratings) in a phone frame opened from the morning and evening screens, and notification
// banners that slide in under the top bar as things happen (pay lands, a client rates you, the app
// nags). The job board itself stays full screen: it is the Hustl app's own big view, and its cards
// would not fit a phone frame at this size without dropping text below the readable floor.
import { UI, button } from './screens.js';
import { drawText, drawWrapped, roundRectPath, textWidth } from './text.js';
import { drawStars } from './hud.js';
import { APP_NAME, questStatus, appOf, STREAK_LENGTH } from '../game/app.js';
import { listingRate } from '../game/pay.js';
import { tradeList } from '../game/mastery.js';
import { sortedListings } from './listings.js';

export const INBOX_MAX = 30;
export const TOAST_SECS = 3;
export const APPS = {
  hustl: { label: APP_NAME, color: '#ff7a3d' },
  texts: { label: 'Texts', color: '#5dade2' },
  bank: { label: 'Bank', color: '#2ecc71' },
  ratings: { label: 'Ratings', color: '#f1c40f' },
};
export const PHONE_TABS = [
  { id: 'hustl', label: '💼 Jobs' },
  { id: 'texts', label: '💬 Texts' },
  { id: 'bank', label: '🏦 Bank' },
  { id: 'ratings', label: '⭐ Rated' },
];
/** No banner over a job, a minigame, the trip, the creator or the month's end, nor on the board,
 *  whose title sits where the banner would. */
const QUIET = new Set(['GIG', 'TRAVEL', 'EVENING_GAME', 'CREATE', 'SUMMARY', 'GAMEOVER', 'BROWSE']);
/** Banners waiting their turn; past this the oldest go (the inbox still has every one). */
export const TOAST_QUEUE_MAX = 4;

// ---------------------------------------------------------------- rules (pure)
/** A message from one of the phone's apps: kept in the inbox (newest last) and shown as a banner. */
export function notify(game, app, text, { banner = true } = {}) {
  const s = game.state;
  if (!Array.isArray(s.inbox)) s.inbox = [];
  s.inbox.push({ app, text, day: s.day, read: false });
  if (s.inbox.length > INBOX_MAX) s.inbox.splice(0, s.inbox.length - INBOX_MAX);
  if (!banner) return;
  const q = game.toasts || (game.toasts = []);
  q.push({ app, text, t: 0 });
  if (q.length > TOAST_QUEUE_MAX) q.splice(0, q.length - TOAST_QUEUE_MAX);
}
export function unreadCount(state) { return (state.inbox || []).filter((n) => !n.read).length; }
export function markRead(state) { for (const n of state.inbox || []) n.read = true; }

/** The banner on screen now, or null (none queued, or a quiet phase holds them back). */
export function currentToast(game) {
  if (QUIET.has(game.phase) || game.transition || game.phoneOpen) return null;
  // nor over anything that asks for an answer: modals, the shop, the bills, an event, a ping
  if (game.settingsOpen || game.resumePrompt || game.staleTab || game.weekOpen || game.shopOpen || game.billsOpen || game.wrapUpOpen
    || game.activeEvent || game.rentPay || game.confirmRentEarly || (game.ping && !game.ping.resolved && !game.ping.snoozed)) return null;
  if (typeof game.tutorialVisible === 'function' && game.tutorialVisible()) return null;
  if (game.message && game.phase !== 'RESULTS') return null;   // the message bar has the same spot
  return (game.toasts && game.toasts[0]) || null;
}
/** Advance the banner on screen; the next one follows when it has had its few seconds. */
export function stepToasts(game, dt) {
  const t = currentToast(game);
  if (!t) return;
  t.t += dt;
  if (t.t >= TOAST_SECS) game.toasts.shift();
}

export function bankSummary(state, billAmount) {
  const today = state.gigHistory.filter((g) => g.day === state.day).reduce((a, g) => a + g.payout, 0);
  return {
    cash: Math.round(state.cash),
    today,
    days: state.daysUntilBills,
    bills: [['Rent', 'rent'], ['Phone', 'phone'], ['Food', 'food']].map(([label, k]) => ({ label, amount: billAmount(k) })),
    recent: state.gigHistory.slice(-5).reverse(),
  };
}
export function ratingsSummary(state) {
  return {
    stars: state.reputation,
    reviews: (state.inbox || []).filter((n) => n.app === 'ratings').reverse().slice(0, 4),
    trades: tradeList(state),
  };
}

// ---------------------------------------------------------------- drawing
/** The button that opens the phone; it carries the unread count. */
export function phoneButton(ctx, game, x, y, w, h, opts = {}) {
  const n = unreadCount(game.state);
  button(ctx, x, y, w, h, `📱 Phone${n ? ` (${n})` : ''}`, {
    color: n ? '#1c5d66' : '#1c3d66', fontSize: 14, ...opts,
    onClick: () => { game.phoneOpen = true; game.phoneTab = n ? 'texts' : 'hustl'; },
  });
}

/** The banner under the top bar: the app's name on a coloured tab, then the message. */
export function renderToast(ctx, game) {
  const t = currentToast(game);
  if (!t) return;
  const app = APPS[t.app] || APPS.hustl;
  const calm = !!game.state.settings?.reduceMotion;
  const slide = calm ? 1 : Math.min(1, t.t / 0.25);
  const fade = Math.min(1, (TOAST_SECS - t.t) / 0.3);
  const tagW = textWidth(ctx, app.label, 12, 'system-ui, sans-serif', 'bold') + 18;
  const w = Math.min(620, tagW + textWidth(ctx, t.text, 13) + 30), x = 400 - w / 2, y = 62 - (1 - slide) * 30;
  ctx.save();
  ctx.globalAlpha *= Math.max(0, fade);
  ctx.fillStyle = 'rgba(14, 16, 22, 0.96)'; roundRectPath(ctx, x, y, w, 32, 16); ctx.fill();
  ctx.strokeStyle = app.color; ctx.lineWidth = 2; roundRectPath(ctx, x, y, w, 32, 16); ctx.stroke();
  // the app's name in its colour on the dark banner (dark text on a coloured tab measured 3.7:1)
  ctx.strokeStyle = app.color; ctx.lineWidth = 1.5; roundRectPath(ctx, x + 5, y + 5, tagW, 22, 11); ctx.stroke();
  drawText(ctx, app.label, x + 5 + tagW / 2, y + 16, { size: 12, weight: 'bold', color: app.color, align: 'center', baseline: 'middle', shadow: false });
  drawText(ctx, t.text, x + tagW + 16, y + 16, { size: 13, color: '#f0f0f0', baseline: 'middle', shadow: false, maxWidth: w - tagW - 26 });
  ctx.restore();
}

const PX = 250, PY = 64, PW = 300, PH = 528;           // the phone
const SX = PX + 12, SY = PY + 24, SW = PW - 24, SH = 446; // its screen
const CX = SX + 14, CW = SW - 28;                         // content column

/** The phone, open: the chosen app above a tab bar, and Close under the screen. */
export function phoneOverlay(ctx, game) {
  const s = game.state;
  ctx.fillStyle = 'rgba(6, 4, 2, 0.8)'; ctx.fillRect(0, 0, 800, 600);
  UI.absorb();
  ctx.fillStyle = '#15171c'; roundRectPath(ctx, PX, PY, PW, PH, 30); ctx.fill();
  ctx.strokeStyle = '#5b6470'; ctx.lineWidth = 3; roundRectPath(ctx, PX, PY, PW, PH, 30); ctx.stroke();
  ctx.fillStyle = '#2c313a'; roundRectPath(ctx, 370, PY + 9, 60, 6, 3); ctx.fill();
  ctx.fillStyle = '#1b2230'; roundRectPath(ctx, SX, SY, SW, SH, 14); ctx.fill();
  drawText(ctx, `Day ${s.day}`, SX + 12, SY + 14, { size: 12, weight: 'bold', color: '#d6dde6', baseline: 'middle', shadow: false });
  drawText(ctx, `${s.hoursLeft}h left · $${Math.round(s.cash)}`, SX + SW - 12, SY + 14, { size: 12, color: '#d6dde6', align: 'right', baseline: 'middle', shadow: false, font: 'monospace' });
  const tab = game.phoneTab || 'hustl';
  const top = SY + 40;
  if (tab === 'hustl') hustlApp(ctx, game, top);
  else if (tab === 'texts') { textsApp(ctx, game, top); markRead(s); }
  else if (tab === 'bank') bankApp(ctx, game, top);
  else ratingsApp(ctx, game, top);
  // tab bar along the bottom of the screen
  const tw = (SW - 8) / PHONE_TABS.length;
  PHONE_TABS.forEach((t, i) => {
    const on = t.id === tab;
    button(ctx, SX + 4 + i * tw, SY + SH - 52, tw - 4, 46, t.label, { color: on ? '#2c4a6e' : '#232a36', border: on ? '#5dade2' : '#3a4352', fontSize: 12, onClick: () => { game.phoneTab = t.id; } });
  });
  button(ctx, 340, PY + PH - 46, 120, 36, 'Close', { color: '#3a3f48', fontSize: 14, onClick: () => { game.phoneOpen = false; } });
}

function appTitle(ctx, id, y) {
  const app = APPS[id];
  drawText(ctx, app.label, CX, y, { size: 18, weight: 'bold', color: app.color, shadow: false });
  ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(CX, y + 10, CW, 1);
  return y + 32;
}

function hustlApp(ctx, game, y) {
  const s = game.state;
  y = appTitle(ctx, 'hustl', y);
  const q = questStatus(s);
  drawText(ctx, 'WEEKLY QUEST', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  drawText(ctx, q.none ? 'None this week' : q.paid ? `Done: +$${q.bonus}` : `${q.done} of ${q.jobs} jobs for $${q.bonus}`, CX, y + 20, { size: 14, color: '#f0f0f0', shadow: false, maxWidth: CW });
  drawText(ctx, `App Pick streak: ${appOf(s).streak} of ${STREAK_LENGTH}`, CX, y + 42, { size: 13, color: '#d6dde6', shadow: false });
  y += 74;
  drawText(ctx, 'BEST $/HOUR ON TODAY\'S BOARD', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  const top3 = sortedListings(s.todayGigs, 'rate', s).slice(0, 3);
  if (!top3.length) drawText(ctx, 'The board is empty for today.', CX, y + 22, { size: 13, color: '#d6dde6', shadow: false });
  top3.forEach((g, i) => {
    const gy = y + 22 + i * 40;
    drawText(ctx, g.title, CX, gy, { size: 13, weight: 'bold', color: '#ffd27a', shadow: false, maxWidth: CW });
    drawText(ctx, `~$${Math.round(listingRate(g, s))}/h  ·  ${g.hours}h  ·  $${g.payout}`, CX, gy + 17, { size: 12, color: '#d6dde6', shadow: false, font: 'monospace' });
  });
  const canBrowse = game.phase === 'MORNING' && game.morningReady && !s.phoneCut && !s.listingsLockedToday && !game.restDay;
  if (canBrowse) button(ctx, CX, SY + SH - 104, CW, 42, 'Open the board', { color: '#2c6e49', fontSize: 15, onClick: () => { game.phoneOpen = false; game.goBrowse(); } });
}

function textsApp(ctx, game, y) {
  const s = game.state;
  y = appTitle(ctx, 'texts', y);
  const all = (s.inbox || []).slice().reverse();
  if (!all.length) { drawWrapped(ctx, 'No messages yet. Pay, reviews and app news land here as the day goes.', CX, y, CW, 18, { size: 13, color: '#d6dde6', shadow: false }); return; }
  const bottom = SY + SH - 62;
  for (const n of all) {
    const app = APPS[n.app] || APPS.hustl;
    if (y > bottom - 34) break;
    drawText(ctx, `${app.label} · Day ${n.day}`, CX, y, { size: 12, weight: 'bold', color: app.color, shadow: false });
    y = drawWrapped(ctx, n.text, CX, y + 17, CW, 17, { size: 13, color: '#f0f0f0', shadow: false }) + 8;
  }
}

function bankApp(ctx, game, y) {
  const b = bankSummary(game.state, (k) => game.billAmount(k));
  y = appTitle(ctx, 'bank', y);
  drawText(ctx, 'BALANCE', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  drawText(ctx, `$${b.cash}`, CX, y + 32, { size: 28, weight: 'bold', color: '#2ecc71', shadow: false, font: 'monospace' });
  drawText(ctx, `Earned today: $${b.today}`, CX + CW, y + 30, { size: 13, color: '#d6dde6', align: 'right', shadow: false });
  y += 60;
  drawText(ctx, b.days <= 0 ? 'BILLS DUE TONIGHT' : `BILLS IN ${b.days} DAY${b.days === 1 ? '' : 'S'}`, CX, y, { size: 12, weight: 'bold', color: b.days <= 2 ? '#ff8a7e' : '#c9a876', shadow: false });
  b.bills.forEach((bill, i) => {
    drawText(ctx, bill.label, CX, y + 20 + i * 19, { size: 13, color: '#f0f0f0', shadow: false });
    drawText(ctx, `$${bill.amount}`, CX + CW, y + 20 + i * 19, { size: 13, color: '#f0f0f0', align: 'right', shadow: false, font: 'monospace' });
  });
  y += 86;
  drawText(ctx, 'RECENT PAYOUTS', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  if (!b.recent.length) drawText(ctx, 'Nothing yet this month.', CX, y + 20, { size: 13, color: '#d6dde6', shadow: false });
  b.recent.forEach((g, i) => {
    drawText(ctx, `Day ${g.day} · ${g.title}`, CX, y + 20 + i * 19, { size: 12, color: '#d6dde6', shadow: false, maxWidth: CW - 56 });
    drawText(ctx, `+$${g.payout}`, CX + CW, y + 20 + i * 19, { size: 12, color: '#2ecc71', align: 'right', shadow: false, font: 'monospace' });
  });
}

function ratingsApp(ctx, game, y) {
  const r = ratingsSummary(game.state);
  y = appTitle(ctx, 'ratings', y);
  drawStars(ctx, CX, y + 6, r.stars, 20);
  drawText(ctx, `${(Math.round(r.stars * 10) / 10).toFixed(1)} of 5`, CX + CW, y + 6, { size: 14, weight: 'bold', color: '#f0f0f0', align: 'right', baseline: 'middle', shadow: false });
  y += 34;
  drawText(ctx, 'LATEST REVIEWS', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  y += 18;
  if (!r.reviews.length) { drawText(ctx, 'No reviews yet.', CX, y, { size: 13, color: '#d6dde6', shadow: false }); y += 22; }
  for (const n of r.reviews.slice(0, 3)) y = drawWrapped(ctx, n.text, CX, y, CW, 17, { size: 13, color: '#f0f0f0', shadow: false }) + 6;
  y += 6;
  if (y > SY + SH - 110) return;
  drawText(ctx, 'YOUR TRADES', CX, y, { size: 12, weight: 'bold', color: '#c9a876', shadow: false });
  if (!r.trades.length) drawText(ctx, 'Do a job well to start a trade.', CX, y + 19, { size: 13, color: '#d6dde6', shadow: false });
  r.trades.slice(0, 3).forEach((t, i) => drawText(ctx, `${t.trade}: ${t.name} (${t.runs})`, CX, y + 19 + i * 18, { size: 13, color: '#f0f0f0', shadow: false, maxWidth: CW }));
}
