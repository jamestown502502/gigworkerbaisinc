// Bootstrap: canvas init → InputManager → asset load (with a visible bar) → state.load() → loop
import { setupGameCanvas } from './engine/canvas.js';
import { InputManager } from './engine/input.js';
import { Keys } from './engine/keys.js';
import { GameState, saveLock } from './engine/state.js';
import { Game } from './game/loop.js';
import { initAudio, unlock as unlockAudio, contextState, setBackgrounded } from './engine/audio.js';
import { loadAssets } from './engine/sprites.js';
import * as qte from './game/qte.js';
import * as micro from './game/microgames.js';
import * as choices from './game/choices.js';
import * as clients from './game/clients.js';
import * as recall from './game/recall.js';
import * as longform from './game/longform.js';
import * as events from './game/events.js';
import * as gigs from './game/gigs.js';
import * as story from './game/story.js';
import { focusedTarget } from './ui/a11y.js';
import { drawText, roundRectPath } from './ui/text.js';
import { applyTextSize } from './ui/screens.js';
import { BRAND, PHASE_MOOD, hideSplash } from './ui/brand.js';

export { drawSprite, imageCache } from './engine/sprites.js';

function drawLoading(ctx, pct) {
  ctx.fillStyle = BRAND.ink;
  ctx.fillRect(0, 0, 800, 600);
  drawText(ctx, 'SIDE HUSTLE CITY', 400, 250, { size: 28, weight: 'bold', color: BRAND.gold, align: 'center', outline: true });
  drawText(ctx, 'Loading the neighborhood...', 400, 290, { size: 15, color: BRAND.cream, align: 'center' });
  ctx.fillStyle = '#1c2c52';
  roundRectPath(ctx, 250, 320, 300, 14, 7); ctx.fill();
  ctx.fillStyle = BRAND.cyan;
  roundRectPath(ctx, 250, 320, Math.max(14, 300 * pct), 14, 7); ctx.fill();
}

async function boot() {
  const container = document.getElementById('game');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  const ctx = setupGameCanvas(canvas, 800, 600, false); // painted 1024-1200px art: smooth filtering
  drawLoading(ctx, 0);

  InputManager.init(canvas);
  // Real user-activation events only — see engine/input.js for why not touchstart.
  const activate = () => unlockAudio();
  InputManager.onActivate = activate;
  for (const ev of ['pointerup', 'touchend', 'keydown', 'click']) window.addEventListener(ev, activate, { passive: true });
  for (const ev of ['pointerup', 'touchend', 'click']) canvas.addEventListener(ev, activate, { passive: true });

  await loadAssets((pct) => drawLoading(ctx, pct));
  hideSplash();

  const state = new GameState();
  initAudio(state.settings);
  applyTextSize(state.settings);
  const game = new Game(state);
  game.ctx = ctx;
  window.__game = game;   // dev/e2e hook
  // Keyboard and gamepad (engine/keys.js); a mouse or touch press hides the keyboard focus ring.
  Keys.init(window);
  canvas.addEventListener('pointerdown', () => { game.kbActive = false; });
  window.__state = state;
  window.__audioState = contextState;
  window.__qte = qte;     // e2e hook: the readability audit renders every EI scenario
  window.__micro = micro; // e2e hook: ...and every job microgame
  window.__choices = choices; // e2e hook: ...and every choice's reaction card
  window.__clients = clients; // e2e hook: ...and every client greeting
  window.__recall = recall;   // e2e hook: ...and every recall question
  window.__longform = longform; // e2e hook: ...and the long-form jobs
  window.__gigs = gigs;         // e2e hook: the job board generator
  window.__events = events;     // e2e hook: ...and every morning event (QA round 3 #12)
  window.__story = story;       // e2e hook: ...and every story morning (QA round 4)
  window.__applyTextSize = applyTextSize;   // e2e hook: the audit runs again at large text
  window.__a11yFocus = focusedTarget;       // e2e hook: where the focus ring is drawn

  // Another tab or window of the game saved (the storage event only fires in the OTHER tabs): this
  // copy is now out of date. It stops saving and offers to reload onto the newer save.
  window.addEventListener('storage', (e) => {
    if (e.key === 'gigWorkerState' && e.newValue && !game.staleTab) {
      saveLock.stale = true;
      game.staleTab = true;
    }
  });

  // Android Back (TWA / WebView) and the browser's back button arrive as history pops. A guard
  // entry keeps them inside the game: Back closes what is on top or steps back a screen
  // (Game.handleBack). At a root screen it asks once, and a second Back within 2 s leaves.
  try {
    history.pushState({ sideHustle: true }, '');
    window.addEventListener('popstate', () => {
      if (game.handleBack()) { history.pushState({ sideHustle: true }, ''); return; }
      game.message = 'Press back again to leave the game.';
      game.exitArmedAt = performance.now();
    });
  } catch { /* no history API: Back simply leaves */ }

  // The bands around the game (index.html #ambient, #ambient-tint): a still backdrop and a tint
  // that follows the phase's mood. Only a string compare per frame; the colour change is CSS.
  const tintEl = document.getElementById('ambient-tint');
  let tintPhase = '';
  let cursorAt = 0;

  // QA round 4 #6 (2026-11-19): leaving the tab already froze the loop, but the player came back to
  // a job running again at once with no sign it had ever stopped, which read as "not paused". Now a
  // day in progress comes back to a Paused card; the first tap or key resumes and is not passed on,
  // so it can never press a button under the card by accident.
  let tabPaused = false;
  const NO_PAUSE = new Set(['CREATE', 'GAMEOVER', 'SUMMARY']);
  const resumeFromTab = (e) => {
    if (!tabPaused) return;
    tabPaused = false;
    e.stopPropagation(); e.preventDefault();
  };
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'keydown']) window.addEventListener(type, resumeFromTab, { capture: true, passive: false });
  window.__tabPaused = () => tabPaused;   // e2e: the card is up
  // A call banner or notification shade takes focus without hiding the page: a running challenge
  // timer must stop for that too (2026-12-04).
  window.addEventListener('blur', () => { if (game.qte && !game.qte.done) tabPaused = true; });
  function drawTabPause(c) {
    c.fillStyle = 'rgba(8, 6, 4, 0.72)';
    c.fillRect(0, 0, 800, 600);
    c.fillStyle = 'rgba(30, 22, 14, 0.96)';
    roundRectPath(c, 250, 230, 300, 140, 14); c.fill();
    c.strokeStyle = BRAND.gold; c.lineWidth = 2; roundRectPath(c, 250, 230, 300, 140, 14); c.stroke();
    drawText(c, 'PAUSED', 400, 282, { size: 28, weight: 'bold', color: BRAND.gold, align: 'center' });
    drawText(c, 'Your day waits. Tap or press any key to go on.', 400, 330, { size: 14, color: '#f0f0f0', align: 'center', maxWidth: 280 });
  }

  let last = performance.now();
  let rafId = null;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // e2e hook: audits that drive time themselves by game.step() pause the real-time loop, so the
    // game cannot move on between two measurements (see tests/e2e/readability.spec.js).
    if (!window.__loopPaused) {
      if (!tabPaused) game.update(dt);
      game.render(ctx);
      if (tabPaused) drawTabPause(ctx);
    }
    if (tintEl && game.phase !== tintPhase) {
      tintPhase = game.phase;
      tintEl.style.backgroundColor = PHASE_MOOD[tintPhase] || BRAND.navy;
    }
    if (now - cursorAt > 200) {
      cursorAt = now;
      // Desktop: a hand cursor over anything clickable, like any web page.
      const h = InputManager.hover;
      canvas.style.cursor = h && game.keyTargets().some((t) => !t.anywhere && h.x >= t.x && h.x <= t.x + t.w && h.y >= t.y && h.y <= t.y + t.h) ? 'pointer' : 'default';
    }
    // the "press back again" window closed without a second Back: re-arm the guard entry
    if (game.exitArmedAt && now - game.exitArmedAt > 2000) {
      game.exitArmedAt = 0;
      if (game.message === 'Press back again to leave the game.') game.message = '';
      try { history.pushState({ sideHustle: true }, ''); } catch { /* ignore */ }
    }
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  // Battery/hygiene: actually stop the loop while the tab is backgrounded, rather than relying
  // on browser rAF throttling alone. `last` is re-stamped on resume so the first frame back
  // doesn't see a multi-second dt.
  // Back from another page (bfcache) or app: the same as becoming visible again (QA round 3 #7).
  window.addEventListener('pageshow', (e) => { if (e.persisted && !document.hidden) setBackgrounded(false); });
  window.addEventListener('focus', () => { if (!document.hidden) setBackgrounded(false); });
  // The page lost focus but is still on screen: the address bar, the notification shade, another
  // window on a desktop. The game falls silent then too (QA round 4 #7) and picks up on return.
  window.addEventListener('blur', () => setBackgrounded(true));
  document.addEventListener('visibilitychange', () => {
    setBackgrounded(document.hidden); // the music and SFX stop with the app, not just the frames
    if (document.hidden) {
      if (!NO_PAUSE.has(game.phase)) tabPaused = true;
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    } else if (rafId === null) {
      last = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  });
  // The app's own boot duration (navigation start to first playable frame), for the e2e boot
  // budget. Measured in-page so the assertion is about the game, not about Playwright's
  // round-trips or how loaded the machine running the test happens to be.
  window.__bootMs = Math.round(performance.now());
  window.__booted = true;
  registerServiceWorker();
}

/** Offline support (public/sw.js). Production builds only: in dev it would cache modules that the
 *  dev server is busy hot-replacing. Hands the worker every file this first load fetched, so the
 *  game works offline from the first launch, not the second. */
function registerServiceWorker() {
  // Not on CrazyGames: the game is served from their host, and a worker there is not ours to keep.
  if (!import.meta.env.PROD || import.meta.env.VITE_TARGET === 'crazygames' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((reg) => {
    const urls = [location.href, ...performance.getEntriesByType('resource').map((e) => e.name)];
    reg.active?.postMessage({ type: 'cache-urls', urls });
  }).catch((err) => console.warn('Service worker registration failed; the game still works online.', err));
}

boot().catch((err) => {
  console.error('Boot failed', err);
  const el = document.getElementById('game');
  if (el) el.insertAdjacentHTML('beforeend', `<p style="color:#fff;font-family:system-ui;padding:16px">The game failed to start: ${String(err.message || err)}. Please reload.</p>`);
});
