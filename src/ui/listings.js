// Craigslist-style listing board: scrollable gig cards + accept button.
import { DISTRICTS } from '../game/career.js';
import { UI, button, drawBackground, TYPE_COLORS } from './screens.js';
import { drawText, roundRectPath, textWidth } from './text.js';
import { gigEnergyCost, travelCost, weatherGigEnergyMod } from '../game/gigs.js';
import { playError } from '../engine/audio.js';
import { listingRate, SHIFT_JOBS } from '../game/pay.js';
import { masteryLevel, runsToNext, LEVEL_NAMES, TRADES } from '../game/mastery.js';
import { APP_NAME, STREAK_LENGTH, STREAK_BONUS, questStatus, appOf } from '../game/app.js';
import { InputManager } from '../engine/input.js';

const CARD_H = 78;
const CARD_PITCH = CARD_H + 6;
const VISIBLE = 5;
const LIST_X = 90, LIST_Y = 100, LIST_W = 560;

function totalCost(gig, state) {
  return travelCost(gig, state) + gigEnergyCost(gig, state);
}

function riskColor(risk) {
  return risk > 25 ? '#e74c3c' : risk > 15 ? '#f39c12' : '#2ecc71';
}

const LOC_ICON = { safe: '📍', okay: '📍', sketchy: '📍' };

export function renderListings(ctx, game) {
  const s = game.state;
  drawBackground(ctx, 'listingsBoard', 0.5);

  drawText(ctx, `${APP_NAME.toUpperCase()} · TODAY'S LISTINGS — ${s.hoursLeft}h left in the day`, 400, 78, { size: 20, weight: 'bold', color: '#ffffff', align: 'center', outline: true });

  // weather banner: the board visibly reacts to the day's weather
  const wthr = s.weather;
  let bannerY = 94;
  if (wthr && wthr.id !== 'sunny') {
    const notes = {
      rainy: 'outdoor work is off the board',
      hot: 'all gigs cost +3 energy',
      cold: 'outdoor gigs cost +2 energy',
      perfect: 'bonus listings today!',
    };
    drawText(ctx, `${wthr.emoji} ${wthr.name} — ${notes[wthr.id]}`, 400, bannerY, { size: 12, weight: 'bold', color: wthr.color, align: 'center', outline: true });
    bannerY += 16;
  }
  if (s.stress > 60 && s.todayGigs.some((g) => g.hasQTE)) {
    drawText(ctx, "⚠ Your stress is high — timed challenges will feel a lot harder today.", 400, bannerY, {
      size: 12, weight: 'bold', color: '#ff6b5e', align: 'center', outline: true,
    });
  }

  // Sort is a view of the board, never a change to it (2026-11-10): the saved order stays the
  // order the day rolled.
  const gigs = sortedListings(s.todayGigs, game.listSort, s);
  const best = bestPerHour(s.todayGigs, (g) => game.canAffordGig(g).ok, s);
  if (gigs.length === 0) {
    ctx.fillStyle = 'rgba(30, 22, 14, 0.92)';
    roundRectPath(ctx, 200, 220, 400, 120, 12); ctx.fill();
    ctx.strokeStyle = '#8b5a2b'; ctx.lineWidth = 2;
    roundRectPath(ctx, 200, 220, 400, 120, 12); ctx.stroke();
    drawText(ctx, 'The board is picked clean for today.', 400, 282, { size: 15, color: '#e0e0e0', align: 'center' });
  }

  // Scroll: arrows, wheel, and finger drag (QA #19). Drag/wheel accumulate in pixels and
  // convert to whole cards so the arrows and the drag agree on where the list is.
  const maxScroll = Math.max(0, gigs.length - VISIBLE);
  const drag = InputManager.consumeDrag();
  const wheel = InputManager.consumeWheel();
  game.listScrollPx = (game.listScrollPx || 0) - drag.y;
  while (game.listScrollPx >= CARD_PITCH * 0.6) { game.listScrollPx -= CARD_PITCH; game.listScroll += 1; }
  while (game.listScrollPx <= -CARD_PITCH * 0.6) { game.listScrollPx += CARD_PITCH; game.listScroll -= 1; }
  if (!InputManager.pointer.dragging) game.listScrollPx = 0;
  // Mouse wheel / trackpad keep their own accumulator (QA round 2 #12). They used to share the
  // drag one, which is zeroed every frame you are not dragging, so one wheel notch (deltaY 100,
  // halved to 50) never reached the 50.4 px step and the list never moved. One notch = one card;
  // a trackpad's many small deltas add up to the same.
  game.listWheelPx = (game.listWheelPx || 0) + wheel;
  while (game.listWheelPx >= 40) { game.listWheelPx -= 100; game.listScroll += 1; }
  while (game.listWheelPx <= -40) { game.listWheelPx += 100; game.listScroll -= 1; }
  if (wheel === 0) game.listWheelPx *= 0.9;
  game.listScroll = Math.max(0, Math.min(game.listScroll, maxScroll));

  const shown = gigs.slice(game.listScroll, game.listScroll + VISIBLE);
  ctx.save();
  ctx.beginPath(); ctx.rect(LIST_X - 4, LIST_Y - 4, LIST_W + 8, VISIBLE * CARD_PITCH); ctx.clip();
  shown.forEach((gig, i) => {
    const y = LIST_Y + i * CARD_PITCH;
    drawGigCard(ctx, LIST_X, y, LIST_W, CARD_H, gig, game, s, gig === best);
  });
  ctx.restore();

  // A plate behind the right-hand column's small text (sort label, quest), so it reads on the board.
  ctx.fillStyle = 'rgba(20, 14, 8, 0.86)';
  roundRectPath(ctx, 660, 246, 134, 250, 10); ctx.fill();
  // Sort chips, in the column beside the list. The one in use is lit.
  if (gigs.length > 1) {
    drawText(ctx, 'SORT', 726, 262, { size: 11, weight: 'bold', color: '#c9a876', align: 'center' });
    SORTS.forEach(([id, label], i) => {
      const on = (game.listSort || 'board') === id;
      button(ctx, 664, 270 + i * 40, 124, 34, label, { color: on ? '#1c3d66' : '#2a2018', fontSize: 13, border: on ? '#5dade2' : '#6b5236', onClick: () => { game.listSort = id; game.listScroll = 0; } });
    });
  }

  // scroll buttons
  if (maxScroll > 0) {
    button(ctx, 670, LIST_Y, 50, 50, '▲', { color: '#2c3e50', disabled: game.listScroll === 0, onClick: () => { game.listScroll = Math.max(0, game.listScroll - 1); } });
    button(ctx, 670, LIST_Y + 60, 50, 50, '▼', { color: '#2c3e50', disabled: game.listScroll >= maxScroll, onClick: () => { game.listScroll = Math.min(maxScroll, game.listScroll + 1); } });
    drawText(ctx, `${game.listScroll + 1}-${Math.min(gigs.length, game.listScroll + VISIBLE)} of ${gigs.length}`, 695, LIST_Y + 132, { size: 11, color: '#c9a876', align: 'center', font: 'monospace' });
  }

  // The app's weekly quest, under the sort chips: all or nothing, and it says so.
  const quest = questStatus(s);
  drawText(ctx, `${APP_NAME.toUpperCase()} QUEST`, 726, 452, { size: 11, weight: 'bold', color: '#ffb27a', align: 'center' });
  drawText(ctx, quest.none ? 'None this week' : quest.paid ? `Done: +$${quest.bonus}` : `${quest.done} of ${quest.jobs} jobs`, 726, 470, { size: 13, weight: 'bold', color: quest.paid ? '#2ecc71' : '#f0f0f0', align: 'center' });
  drawText(ctx, quest.none ? 'the month ends first' : quest.paid ? 'paid this week' : `$${quest.bonus} or nothing`, 726, 487, { size: 11, color: '#c9a876', align: 'center' });

  // footer actions
  const sel = game.selectedGig;
  const check = sel ? game.canAffordGig(sel) : null;
  button(ctx, 200, 526, 220, 52, sel ? `Accept: $${sel.payout}` : 'Accept Gig', {
    color: '#2c6e49',
    disabled: !sel || !check.ok,
    onClick: () => sel && game.acceptGig(sel),
    onDisabled: () => {
      playError();
      if (check && !check.ok) game.message = check.reason;
      // Nothing picked yet (QA round 3 #1): say so, and light up the cards that can be taken.
      else if (!sel) { game.message = gigs.length ? 'Pick a gig first: tap a card above to choose it.' : 'No gigs left today. Call it a day.'; game.listHintAt = Date.now(); }
    },
  });
  if (sel && check && check.ok) {
    drawText(ctx, `Energy after: ${Math.round(s.energy - check.need)}  ·  Hours after: ${s.hoursLeft - sel.hours}`, 310, 596, { size: 12, color: '#c9a876', align: 'center', font: 'monospace' });
  }
  button(ctx, 450, 526, 200, 52, 'Call It a Day', { color: '#5d4023', onClick: () => game.goEvening() });
  // One tap: the job that pays most for the energy it costs, picked and scrolled into view.
  const pick = bestForEnergy(gigs, (g) => game.canAffordGig(g).ok, s);
  button(ctx, 660, 526, 130, 52, '⚡ Best pick', {
    color: '#6e4a1c', fontSize: 14, disabled: !pick,
    onClick: () => {
      game.selectedGig = pick;
      const i = gigs.indexOf(pick);
      if (i < game.listScroll || i >= game.listScroll + VISIBLE) game.listScroll = Math.max(0, Math.min(i, maxScroll));
      game.message = `Best for your energy: ${pick.title}, $${pick.payout} for ${totalCost(pick, s)} energy.`;
    },
    onDisabled: () => { playError(); game.message = 'Nothing on the board fits your energy and hours right now.'; },
  });
  button(ctx, 24, 526, 160, 52, '📅 This week', { color: '#1c3d66', fontSize: 14, onClick: () => { game.weekOpen = true; } });
  if (game.message) {
    // On a backing pill: bare text here sat on top of the last card and was hard to read.
    const mw = Math.min(700, textWidth(ctx, game.message, 13) + 32);
    ctx.fillStyle = 'rgba(20, 14, 8, 0.94)';
    roundRectPath(ctx, 400 - mw / 2, 498, mw, 26, 13); ctx.fill();
    ctx.strokeStyle = '#8b5a2b'; ctx.lineWidth = 1;
    roundRectPath(ctx, 400 - mw / 2, 498, mw, 26, 13); ctx.stroke();
    drawText(ctx, game.message, 400, 511, { size: 13, color: '#f1c40f', align: 'center', baseline: 'middle', maxWidth: 680, shadow: false });
  }
}

export const SORTS = [['board', 'As posted'], ['rate', 'Best $/hour'], ['pay', 'Most pay'], ['short', 'Shortest']];

/** The board in the order the player asked for. Ties keep the posted order. */
export function sortedListings(gigs, sort = 'board', state = null) {
  const by = { rate: (g) => -listingRate(g, state), pay: (g) => -g.payout, short: (g) => g.hours }[sort];
  if (!by) return gigs;
  return gigs.map((g, i) => [g, i]).sort((a, b) => by(a[0]) - by(b[0]) || a[1] - b[1]).map((p) => p[0]);
}

/** The job that pays the most per hour among those the player can take right now, or null when
 *  fewer than two can be taken (a badge on the only choice says nothing). Shift jobs (RUSH!,
 *  MARKET!) are left out: what they pay is decided in the shift, so a rate would be a guess. */
export function bestPerHour(gigs, canTake, state = null) {
  const open = gigs.filter((g) => canTake(g) && !SHIFT_JOBS.includes(g.choiceTree));
  if (open.length < 2) return null;
  return open.reduce((a, g) => (listingRate(g, state) > listingRate(a, state) ? g : a));
}

/** The job that pays the most for each point of energy it costs, among those the player can take
 *  right now (shift jobs left out, as above). Energy is what runs out first in a day, so this is
 *  the one-tap answer to "what should I do with what I have left?". Null when nothing can be taken. */
export function bestForEnergy(gigs, canTake, state) {
  const open = gigs.filter((g) => canTake(g) && !SHIFT_JOBS.includes(g.choiceTree));
  if (!open.length) return null;
  const value = (g) => g.payout / Math.max(1, totalCost(g, state));
  return open.reduce((a, g) => (value(g) > value(a) ? g : a));
}

function drawGigCard(ctx, x, y, w, h, gig, game, s, isBest = false) {
  const selected = game.selectedGig === gig;
  const cost = totalCost(gig, s);
  const tooTired = s.energy < cost;
  const noTime = gig.hours > s.hoursLeft;
  const blocked = tooTired || noTime;
  const dim = blocked ? 0.45 : 1;

  ctx.fillStyle = selected ? '#2c3e50' : '#1e2a3a';
  roundRectPath(ctx, x, y, w, h, 8); ctx.fill();
  ctx.strokeStyle = selected ? '#5dade2' : '#34495e';
  ctx.lineWidth = selected ? 3 : 1;
  roundRectPath(ctx, x, y, w, h, 8); ctx.stroke();

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 8); ctx.clip();
  ctx.fillStyle = TYPE_COLORS[gig.type];
  ctx.globalAlpha = dim;
  ctx.fillRect(x, y, 8, h);
  ctx.restore();

  ctx.globalAlpha = dim;

  const title = gig.title + (gig.isRepeat ? '  ♥' : '');
  drawText(ctx, title, x + 20, y + 24, { size: 16, weight: 'bold', color: '#ffd700' });
  // Badges after the title, while they fit: the app's own (its pick, its surge) in the app's
  // orange, and the game's honest one (best pay per hour you can take right now) in blue.
  const app = appOf(s);
  const badges = [];
  if (gig.district) badges.push([DISTRICTS[gig.district].name.toUpperCase(), '#4a2f6b', '#ead9ff']);
  if (gig.appPick) badges.push([`APP PICK ${app.streak % STREAK_LENGTH}/${STREAK_LENGTH}`, '#7a3a10', '#ffd9b0']);
  if (gig.surge) badges.push(['SURGE +30%', '#7a3a10', '#ffd9b0']);
  if (isBest) badges.push(['BEST $/HOUR', '#1c3d66', '#bfe3ff']);
  let tx = x + 28 + textWidth(ctx, title, 16, 'system-ui, sans-serif', 'bold');
  for (const [label, bg, fg] of badges) {
    const bw = textWidth(ctx, label, 11, 'system-ui, sans-serif', 'bold') + 16;
    if (tx + bw > x + w - 80) break;
    ctx.fillStyle = bg;
    roundRectPath(ctx, tx, y + 9, bw, 20, 10); ctx.fill();
    drawText(ctx, label, tx + bw / 2, y + 19, { size: 11, weight: 'bold', color: fg, align: 'center', baseline: 'middle', shadow: false });
    tx += bw + 6;
  }

  // Per hour if it pays as listed (game/pay.js): an estimate, so it says so in the screen reader label.
  const shift = SHIFT_JOBS.includes(gig.choiceTree);
  let details = `💰 $${gig.payout}${shift ? ' base + shift' : ` (~$${listingRate(gig, s)}/h)`}   ⏱ ${gig.hours}h   ${LOC_ICON[gig.location]} ${gig.location}`;
  if (gig.remote) details += '   ✦ REMOTE';
  if (s.canSeeReliability) details += `   ${'★'.repeat(gig.clientReliability)}`;
  drawText(ctx, details, x + 20, y + 46, { size: 13, color: '#b8c4d0', font: 'monospace' });

  // full energy cost (travel + work + weather/event), visible before accepting (QA #1)
  const wmod = weatherGigEnergyMod(gig, s.weather) + (gig.outdoor ? (s.eventOutdoorEnergyMod || 0) : 0);
  drawText(ctx, `⚡ ${cost} energy${wmod !== 0 ? ` (${wmod > 0 ? '+' : ''}${wmod} ${s.weather ? s.weather.name.toLowerCase() : 'event'})` : ''}`, x + w - 16, y + 46, {
    size: 12, weight: 'bold', color: tooTired ? '#ff6b5e' : wmod > 0 ? '#ff9d5c' : '#2ecc71', font: 'monospace', align: 'right',
  });

  // Who is hiring, when it matters: a regular, a wary client (pays 10% less), or a contract.
  const tag = gig.contract ? `★ ${gig.client}'s contract` : gig.standing === 'regular' ? `${gig.client} ♥ regular` : gig.standing === 'wary' ? `${gig.client} · wary, pays 10% less` : gig.standing === 'known' ? `${gig.client} · knows you` : '';
  // Your level in this trade, or how close the next one is (game/mastery.js).
  const lvl = masteryLevel(s, gig.choiceTree), toNext = runsToNext(s, gig.choiceTree);
  const skill = !TRADES[gig.choiceTree] ? '' : lvl > 0 ? `${LEVEL_NAMES[lvl]} +${lvl * 10}%` : toNext === 1 ? '1 more to Steady' : '';
  if (skill) drawText(ctx, skill, x + w - 16, y + 65, { size: 11, weight: 'bold', color: lvl > 0 ? '#9fe3b8' : '#c9a876', align: 'right' });
  drawText(ctx, tag ? `${tag} · ${gig.description}` : gig.description, x + 20, y + 65, { size: 12, color: gig.standing === 'wary' ? '#ffb27a' : '#c3ccd6', maxWidth: w - 130 });

  const rlabel = `⚠ ${gig.risk}%`;
  const tw = textWidth(ctx, rlabel, 12, 'monospace', 'bold');
  const pillW = tw + 16, pillX = x + w - pillW - 12, pillY = y + 10;
  ctx.fillStyle = riskColor(gig.risk);
  roundRectPath(ctx, pillX, pillY, pillW, 22, 11); ctx.fill();
  drawText(ctx, rlabel, pillX + pillW / 2, pillY + 11, { size: 12, weight: 'bold', color: '#0d0906', align: 'center', baseline: 'middle', shadow: false });

  ctx.globalAlpha = 1;

  // "Pick a gig first": every card that can be taken pulses once in the selection blue.
  const hintAge = game.listHintAt ? Date.now() - game.listHintAt : Infinity;
  if (!blocked && !selected && hintAge < 900) {
    ctx.strokeStyle = `rgba(93, 173, 226, ${0.9 * Math.sin(Math.PI * hintAge / 900)})`;
    ctx.lineWidth = 3;
    roundRectPath(ctx, x, y, w, h, 8); ctx.stroke();
  }

  if (game.cardFlash && game.cardFlash.gig === gig && Date.now() - game.cardFlash.at < 400) {
    ctx.strokeStyle = 'rgba(231, 76, 60, 0.9)';
    ctx.lineWidth = 3;
    roundRectPath(ctx, x, y, w, h, 8); ctx.stroke();
  }

  if (blocked) {
    drawText(ctx, noTime ? 'NO TIME' : 'TOO TIRED', x + w - 51, y + 62, { size: 11, weight: 'bold', color: '#ff6b5e', align: 'center' });
    UI.register(x, y, w, h, () => { playError(); game.cardFlash = { gig, at: Date.now() }; game.message = noTime ? `Needs ${gig.hours}h, you have ${s.hoursLeft}h left.` : `Needs ${cost} energy, you have ${Math.round(s.energy)}.`; }, `${gig.title}, $${gig.payout}, ${gig.hours} hours, ${noTime ? 'no time left today' : 'too tired'}`);
  } else {
    UI.register(x, y, w, h, () => { game.selectedGig = gig; game.message = gig.appPick ? `${APP_NAME} picked this for you: ${STREAK_LENGTH} picks in a row pays $${STREAK_BONUS}. It is always the longest job.` : gig.surge ? `Surge: was $${gig.basePayout}. Check the pay per hour, not the badge.` : ''; }, `${selected ? 'Selected: ' : ''}${gig.appPick ? 'App pick, ' : ''}${gig.surge ? 'surge pay, ' : ''}${gig.title}, $${gig.payout}, ${gig.hours} hours, ${SHIFT_JOBS.includes(gig.choiceTree) ? 'base pay, plus what the shift earns' : `about $${listingRate(gig, s)} an hour if paid in full`}, ${cost} energy, ${gig.risk}% scam risk${gig.client ? `, client ${gig.client}` : ''}`);
  }
}
