// State machine: CREATE (new run) → MORNING → BROWSE → TRAVEL → GIG → RESULTS (loop) → EVENING (+ EVENING_GAME)
// → sleep → MORNING ... → SUMMARY on day 30 (+ GAMEOVER on eviction).
import { InputManager } from '../engine/input.js';
import { withPronouns } from '../ui/character.js';
import * as audio from '../engine/audio.js';
import { RUN_LENGTH_DAYS } from '../engine/state.js';
import { generateDailyGigs, gigEnergyCost, travelCost, makeReferralGig, APP_GIGS, GIG_TEMPLATES, findTemplate } from './gigs.js';
import { applyBackgroundStart, backgroundOf, backgroundScamMultiplier, clientStanding, clientMorningOffer, contractTerms } from './depth.js';
import { getNode, resolveChoice, fillClient } from './choices.js';
import { clientGreeting, rememberClient } from './clients.js';
import { createEIGame, createEveningGame, QTE_READY_DURATION, AREA } from './qte.js';
import { Keys, nearest, firstTarget, pickInDirection, center } from '../engine/keys.js';

const KEY_HINT = `Keyboard: arrows move, Enter or Space taps (hold to hold), ${import.meta.env.VITE_TARGET === 'crazygames' ? 'Backspace' : 'Esc'} goes back.`;
import { createQTE } from './microgames.js';
import { MIN_STOCK } from './longform.js';
import { EVENTS, rollDailyEvents, generateMorningFlavor } from './events.js';
import { rollWeather } from './weather.js';
import { neighborBeat } from './neighbor.js';
import { recallCard } from './recall.js';
import { rollMonth, rentExtra, supportMultiplier, scamMultiplier, windDownMultiplier, goalOf, twistOf } from './twists.js';
import { UI } from '../ui/screens.js';
import * as screens from '../ui/screens.js';
import { renderHUD } from '../ui/hud.js';
import { notify, stepToasts, renderToast, phoneOverlay } from '../ui/phone.js';
import { renderListings } from '../ui/listings.js';
import { TUTORIAL_STEPS, renderTutorial } from '../ui/tutorial.js';
import { spawnBurst, spawnFloatingText, triggerShake, triggerTint, getShakeOffset, updateFX, renderFX, renderTint, renderTokens, spawnFlyToken } from '../ui/fx.js';
import { effectTokens, isFiveStars, receiptState, HAPTIC } from '../ui/juice.js';
import { createTransition, stepTransition, renderTransition } from '../ui/transition.js';
import { syncA11y, announce, focusedTarget } from '../ui/a11y.js';
import { roundRectPath } from '../ui/text.js';
import { BRAND } from '../ui/brand.js';
import { netFor } from './pay.js';
import { rentSurcharge, applyMonthStart, surpriseCard, tickMonth } from './month.js';
import { startCareer, homeOf, arrivalCard, moveCheck, carryOver, noteMonthEnd, furnitureOpen, owns } from './career.js';
import { noteAppJob, appNight, appWeekEnd } from './app.js';
import { masteryPay, masteryLevel, noteJobDone, LEVEL_NAMES, LEVEL_PAY, TRADES, monthTitle } from './mastery.js';
import { ensureOtisListing, noteOtisGig, noteOtisChoice, otisMorningCard, otisStudioGig } from './otis.js';
import { storyIntroCard, storyBeatCard, storyDueCard } from './story.js';
import { applyMorningWorry, applySpendWorry, worryLine } from './worry.js';

export const UPGRADES = [
  { name: 'Better Shoes', cost: 50, effect: 'Travel costs -1 energy', apply: (state) => { state.energyPerTravel = Math.max(1, (state.energyPerTravel || 3) - 1); } },
  { name: 'Tool Belt', cost: 80, effect: 'Physical gigs pay +30%', apply: (state) => { state.hasToolBelt = true; } },
  { name: 'Laptop', cost: 200, effect: 'Remote creative gigs, no travel', apply: (state) => { state.hasLaptop = true; } },
  { name: 'Bike', cost: 120, effect: 'Travel costs 1 energy', apply: (state) => { state.hasBike = true; state.energyPerTravel = 1; } },
  { name: 'Phone Upgrade', cost: 60, effect: 'See client reliability rating', apply: (state) => { state.canSeeReliability = true; } },
  { name: 'Work Gloves', cost: 30, effect: '-5 energy cost on physical gigs', apply: (state) => { state.hasGloves = true; } },
  { name: 'Sturdy Leash', cost: 15, effect: 'Unlocks a dog-walking option', apply: (state) => { state.inventory.push('leash'); } },
];

// Consumables: bought any time, never "owned". Groceries exist because the Morning screen said
// "Hungry" while the shop sold nothing to eat (QA #20).
export const CONSUMABLES = [
  { name: 'Groceries', cost: 18, effect: 'Eat properly today: clears Hungry, +5 energy',
    canBuy: (s) => s.groceriesDay !== s.day,
    apply: (s) => { s.hungry = false; s.groceriesDay = s.day; s.ateYesterday = true; s.energy = Math.min(100, s.energy + 5); } },
];

export const RENT = 600, PHONE = 40, FOOD = 50;

export const EVENING_OPTIONS = [
  { id: 'winddown', label: 'Wind down', desc: 'A few minutes of breathing. Lowers stress, eases tomorrow\'s timed challenges.' },
  { id: 'checkin', label: 'Call someone', desc: 'Check in on a friend or family. Builds your support network.' },
  { id: 'hustle', label: 'Late side hustle', desc: '+$20-40 tonight. -10 energy, +8 stress, and you wake up tired.' },
];

// Health ("Balance" in the HUD) decay, applied on wake-up
export function applyHealthDecay(s) {
  if (!s.ateYesterday) s.health -= 5;                       // skipped food
  if (s.stress > 70) s.health -= s.support >= 50 ? 1 : 3;   // chronic stress — a support network softens it
  if (s.coldDays > 0) {                                     // sickness recovery
    s.coldDays--;
    s.health -= 5;
    if (s.coldDays === 0) s.health += 10;
  }
  if (s.energy > 80 && s.health < 100) s.health += 2;      // natural recovery
  s.health = Math.max(0, Math.min(100, s.health));
}

/** Sleep recovery: base by hunger, scaled by Balance in three bands, then the evening's modifiers. */
export function sleepRecovery(s) {
  const base = s.hungry ? 25 : 45;
  const mult = s.health >= 70 ? 1.2 : s.health < 40 ? 0.7 : 1;
  return Math.round(base * mult + 1e-6) + (owns(s, 'bed') ? 6 : 0);
}

/** Client reviews on the results screen. Written in the third person so the player's chosen
 *  pronouns are what the world actually calls them. */
const GOOD_REVIEWS = [
  '"{Subj} {was} on time and easy to work with."',
  '"Would hire {obj} again. Already told my neighbor."',
  '"{Subj} knew exactly what {subj} {was} doing."',
  '"Friendly, fast, careful with my stuff. Five stars for {obj}."',
];
const MIXED_REVIEWS = [
  '"{Subj} got it done. It took a while."',
  '"Not {poss} best day, but {subj} showed up."',
  '"Fine. I think {subj} {was} having a rough week."',
];

/** The Day 1 "this month" card: the run's twist and side goal, shown like a morning note. */
export function monthCard(state) {
  const t = twistOf(state), g = goalOf(state);
  if (!t && !g) return null;
  return { tier: 1, label: 'THIS MONTH', text: t ? `${t.name}. ${t.text}` : '', subtext: g ? `Side goal: ${g.text}` : '' };
}

/** Seconds the result card stays up after a minigame ends (a tap after 0.4 s skips the rest). */
export function resultHold(kind, result = null, lessonKnown = false) {
  // A card with a takeaway on it holds a second longer: it is a sentence to read, not a number.
  // Not when the player has read that takeaway before (2026-10-07 pacing).
  const extra = result && result.lesson && !lessonKnown ? 1.2 : 0;
  return (kind === 'skill' ? 2.4 : 1.6) + extra;
}

export class Game {
  constructor(state) {
    this.state = state;
    this.phase = 'MORNING';
    this.transition = null;
    this.currentGig = null;
    this.node = null;
    this.qte = null;
    this.qteKind = null;     // 'skill' | 'ei' | 'evening'
    this.eiNext = null;      // choice-tree node to continue to after an in-gig EI game
    this.travelT = 0;
    this.results = null;
    this.resultsT = 0;
    this.listScroll = 0;
    this.listScrollPx = 0;
    this.selectedGig = null;
    this.shopOpen = false;
    this.billsOpen = false;
    this.billsPaid = {};
    this.wrapUpOpen = false;
    this.message = '';
    this.restDay = false;
    this.settingsOpen = false;
    this.phoneOpen = false;      // the Phone Hub (ui/phone.js)
    this.phoneTab = 'hustl';
    this.toasts = [];            // notification banners waiting their turn
    this.confirmReset = false;
    this.hudTooltip = null;
    this.hudTooltipT = 0;
    this.qteFxFired = false;
    this.qteEndTimer = 0;
    this.qteReadyT = 0;
    this.eveningOutcome = '';
    this.ping = null;        // late-night gig ping (boundary decision)
    this.repShown = state.reputation;
    this.ctx = null;
    // Morning intro state. On mid-day reload we start "ready" (no re-rolled
    // events); ticker/events only play on a fresh morning via beginMorning().
    this.ticker = { lines: [], idx: 0, t: 0 };
    this.eventQueue = [];
    this.activeEvent = null;
    this.eventOutcome = '';
    this.eventT = 0;
    // A run that has not started yet (character creator up, nothing played) draws its month now.
    if (!state.twist && !state.characterCreated && state.day === 1 && state.gigsCompleted === 0) rollMonth(state);
    if (!state.weather) state.weather = rollWeather(state.twist);
    if (!state.todayGigs || state.todayGigs.length === 0) {
      state.todayGigs = generateDailyGigs(state);
    }
    // The app was closed (or Android ended it) in the middle of a gig. Put the job back on the
    // board and roll the day back to the moment it was accepted: nothing lost, nothing gained.
    this.message = '';
    if (state.activeGig && state.activeGig.gig && !state.activeGig.result) {
      const a = state.activeGig;
      Object.assign(state, a.before || {});
      state.todayGigs = [a.gig, ...(state.todayGigs || [])];
      state.activeGig = null;
      this.message = `The app closed during "${a.gig.title}". ${a.gig.client || 'The client'} rescheduled: it's back on the board.`;
    }
    state.save();
    if (state.rentOverdueDays >= 14) this.phase = 'GAMEOVER';
    else if (state.runComplete && !state.freePlay) this.phase = 'SUMMARY';
    else if (!state.characterCreated) this.phase = 'CREATE';
    this.creatorEditing = false; // true when opened from the apartment, not at the start of a run
    // Reopening the game with a run under way offers Continue or New game up front, instead of
    // hiding a fresh start behind Settings > Reset.
    this.resumePrompt = !!state.fromSave && this.phase === 'MORNING' && (state.day > 1 || state.gigsCompleted > 0);
    this.confirmNewGame = false;
    this.skippedDay = false;     // "Sleep In (skip day)" was chosen: the evening has no Back
    this.qteIntroHold = false;   // first time this microgame: its how-to card waits for a tap
    // Every real button press clicks and (on Android) ticks the vibration motor, from one place.
    UI.onPress = () => { audio.playClick(); audio.haptic(); };
    this.restoreUnfinished();
  }

  /** Pick up whatever was on screen when the game was closed (2026-12-04): a finished challenge
   *  whose receipt had not printed, an open bills night, its wrap-up, a sick day, and morning cards
   *  not yet dealt with. Closing the game is never a way to undo bad luck or to pay twice. */
  restoreUnfinished() {
    const s = this.state;
    if (this.phase !== 'MORNING') return;
    const a = s.activeGig;
    if (a?.gig && a.result) {
      this.currentGig = a.gig;
      this.snapshot = { cash: a.before.cash, stress: a.before.stress, rep: a.before.reputation, energy: a.before.energy };
      this.outcomeTexts = a.outcomeTexts || [];
      this.finishGig(a.result);
      this.transition = null;
      this.phase = 'RESULTS';
      this.resumePrompt = false;
      return;
    }
    this.restDay = s.restDayNum === s.day;
    if (s.billNight) {
      this.billsOpen = true;
      this.billsPaid = { ...s.billNight.paid };
      this.billsPartial = s.billNight.partial;
      this.billsPaidEarly = s.billNight.early;
      this.phase = 'EVENING';
    } else if (s.wrapUpPending) {
      this.wrapUpOpen = true;
      this.phase = 'EVENING';
    }
    if (s.owedCards?.day === s.day) this.eventQueue = s.owedCards.events.map((k) => this.owedCard(k)).filter(Boolean);
  }

  /** A morning card by the key it was saved under. */
  owedCard(key) {
    const build = { neighbor: neighborBeat, due: storyDueCard, story: storyBeatCard, surprise: surpriseCard }[key];
    const card = build ? build(this.state) : EVENTS.find((e) => e.id === key);
    return card ? { ...card, owed: key } : null;
  }

  /** A morning card has had its effect: it is no longer owed. */
  settleCard(card) {
    const o = this.state.owedCards;
    const key = card?.owed || card?.id;
    if (o && key) o.events = o.events.filter((k) => k !== key);
  }

  saveBillNight() {
    if (this.billsOpen) this.state.billNight = { paid: { ...this.billsPaid }, partial: this.billsPartial || 0, early: !!this.billsPaidEarly };
  }

  phoneCutMessage() {
    const s = this.state;
    return s.cash < s.unpaidPhone
      ? `Phone's cut off. Earn the $${s.unpaidPhone} with a late side hustle this evening, then pay it.`
      : `Phone's cut off. Pay the $${s.unpaidPhone} bill to see listings.`;
  }

  /** Open the creator from the apartment to change the look mid-run. */
  openCreator() {
    this.creatorEditing = true;
    this.creatorOriginal = JSON.stringify(this.state.character);
    this.creatorHint = '';
    this.setPhase('CREATE', 'fade');
  }

  /** Back out of "Change your look" without keeping anything that was tried. */
  cancelCreator() {
    try { this.state.character = JSON.parse(this.creatorOriginal); } catch { /* keep the current look */ }
    this.state.save();
    this.creatorEditing = false;
    this.setPhase('MORNING', 'fade');
  }

  /** Leave the creator: into Day 1 for a new run, or back to the apartment when editing. */
  finishCreator() {
    const newRun = !this.creatorEditing && !this.state.characterCreated;
    this.state.characterCreated = true;
    if (newRun && this.state.startMode === 'career') startCareer(this.state);
    if (newRun) applyMonthStart(this.state);        // the month type's starting cash (month.js)
    if (newRun) applyBackgroundStart(this.state);   // a background's one-time start (depth.js)
    if (newRun && this.state.career) this.state.todayGigs = generateDailyGigs(this.state);   // at career pay
    this.state.save();
    if (this.creatorEditing) { this.creatorEditing = false; this.setPhase('MORNING', 'fade'); return; }
    // A new run opens on a "Day 1" title card. It used to roll an odometer up from "Day 0", a day
    // that does not exist (QA round 2 #11).
    this.setPhase('MORNING', 'sunrise', { firstDay: true, toDay: 1, twist: twistOf(this.state)?.name });
    // ...then the month's twist and side goal, as the first morning card (after the tutorial's
    // morning steps when it is running: events wait for those).
    const card = monthCard(this.state);
    const career = this.state.career && arrivalCard(this.state, null);
    if (card || career) { this.eventQueue = [career, card].filter(Boolean); this.activeEvent = null; }
  }

  // ---------- phase changes ----------

  /** Every phase change goes through here so it can carry a transition. `kind` null = instant. */
  setPhase(next, kind = null, meta = {}) {
    this.weekOpen = false;   // the week board belongs to the screen it was opened on
    this.phoneOpen = false;  // ...and so does the phone
    this.lastPhaseRequest = next;   // read by the tutorial when a tap goes through it (processInput)
    const apply = () => { this.phase = next; };
    if (!kind) { apply(); return; }
    const reduceMotion = !!this.state.settings?.reduceMotion;
    if (this.transition) { this.transition.apply = apply; this.transition.applied = false; return; }
    this.transition = createTransition(kind, apply, { reduceMotion, meta });
    this.transition.snapshot = this.snapshotFrame();
  }

  /** A still of the frame on screen when a transition starts. The outgoing half of a transition
   *  draws this instead of re-rendering the outgoing screen live: the state behind that screen has
   *  usually already moved on (a finished gig has no minigame or choice left to draw, a closed
   *  creator flips its button label), and re-rendering it showed an empty gig panel after every
   *  job (QA round 2 #4) and a flash of "Start Day 1" after Done (QA round 2 #14). */
  snapshotFrame() {
    const src = this.ctx && this.ctx.canvas;
    if (!src || typeof document === 'undefined' || !src.width) return null;
    if (!this._snap) this._snap = document.createElement('canvas');
    const snap = this._snap;
    if (snap.width !== src.width || snap.height !== src.height) { snap.width = src.width; snap.height = src.height; }
    const sctx = snap.getContext('2d');
    sctx.clearRect(0, 0, snap.width, snap.height);
    sctx.drawImage(src, 0, 0);
    return snap;
  }

  // ---------- morning intro (ticker + events) ----------

  get morningReady() {
    return this.ticker.idx >= this.ticker.lines.length && !this.activeEvent && this.eventQueue.length === 0;
  }

  beginMorning() {
    const s = this.state;
    s.dayStartEarned = s.totalEarned;
    this.shopOpen = false;
    this.skippedDay = false;
    this.eveningOutcome = '';
    this.ping = null;
    // release funds frozen by yesterday's payment dispute
    if (s.heldCash > 0) {
      s.cash += s.heldCash;
      this.message = `Dispute resolved — $${s.heldCash} released back to you.`;
      s.heldCash = 0;
    }
    // reset one-day event modifiers
    s.listingsLockedToday = false;
    s.eventTravelMod = 0;
    s.eventOutdoorEnergyMod = 0;
    // forced rest day at zero balance
    this.restDay = false;
    if (s.health <= 0) {
      this.restDay = true;
      s.restDayNum = s.day;
      s.monthMath.sickDays += 1;
      s.health = Math.min(100, s.health + 20);
      this.ticker = { lines: [], idx: 0, t: 0 };
      this.eventQueue = [];
      this.activeEvent = null;
      s.save();
      return;
    }
    // tutorial morning stays clean: no ticker, no events
    const inTutorial = !s.tutorialSeen;
    this.ticker = { lines: inTutorial ? [] : generateMorningFlavor(s, s.weather), idx: 0, t: 0 };
    this.eventQueue = inTutorial ? [] : rollDailyEvents(s);
    this.activeEvent = null;
    this.eventOutcome = '';
    if (this.eventQueue.some((e) => e.effect || e.choices)) s.weekStats.daysWithEvents += 1;
    // Dee across the hall opens each new week (src/game/neighbor.js).
    const beat = inTutorial ? null : neighborBeat(s);
    if (beat) this.eventQueue.unshift({ ...beat, owed: 'neighbor' });
    // ...and the morning after each visit, one earlier takeaway comes back as a question (recall.js).
    const quiz = inTutorial ? null : recallCard(s);
    if (quiz) this.eventQueue.unshift(quiz);
    // Your story (game/story.js): the background's opening the first morning out of the tutorial,
    // its three choice mornings, and the payday advance coming due if one was taken.
    if (!inTutorial) {
      s.story = s.story || {};
      const due = storyDueCard(s);
      if (due) this.eventQueue.unshift({ ...due, owed: 'due' });
      const beatCard = storyBeatCard(s);
      if (beatCard) this.eventQueue.push({ ...beatCard, owed: 'story' });
      if (!s.story.introShown) {
        const intro = storyIntroCard({ ...s, day: 1 });
        // First thing on a run's opening morning; a save from before stories existed hears it last.
        if (intro) { if (s.day <= 2) this.eventQueue.unshift(intro); else this.eventQueue.push(intro); s.story.introShown = true; }
      }
    }
    // A happy client's referral or contract offer, and the Rent Hike super's chores (depth pass).
    if (!inTutorial) {
      const offer = this.clientOfferCard();
      if (offer) this.eventQueue.push(offer);
      const chores = this.choresCard();
      if (chores) this.eventQueue.push(chores);
      const otis = otisMorningCard(s);
      if (otis) this.eventQueue.push(otis);
      // Tight and Brutal months: this week's surprise cost, a card with three ways out (month.js).
      const surprise = surpriseCard(s);
      if (surprise) this.eventQueue.push({ ...surprise, owed: 'surprise' });
    }
    // Only cards that can cost or change something are owed; offers and flavour are not.
    s.owedCards = { day: s.day, events: this.eventQueue.map((e) => e.owed || (EVENTS.some((x) => x.id === e.id) ? e.id : null)).filter(Boolean) };
    s.save();
  }

  /** A regular's referral (a well-paid gig now) or a standing contract (a job every 5 days). */
  clientOfferCard() {
    const s = this.state;
    const offer = clientMorningOffer(s);
    if (!offer) return null;
    const log = s.clientLog[offer.client];
    if (offer.kind === 'referral') {
      return {
        tier: 2, label: 'A REFERRAL',
        text: `${offer.client} told a friend about you. A well-paid job just landed on your board.`,
        effect: (st) => {
          const g = makeReferralGig(st);
          g.title = g.title.replace('Referral: ', `Referral from ${offer.client}: `);
          st.todayGigs.unshift(g);
          st.clientLog[offer.client].lastReferral = st.day;
          return `+1 referral gig on the board ($${g.payout})`;
        },
      };
    }
    const template = GIG_TEMPLATES.find((t) => log.lastJob && log.lastJob.includes(t.title)) || findTemplate(log.lastJob) || GIG_TEMPLATES.find((t) => t.hasQTE);
    const terms = contractTerms(s, offer.client, template);
    return {
      tier: 2, label: "A REGULAR'S OFFER",
      text: `${offer.client} wants to book you every ${terms.every} days: ${terms.title} at $${terms.payout}, no risk of not being paid. Let them down once and the booking ends.`,
      choices: [
        { text: 'Take the standing booking', apply: (st) => { st.contracts.push(terms); st.clientLog[offer.client].contractOffered = true; return `Booked. ${offer.client} expects you on day ${terms.nextDay}.`; },
          after: 'Steady work trades a little freedom for pay you can plan around.' },
        { text: 'Keep my days open', apply: (st) => { st.clientLog[offer.client].contractOffered = true; return `${offer.client} understands. The offer stands as a good word, not a booking.`; },
          after: 'Free days keep you open for better-paying one-offs, and for rest.' },
      ],
    };
  }

  /** Rent Hike: once a week the super offers $40 off rent for an evening of chores. */
  choresCard() {
    const s = this.state;
    if (s.twist !== 'rentHike' || s.choresWeek === s.weekNumber || (s.day - 1) % 7 < 2) return null;
    s.choresWeek = s.weekNumber;
    return {
      tier: 2, label: 'THE SUPER',
      text: 'The super is short-handed: help with the boiler and the trash tonight, and $40 comes off your next rent.',
      choices: [
        { text: 'Do the chores tonight (-$40 rent)', apply: (st) => { st.rentCredit = (st.rentCredit || 0) + 40; st.eveningDoneDay = st.day; st.eveningNoteDay = st.day; return '$40 off next rent. Tonight belongs to the boiler.'; } },
        { text: 'Not this week', apply: () => 'You keep your evening.' },
      ],
    };
  }

  startNextEvent() {
    this.eventT = 0;
    this.eventOutcome = '';
    const e = this.eventQueue.shift() || null;
    this.activeEvent = e ? { ...e } : null;
    if (e && e.tier === 3) this.state.lastCrisisDay = this.state.day;   // crises cool down (events.js)
    if (e && e.tier === 3) audio.playSting();     // crisis lands with weight
    if (e && e.effect) {
      this.eventOutcome = e.effect(this.state) || '';
      this.settleCard(e);
      this.state.clamp();
      this.state.save();
    }
  }

  chooseEventOption(opt) {
    if (!this.activeEvent?.choices) return;   // a second tap queued behind the first (2026-12-04)
    this.settleCard(this.activeEvent);
    this.eventOutcome = opt.apply(this.state) || '';
    // `after`: an option may explain itself once chosen (the recall card's answer and reason).
    this.activeEvent = { ...this.activeEvent, choices: null, resolved: true, subtext: opt.after || this.activeEvent.subtext };
    this.eventT = 0;
    this.state.clamp();
    this.state.save();
  }

  // ---------- tutorial ----------

  tutorialVisible() {
    // Settings sit above the tutorial: while it is open, the tutorial neither draws nor takes taps,
    // so Close, the volume bars and New game always work (they were unreachable at the start of a
    // fresh run, when the tutorial is always showing).
    if (this.settingsOpen || this.resumePrompt || this.staleTab) return false;
    if (this.state.tutorialSeen) return false;
    const step = TUTORIAL_STEPS[this.state.tutorialStep];
    return !!step && step.phase === this.phase && (!step.ready || step.ready(this));
  }

  /** The current tutorial step has been read. A tap that also pressed a real button can move the
   *  player to another screen: the tutorial then jumps ahead to that screen's steps, if it has any
   *  still to come, and otherwise waits for this screen to come round again (QA round 3 #4). */
  advanceTutorial(toPhase = null, fromPhase = this.phase) {
    const s = this.state;
    let i = s.tutorialStep + 1;
    if (toPhase && toPhase !== fromPhase) {
      const j = TUTORIAL_STEPS.findIndex((st, k) => k >= i && st.phase === toPhase);
      if (j > i) i = j;
    }
    s.tutorialStep = i;
    if (i >= TUTORIAL_STEPS.length) s.tutorialSeen = true;
  }

  replayTutorial() {
    this.state.tutorialSeen = false;
    this.state.tutorialStep = 0;
    this.settingsOpen = false;
    this.state.save();
  }

  // ---------- transitions between phases ----------

  goBrowse() {
    const s = this.state;
    if (this.restDay) { this.message = "You're too sick to work today."; return; }
    if (s.phoneCut) { this.message = this.phoneCutMessage(); return; }
    if (s.listingsLockedToday) { this.message = 'Your phone is dead. No listings today.'; return; }
    this.selectedGig = null;
    this.listScroll = 0;
    this.listScrollPx = 0;
    this.message = '';
    this.setPhase('BROWSE', 'phone');
  }

  /** Energy is a hard gate at accept time: travel + the gig's base cost (QA #1). */
  canAffordGig(gig) {
    const s = this.state;
    const need = travelCost(gig, s) + gigEnergyCost(gig, s);
    if (s.energy < need) return { ok: false, reason: `Not enough energy — this needs ${need}, you have ${Math.round(s.energy)}.` };
    if (gig.hours > s.hoursLeft) return { ok: false, reason: `Not enough hours left today (${gig.hours}h needed, ${s.hoursLeft}h left).` };
    // The stall's stock is paid up front, from your own cash (reviewer Q6, 2026-12-03).
    if (gig.choiceTree === 'marketDay' && s.cash < MIN_STOCK) return { ok: false, reason: `The stall needs at least $${MIN_STOCK} of thrift stock up front. You have $${Math.floor(s.cash)}.` };
    return { ok: true, need };
  }

  acceptGig(gig) {
    const check = this.canAffordGig(gig);
    if (!check.ok) { this.message = check.reason; audio.playError(); return false; }
    this.currentGig = gig;
    const s0 = this.state;
    s0.activeGig = { gig, before: { cash: s0.cash, stress: s0.stress, reputation: s0.reputation, energy: s0.energy, health: s0.health, hoursLeft: s0.hoursLeft } };
    if (gig.remote) s0.monthMath.travelSaved += s0.energyPerTravel;
    else if (s0.energyPerTravel < 3) s0.monthMath.travelSaved += 3 - s0.energyPerTravel;
    audio.playAccept();
    spawnBurst(310, 552, { color: '#ffd700' });   // burst at the Accept button
    this.snapshot = { cash: this.state.cash, stress: this.state.stress, rep: this.state.reputation, energy: this.state.energy };
    this.outcomeTexts = [];
    this.state.todayGigs = this.state.todayGigs.filter((g) => g !== gig);
    if (gig.remote) {
      this.message = 'Working remotely — no travel needed.';
      this.startGig();
    } else {
      this.state.energy -= travelCost(gig, this.state);
      this.state.monthMath.travelEnergy += travelCost(gig, this.state);
      this.state.clamp();
      this.travelT = 0;
      this.setPhase('TRAVEL', 'commute');
    }
    this.state.save();
    return true;
  }

  startGig() {
    this.qte = null;
    this.qteKind = null;
    this.pendingOutcome = null;
    // Said at the door: a first meeting, or how the last job with this client went (clients.js).
    this.clientGreeting = clientGreeting(this.state, this.currentGig.client);
    this.setPhase('GIG', 'doorway');
    this.enterNode(getNode(this.currentGig.choiceTree, 0));
  }

  /** A node with `minigame` runs that EI game before continuing to `next`. */
  enterNode(node) {
    if (!node) { this.node = null; this.afterChoices(); return; }
    if (node.minigame) {
      this.node = null;
      this.qte = createEIGame(node.minigame, this.state);
      this.resultLessonChecked = false;
      this.qteKind = 'ei';
      this.eiNext = node.next;
      this.qteReadyT = 0;
      this.qteEndTimer = 0;
      return;
    }
    this.node = node;
  }

  /** A choice resolves into the client's reaction and a takeaway, shown until the player taps on
   *  (2026-10-02). It used to jump straight on with a generic line nobody saw until the receipt. */
  choose(choice) {
    if (this.pendingOutcome) return;
    const { effects, outcomeText, lesson, landed } = resolveChoice(this.state, choice);
    if (this.currentGig.otisStudio) noteOtisChoice(this.state, choice.text);
    const text = fillClient(outcomeText, this.currentGig.client);
    this.outcomeTexts.push(text);
    const known = this.lessonKnown(lesson);
    this.noteLesson(lesson);
    this.node = null;
    this.pendingOutcome = { choice: choice.text, text, lesson, effects, landed, known, next: choice.next || null };
    // lift off the card's own effect line (not the sentence being read) and arc up to the meters
    effectTokens(effects).forEach((tk, i) => spawnFlyToken(120 + i * 90, 222, tk.key, tk.text, tk.color, { delay: 0.25 + i * 0.08, calm: this.state.settings.reduceMotion }));
    (landed ? audio.playTick : audio.playError)();
  }

  /** Tap past the reaction card: on to the next node, or to the challenge / receipt. */
  continueOutcome() {
    const o = this.pendingOutcome;
    if (!o) return;
    this.pendingOutcome = null;
    if (o.next) this.enterNode(getNode(this.currentGig.choiceTree, o.next));
    else this.afterChoices();
  }

  /** Seen before, this run or an earlier one: the card can be compact (2026-10-07 pacing). */
  lessonKnown(lesson) {
    const s = this.state;
    return !!lesson && ((s.lessonsSeen || []).includes(lesson) || (s.lessonsKnown || []).includes(lesson));
  }

  /** Every takeaway the player was shown this run, once each, for the day-30 summary. */
  noteLesson(lesson) {
    if (!lesson) return;
    const seen = this.state.lessonsSeen || (this.state.lessonsSeen = []);
    if (!seen.includes(lesson)) seen.push(lesson);
  }

  afterChoices() {
    this.node = null;
    if (this.currentGig.hasQTE) {
      this.qte = createQTE(this.currentGig, this.state);
      this.resultLessonChecked = false;
      this.qteKind = 'skill';
      this.qteFxFired = false;
      this.qteEndTimer = 0;
      this.qteReadyT = 0; // brief "GET READY" beat before input goes live — see update()
      // The first time a player meets each microgame, its how-to card waits for a tap before the
      // clock starts (QA round 2 #20: some games were over before they were understood).
      this.qteIntroHold = !(this.state.seenMicrogames || []).includes(this.qte.introKey || this.qte.name);
    } else {
      this.finishGig(null);
    }
  }

  finishEIGame(result) {
    const s = this.state;
    const fx = result.effects || {};
    s.reputation += fx.rep || 0;
    s.stress += fx.stress || 0;
    s.cash += fx.cash || 0;
    s.clamp();
    if (result.success) { s.eiWins += 1; triggerTint('#2ecc71', 0.2); } else triggerShake(5, 0.2);
    this.noteLesson(result.lesson);
    this.outcomeTexts.push(result.summary || (result.success ? 'You read the room.' : 'You misread the room.'));
    this.qte = null;
    this.qteKind = null;
    this.qteEndTimer = 0;
    // Reading people has a visible economic payoff: the client is far likelier to become a regular.
    if (result.success && !this.currentGig.isRepeat && !s.repeatClients.includes(this.currentGig.client) && Math.random() < 0.5) {
      s.repeatClients.push(this.currentGig.client);
      this.outcomeTexts.push(`${this.currentGig.client} asks for your number. New regular.`);
    }
    const next = this.eiNext;
    this.eiNext = null;
    if (next) this.enterNode(getNode(this.currentGig.choiceTree, next));
    else this.afterChoices();
    s.save();
  }

  /** One ledger for the whole gig. Every line is applied to state in order and the headline is
   *  their sum — so the headline, the itemized breakdown, and the real change in cash can never
   *  disagree (QA #3 / #7, where the headline showed the post-penalty payout while the cash
   *  delta also included choice-tree money). */
  finishGig(qteResult) {
    const s = this.state;
    const gig = this.currentGig;
    if (qteResult) this.noteLesson(qteResult.lesson);
    s.energy -= gigEnergyCost(gig, s);
    s.hoursLeft -= gig.hours;
    s.monthMath.paidHours += gig.hours;
    s.monthMath.gigs += 1;

    const items = [];
    const base = gig.payout;
    items.push({ label: gig.title, amount: base });
    let payout = base;
    // What you are good at pays more (game/mastery.js): the level you already hold in this job.
    const skillPay = masteryPay(s, gig);
    if (skillPay > 0) {
      const lvl = masteryLevel(s, gig.choiceTree);
      items.push({ label: `${LEVEL_NAMES[lvl]} at ${TRADES[gig.choiceTree].trade.toLowerCase()} (+${Math.round(LEVEL_PAY[lvl] * 100)}%)`, amount: skillPay });
      payout += skillPay;
    }
    if (qteResult && qteResult.items) {
      // Long-form jobs (game/longform.js): what the shift earned IS the result, line by line,
      // instead of a bonus or pay cut on the payout.
      for (const it of qteResult.items) { if (it.amount) items.push(it); payout += it.amount; }
      if (qteResult.success) s.reputation += 0.1; else s.stress += 3;
    } else if (qteResult) {
      if (qteResult.success) {
        const bonus = Math.round(base * (qteResult.score / 500));
        if (bonus > 0) items.push({ label: `Challenge bonus (score ${qteResult.score})`, amount: bonus });
        payout += bonus;
        s.reputation += 0.1;
      } else {
        const share = gig.exacting ? 0.5 : 0.3;   // uptown clients expect your best work (career.js)
        const cut = Math.round(base * share);
        items.push({ label: `Fumbled the challenge (-${share * 100}%)`, amount: -cut });
        payout -= cut;
        s.reputation -= 0.2;
        // 3, was 5 (and 10 before that): nine gigs have a challenge since 2026-10-02 (six since
        // 2026-09-29, three before), so a month holds proportionally more chances to fumble; 10 x
        // 3/9 keeps the month's total stress where the balance bands (tests/unit/balance.test.js)
        // were designed.
        s.stress += 3;
        spawnFloatingText(229, 20, '+stress', { color: '#e74c3c', size: 14 });
      }
    }

    // scam roll — risk% chance the client stiffs you, worse with flaky clients
    let scamText = '';
    const scamChance = gig.risk * (gig.clientReliability <= 2 ? 1.5 : 1) * (gig.isRepeat ? 0.5 : 1) * scamMultiplier(s.twist) * backgroundScamMultiplier(s) * (owns(s, 'cabinet') ? 0.7 : 1);
    if (Math.random() * 100 < scamChance && payout > 0) {   // nothing to withhold from a job run at a loss
      const kept = Math.random() * 0.5;
      const lost = payout - Math.round(payout * kept);
      s.monthMath.lostToNonPayment += Math.max(0, lost);
      if (lost > 0) items.push({ label: kept < 0.1 ? 'Client vanished without paying' : 'Client short-changed you', amount: -lost });
      payout -= lost;
      s.stress += 15;
      scamText = kept < 0.1 ? 'The client vanished without paying. Scammed!' : 'The client short-changed you with a shrug.';
      audio.playStress();
      triggerShake(7, 0.28);
      triggerTint('#e74c3c', 0.3);
    }

    // steady-work event: double pay
    if (s.doublePayDays > 0 && payout > 0) {
      items.push({ label: 'Steady contract ×2', amount: payout });
      payout *= 2;
      this.outcomeTexts.push('Steady contract: payout doubled!');
    }

    // Twist rules that reward a plan (2026-10-07): Heat Wave pays the day's first gig 15% more,
    // the New App pays a streak bonus on every third app gig of the week.
    const doneToday = s.gigHistory.filter((g) => g.day === s.day).length;
    if (s.twist === 'heatwave' && doneToday === 0 && payout > 0) {
      const early = Math.round(base * 0.15);
      items.push({ label: 'Early start, before the heat', amount: early }); payout += early;
    }
    if (s.twist === 'appBoom' && APP_GIGS.includes(gig.choiceTree)) {
      s.weekStats.appGigs = (s.weekStats.appGigs || 0) + 1;
      if (s.weekStats.appGigs % 3 === 0) { items.push({ label: 'App streak bonus', amount: 40 }); payout += 40; }
    }
    // A regular who is happy with the work tips (depth.js clientStanding).
    const standingBefore = clientStanding(s, gig.client);
    if (standingBefore === 'regular' && !scamText && (!qteResult || qteResult.success) && Math.random() < 0.4) {
      const tip = 10 + Math.floor(Math.random() * 6);
      items.push({ label: `Tip from ${gig.client}`, amount: tip }); payout += tip;
      s.monthMath.tips += tip;
    }
    if (s.hasToolBelt && gig.type === 'physical') s.monthMath.toolBeltExtra += Math.round(base - base / 1.3);
    // The app's streak and quest bonuses, the moment they are earned (game/app.js).
    for (const line of noteAppJob(s, gig, payout)) { items.push(line); payout += line.amount; }
    // A job done well counts toward its trade; a new level is said on the receipt screen.
    const levelUp = noteJobDone(s, gig, !qteResult || qteResult.success);
    if (levelUp) this.outcomeTexts.push(`Level up: ${levelUp.name} at ${levelUp.trade.toLowerCase()}. These jobs now pay ${Math.round(LEVEL_PAY[levelUp.level] * 100)}% more${levelUp.level === 2 ? ', and specialist jobs will ask for you' : ''}.`);

    // Money that changed hands during the job (choice-tree / EI effects already applied to state)
    const onTheJob = Math.round(s.cash - this.snapshot.cash);
    if (onTheJob !== 0) items.push({ label: onTheJob > 0 ? 'Extra on the job' : 'Spent on the job', amount: onTheJob });

    s.cash += payout;
    s.totalEarned += payout;
    s.gigsCompleted += 1;
    s.weekStats.gigsDone += 1;
    s.weekStats.totalEarned += payout;
    s.reputation += 0.05;
    if (gig.location === 'sketchy') s.stress += 5;
    if (s.reputation >= 3 && !gig.isRepeat && Math.random() < 0.3 && !s.repeatClients.includes(gig.client)) {
      s.repeatClients.push(gig.client);
    }
    s.gigHistory.push({ day: s.day, title: gig.title, payout });
    const bt = s.monthMath.byType[gig.type] || (s.monthMath.byType[gig.type] = { earned: 0, hours: 0, gigs: 0 });
    bt.earned += payout; bt.hours += gig.hours; bt.gigs += 1;
    if (this.qte && qteResult) s.microgamePlays[this.qte.name] = (s.microgamePlays[this.qte.name] || 0) + 1;
    s.activeGig = null;
    s.clamp();

    const total = items.reduce((a, i) => a + i.amount, 0);
    // A client's one-line review, in the player's pronouns. Picked by gig count, not Math.random,
    // so it never shifts the random sequence the rest of the game (and its tests) depend on.
    const pleased = s.reputation >= this.snapshot.rep;
    // The client remembers: a job that left your reputation intact and paid in full went well.
    rememberClient(s, gig.client, gig.title, pleased && !scamText);
    const otisLine = noteOtisGig(s, gig);
    if (otisLine) this.outcomeTexts.push(otisLine);
    // A standing booking ends the first time it goes badly.
    if (gig.contract && !(pleased && !scamText)) {
      s.contracts = (s.contracts || []).filter((c) => c.client !== gig.client);
      this.outcomeTexts.push(`${gig.client} ends the standing booking.`);
    }
    const pool = pleased ? GOOD_REVIEWS : MIXED_REVIEWS;
    const review = withPronouns(pool[s.gigsCompleted % pool.length], s.character);
    // The phone (ui/phone.js): the pay lands in the bank, the client rates you, the app keeps score.
    if (payout > 0) notify(this, 'bank', `+$${payout} from ${gig.title}`);
    notify(this, 'ratings', `${gig.client || 'Your client'}: "${review}"`);
    for (const line of items.filter((i) => /streak|quest/i.test(i.label))) notify(this, 'hustl', `${line.label}: +$${line.amount}`);
    if (levelUp) notify(this, 'hustl', `Level up: ${levelUp.name} at ${levelUp.trade.toLowerCase()}.`);
    this.results = {
      review,
      payout,
      total,
      items,
      net: netFor(items, gig.hours),
      scamText,
      qteResult,
      outcomeTexts: this.outcomeTexts,
      deltas: {
        cash: Math.round(s.cash - this.snapshot.cash),
        stress: s.stress - this.snapshot.stress,
        rep: s.reputation - this.snapshot.rep,
        energy: s.energy - this.snapshot.energy,
      },
    };
    this.resultsT = 0;
    this.receiptShown = 0;
    this.receiptStamped = false;
    this.qte = null;
    this.qteKind = null;
    this.setPhase('RESULTS', 'receipt');
    if (total > 0) {
      audio.playCashIn();
      spawnBurst(400, 182, { color: '#2ecc71', count: 18 });
      spawnFloatingText(400, 160, `+$${total}`, { color: '#2ecc71', size: 20 });
    }
    if (s.reputation > this.snapshot.rep) {
      spawnBurst(344, 28, { color: '#f1c40f', count: 10, speed: 70 });
    }
    if (s.energy <= 0) this.message = "You're completely spent. That's the day.";
    s.save();
  }

  /** No more work today: Continue from a receipt would go to the evening. */
  dayOver() {
    const s = this.state;
    const canBrowse = !s.phoneCut && !s.listingsLockedToday;
    return !(canBrowse && s.hoursLeft >= 1 && s.energy >= 8 && s.todayGigs.length > 0);
  }

  /** An evening with nothing that needs you: no bills tonight or tomorrow (the evening before bills
   *  keeps its forecast and Pay early), nothing overdue, no chores note,
   *  and not the last night of the run (the summary comes next). It can be slept through. */
  quietEvening() {
    const s = this.state;
    if (this.restDay || this.skippedDay || this.billsOpen || this.wrapUpOpen) return false;
    if (s.daysUntilBills <= 1 || s.unpaidRent > 0 || s.phoneCut || s.eveningNoteDay === s.day) return false;
    return s.freePlay || s.day < RUN_LENGTH_DAYS;
  }

  /** Sleep through a quiet evening straight from the last receipt. A late ping still comes in:
   *  then the evening opens as usual, so the choice it asks for is never skipped. */
  fastForwardEvening() {
    if (!this.dayOver() || !this.quietEvening()) return;
    this.results = null;
    this.message = '';
    if (this.rollPing()) { this.goEvening(); return; }
    this.sleep();
  }

  continueFromResults() {
    this.results = null;
    const s = this.state;
    if (!this.dayOver()) {
      this.goBrowse();
    } else {
      this.message = s.energy < 8 ? "You're completely spent. Time to head home." : '';
      this.goEvening();
    }
  }

  goEvening() {
    const s = this.state;
    this.shopOpen = false;
    if (s.eveningNoteDay === s.day) this.eveningOutcome = 'You spend the evening on the boiler and the trash. $40 comes off your next rent.';
    if (s.daysUntilBills <= 0) {
      this.billsOpen = true;
      this.billsHint = null;
      this.billsPaid = { rent: !!s.rentPrepaid, phone: false, food: false };
      this.billsPaidEarly = !!s.rentPrepaid;
      s.rentPrepaid = false;   // used up: next week's rent is due as normal
      this.saveBillNight();
      s.save();
    }
    // A late-night ping: someone wants you at 6 a.m. tomorrow. Whether you take it is the
    // work-life-balance beat — the modal shows tomorrow's energy either way.
    this.rollPing();
    if (this.phase !== 'EVENING') this.setPhase('EVENING', 'dusk');
  }

  /** The late-night ping, rolled once per evening. True when one came in. */
  rollPing() {
    const s = this.state;
    if (!this.restDay && s.day >= 3 && s.eveningDoneDay !== s.day && !this.ping && Math.random() < 0.35) {
      const gig = makeReferralGig(s);
      gig.title = 'Early call: ' + gig.title.replace('Referral: ', '');
      gig.description = 'They need you at 6 a.m. sharp.';
      this.ping = { gig, resolved: false, text: '' };
      notify(this, 'texts', `"${gig.title.replace('Early call: ', '')} tomorrow, 6 a.m. sharp. $${gig.payout}. You in?"`, { banner: false });
    }
    return !!(this.ping && !this.ping.resolved);
  }

  backFromEvening() {
    if (this.billsOpen || this.wrapUpOpen || this.restDay) return;
    this.message = '';
    this.setPhase('MORNING', 'fade');
  }

  resolvePing(choice) {
    const s = this.state;
    const p = this.ping;
    if (!p || p.resolved) return;
    // "Decide later" (QA round 3 #6): the ping is a message, not a wall. It waits as a button on
    // the evening screen, so Back, the Shop and the evening choices are all reachable.
    if (choice === 'later') { p.snoozed = true; return; }
    if (choice === 'accept') {
      s.lateGigTomorrow = p.gig;
      s.tiredTomorrow = true;
      p.text = `You take it. $${p.gig.payout} on tomorrow's board, but you'll wake up 15 energy short.`;
    } else if (choice === 'counter') {
      if (Math.random() < 0.55) {
        p.gig.payout = Math.round(p.gig.payout * 1.2);
        p.gig.description = 'Moved to 9 a.m. at your rate.';
        s.lateGigTomorrow = p.gig;
        p.text = `They agree to 9 a.m. at +20%. $${p.gig.payout} on tomorrow's board, no early alarm.`;
        s.reputation += 0.1;
      } else {
        p.text = 'They pass. Someone else will take the 6 a.m. Your evening stays yours.';
      }
    } else {
      s.energy = Math.min(100, s.energy + 5);
      s.health += 2;
      p.text = 'You say no. It feels strange, then it feels good. +5 energy, +2 balance.';
    }
    p.resolved = true;
    s.clamp();
    s.save();
  }

  /** Evening choice: one per evening. 'winddown' and 'checkin' open a minigame; 'hustle' is instant. */
  eveningChoice(id) {
    const s = this.state;
    if (s.eveningDoneDay === s.day || this.billsOpen || this.wrapUpOpen) return;
    if (id === 'hustle') {
      const owl = backgroundOf(s).id === 'nightowl';
      const cash = Math.round((20 + Math.floor(Math.random() * 21)) * (owl ? 1.5 : 1));
      s.cash += cash; s.totalEarned += cash; s.weekStats.totalEarned += cash;
      s.stress += 8; s.energy -= 10; s.health -= 3; s.tiredTomorrow = owl ? 'light' : true;
      s.monthMath.lateHustles += 1; s.monthMath.hustleCash += cash;
      s.eveningDoneDay = s.day;
      s.clamp();
      this.eveningOutcome = `Late hustle: +$${cash}. You'll feel it in the morning.`;
      audio.playCashIn();
      spawnFloatingText(580, 300, `+$${cash}`, { color: '#2ecc71', size: 20 });
      s.save();
      return;
    }
    this.qte = createEveningGame(id === 'checkin' ? 'checkin' : 'breathe', this.state);
    this.resultLessonChecked = false;
    this.qteKind = 'evening';
    this.qteReadyT = 0;
    this.qteEndTimer = 0;
    this.setPhase('EVENING_GAME', 'doorway');
  }

  finishEveningGame(result) {
    const s = this.state;
    this.noteLesson(result.lesson);
    const fx = result.effects || {};
    if (this.qte && this.qte.name === 'WIND DOWN') {
      const relief = Math.round((8 + Math.round((result.score / 100) * 12)) * windDownMultiplier(s.twist));
      s.stress -= relief;
      s.health += 3;
      s.calmTonight = true;
      s.eveningsRested += 1;
      s.weekStats.eveningsRested += 1;
      const how = result.score >= 85 ? 'Your breathing and the box moved as one.' : result.score >= 60 ? 'You found the rhythm.' : 'It took a while to settle, but you stayed with it.';
      this.eveningOutcome = `${how} -${relief} stress, +3 balance. Tomorrow's timed challenges will feel easier.`;
    } else {
      s.support += Math.round((fx.support || 0) * supportMultiplier(s.twist) * (backgroundOf(s).id === 'local' ? 0.8 : 1));
      s.stress += fx.stress || 0;
      s.health += 2;
      s.eveningsRested += 1;
      s.weekStats.eveningsRested += 1;
      this.eveningOutcome = `${result.summary} Support +${fx.support || 0}.`;
    }
    s.eveningDoneDay = s.day;
    s.clamp();
    this.qte = null;
    this.qteKind = null;
    this.setPhase('EVENING', 'fade');
    audio.playWarm();
    s.save();
  }

  billAmount(kind) {
    const s = this.state;
    if (kind === 'rent') return Math.max(0, RENT + rentExtra(s.twist) + rentSurcharge(s) - (s.rentCredit || 0)) + s.unpaidRent - (this.billsPartial || 0);
    if (kind === 'phone') return PHONE + s.unpaidPhone;
    return FOOD;
  }

  payBill(kind) {
    const s = this.state;
    const amt = this.billAmount(kind);
    if (this.billsPaid[kind]) return;
    if (s.cash < amt) {
      // Never a silent no (QA round 3 #2): say how much is missing and what happens next.
      const short = Math.ceil(amt - s.cash);
      const later = kind === 'food' ? 'Groceries are in the Shop once you can afford them.' : 'Skip it for now and pay it any morning once you have it.';
      this.billsHint = { kind, text: `Not enough cash: $${short} short. ${later}`, at: performance.now() };
      audio.playError();
      return;
    }
    this.billsHint = null;
    s.cash -= amt;
    this.billsPaid[kind] = true;
    if (kind === 'rent') s.monthMath.rentPaid += amt; else s.monthMath.phonePaid += amt;
    if (kind === 'rent') { s.unpaidRent = 0; s.rentOverdueDays = 0; s.rentGraceDays = 0; s.rentCredit = 0; this.billsPartial = 0; }
    if (kind === 'phone') { s.unpaidPhone = 0; s.phoneCut = false; }
    audio.playCashOut();
    this.saveBillNight();
    s.save();
  }

  /** What the player can put toward rent they cannot pay in full: everything but $20 for food,
   *  if that is at least $50 and still short of the whole amount. 0 = not offered. */
  partialRentAmount() {
    const s = this.state;
    const owed = this.billsOpen && !this.billsPaid.rent ? this.billAmount('rent') : s.unpaidRent;
    const pay = Math.floor(Math.min(owed, s.cash - 20));
    return owed > 0 && pay >= 50 && pay < owed ? pay : 0;
  }

  /** Part of the rent now. Paying at least half of what is owed buys a grace week before the
   *  eviction clock moves again: landlords take partial payments, and a month should turn on
   *  choices, not on one bad week (2026-10-07). */
  payRentPartial(amount = this.partialRentAmount()) {
    const s = this.state;
    const owed = this.rentOwedNow();
    const amt = Math.floor(Math.min(amount || 0, owed, s.cash));
    if (amt <= 0 || amt >= owed) return;
    s.cash -= amt;
    s.monthMath.rentPaid += amt;
    s.monthMath.partialRent += amt;
    if (this.billsOpen && !this.billsPaid.rent) this.billsPartial = (this.billsPartial || 0) + amt;
    else s.unpaidRent -= amt;
    const grace = amt >= owed / 2;
    if (grace) s.rentGraceDays = 7;
    audio.playCashOut();
    const msg = `Paid $${amt} toward rent. ${grace ? 'The landlord gives you a grace week.' : 'Pay half or more to earn a grace week.'}`;
    if (this.billsOpen) this.billsHint = { kind: 'rent', text: msg, at: performance.now() };
    else this.message = msg;
    this.saveBillNight();
    s.save();
  }

  /** What rent is owed right now: this week's bill while the bills screen is open, otherwise the
   *  overdue balance. */
  rentOwedNow() {
    return this.billsOpen && !this.billsPaid.rent ? this.billAmount('rent') : this.state.unpaidRent;
  }

  /** The "Pay rent" panel (QA round 4 #2): the player picks the amount, from $10 up to all of it,
   *  instead of a fixed partial sum. Opens on whatever is owed now. */
  openRentPay() {
    const s = this.state;
    const owed = this.rentOwedNow();
    if (owed <= 0 || s.cash < 10) return;
    const most = Math.floor(Math.min(owed, s.cash));
    this.rentPay = { amount: most };
  }
  /** Change the amount by `delta` (or set it, when `to` is given), kept between $10 and the most the
   *  player can pay. */
  adjustRentPay(delta, to = null) {
    if (!this.rentPay) return;
    const most = Math.floor(Math.min(this.rentOwedNow(), this.state.cash));
    const v = to !== null ? to : this.rentPay.amount + delta;
    this.rentPay.amount = Math.max(Math.min(10, most), Math.min(most, Math.round(v)));
  }
  confirmRentPay() {
    if (!this.rentPay) return;
    const owed = this.rentOwedNow();
    const amt = Math.floor(Math.min(this.rentPay.amount, owed, this.state.cash));
    this.rentPay = null;
    if (amt <= 0) return;
    if (amt >= owed) {
      if (this.billsOpen && !this.billsPaid.rent) this.payBill('rent'); else this.payDebt('rent');
    } else this.payRentPartial(amt);
  }

  /** This week's rent, paid early from the apartment or the evening (QA round 3 #8). The bills
   *  screen then shows it already paid. Overdue rent is paid with payDebt('rent') instead. */
  rentEarlyAmount() { return Math.max(0, RENT + rentExtra(this.state.twist) + rentSurcharge(this.state) - (this.state.rentCredit || 0)); }
  canPayRentEarly() {
    const s = this.state;
    return !s.rentPrepaid && s.unpaidRent === 0 && s.daysUntilBills > 0 && s.cash >= this.rentEarlyAmount();
  }
  /** Pay early asks first (QA round 4 #8): a stray tap should not spend $180. */
  askPayRentEarly() { if (this.canPayRentEarly()) this.confirmRentEarly = true; }
  payRentEarly() {
    const s = this.state;
    this.confirmRentEarly = false;
    if (!this.canPayRentEarly()) return;
    const amt = this.rentEarlyAmount();
    s.cash -= amt;
    s.monthMath.rentPaid += amt;
    s.rentPrepaid = true;
    s.rentCredit = 0;
    audio.playCashOut();
    this.message = `Rent paid early: -$${amt}. It is ticked off when the bills come due.`;
    spawnFloatingText(485, 360, `-$${amt}`, { color: '#ff6b5e', size: 18 });
    s.save();
  }

  closeBills() {
    const s = this.state;
    if (!this.billsPaid.rent) {
      let owe = Math.max(0, RENT + rentExtra(s.twist) + rentSurcharge(s) - (s.rentCredit || 0)) - (this.billsPartial || 0);
      // Tight-Knit Block / Neighborhood Kid: once a month Dee covers up to $100 of a short rent.
      if (owe > 0 && !s.deeCovered && (s.twist === 'tightKnit' || backgroundOf(s).id === 'local')) {
        const cover = Math.min(100, owe);
        owe -= cover; s.deeCovered = true;
        this.message = `Dee slips $${cover} under your door for rent. "Pay it forward."`;
      }
      s.unpaidRent += Math.max(0, owe);
      if (s.unpaidRent > 0 && !s.monthMath.firstOverdueDay) s.monthMath.firstOverdueDay = s.day;
    }
    s.rentCredit = 0;
    this.billsPartial = 0;
    if (!this.billsPaid.phone) { s.unpaidPhone += PHONE; s.phoneCut = true; }
    s.hungry = !this.billsPaid.food;
    s.daysUntilBills = 7;
    this.billsOpen = false;
    this.wrapUpOpen = true;   // weekly wrap-up follows bills
    s.billNight = null;
    s.wrapUpPending = true;
    s.save();
  }

  finishWrapUp() {
    const s = this.state;
    this.wrapUpOpen = false;
    s.wrapUpPending = false;
    const questLine = appWeekEnd(s);
    if (questLine) this.message = questLine;
    s.weekNumber += 1;
    s.weekStats = { startingCash: s.cash, gigsDone: 0, totalEarned: 0, daysWithEvents: 0, eveningsRested: 0 };
    // rotate the repeat-client pool weekly: ~30% stay loyal, the rest must be re-won
    s.repeatClients = s.repeatClients.filter(() => Math.random() < 0.3);
    s.save();
  }

  payDebt(kind) {
    const s = this.state;
    let paid = 0;
    if (kind === 'rent' && s.cash >= s.unpaidRent && s.unpaidRent > 0) {
      paid = s.unpaidRent;
      s.monthMath.rentPaid += paid;
      s.cash -= s.unpaidRent; s.unpaidRent = 0; s.rentOverdueDays = 0; s.rentGraceDays = 0;
    }
    if (kind === 'phone' && s.cash >= s.unpaidPhone && s.unpaidPhone > 0) {
      paid = s.unpaidPhone;
      s.monthMath.phonePaid += paid;
      s.cash -= s.unpaidPhone; s.unpaidPhone = 0; s.phoneCut = false;
    }
    if (paid > 0) {
      audio.playCashOut();
      this.message = kind === 'rent' ? `Overdue rent paid. The eviction clock stops.` : 'Phone bill paid. Listings are back.';
      spawnFloatingText(485, 360, `-$${paid}`, { color: '#ff6b5e', size: 18 });
    }
    s.save();
  }

  /** What the next bills night needs: rent (unless paid early), anything overdue, phone and food. */
  billsDueTotal() {
    const s = this.state;
    return (s.rentPrepaid ? 0 : this.rentEarlyAmount()) + (s.unpaidRent || 0) + PHONE + FOOD;
  }

  buyUpgrade(up) {
    const s = this.state;
    if (s.cash < up.cost) return;
    const cashBefore = s.cash;
    if (up.canBuy) {
      if (!up.canBuy(s)) return;
      s.cash -= up.cost;
      up.apply(s);
    } else {
      if (s.upgradesOwned.includes(up.name)) return;
      s.cash -= up.cost;
      s.upgradesOwned.push(up.name);
      up.apply(s);
    }
    audio.playCashOut();
    const worry = applySpendWorry(s, this.billsDueTotal(), cashBefore);
    if (worry) this.message = worryLine(worry);
    s.save();
  }

  sleep() {
    const s = this.state;
    if (this.billsOpen || this.wrapUpOpen) return;
    const unanswered = this.ping && !this.ping.resolved;
    // Day 30 is the run. The summary comes first; Free Play is an explicit choice (QA #4).
    if (!s.freePlay && s.day >= RUN_LENGTH_DAYS) {
      appNight(s, s.gigHistory.filter((g) => g.day === s.day).length);   // day 30 counts too (reviewer Q7)
      s.runComplete = true;
      noteMonthEnd(s);
      s.save();
      this.setPhase('SUMMARY', 'paper');
      return;
    }
    const fromDay = s.day;
    const appLine = appNight(s, s.gigHistory.filter((g) => g.day === s.day).length);
    s.paceLog = [...(s.paceLog || []), Math.round(s.totalEarned - (s.dayStartEarned || 0))].slice(-10);
    s.day += 1;
    s.daysUntilBills -= 1;
    if (s.unpaidRent > 0) {
      if ((s.rentGraceDays || 0) > 0) s.rentGraceDays -= 1;
      else s.rentOverdueDays += 1;
    }
    applyHealthDecay(s);
    tickMonth(s);
    s.ateYesterday = !s.hungry;
    s.energy = Math.min(100, s.energy + sleepRecovery(s));
    if (s.tiredTomorrow) { s.energy = Math.max(10, s.energy - (s.tiredTomorrow === 'light' ? 8 : 15)); s.tiredTomorrow = false; }
    if (backgroundOf(s).id === 'nightowl') s.energy = Math.max(10, s.energy - 10);   // slow mornings
    s.calm = !!s.calmTonight;
    s.calmTonight = false;
    s.stress = Math.max(0, s.stress - 8 - (owns(s, 'records') ? 3 : 0));
    if (owns(s, 'sofa')) s.health = Math.min(100, s.health + 1);
    s.hoursLeft = 12;
    if (s.doublePayDays > 0) s.doublePayDays -= 1;
    s.weather = rollWeather(s.twist);
    s.todayGigs = generateDailyGigs(s);
    // Otis's story (game/otis.js): one of his listings until the arc starts, then his own job.
    ensureOtisListing(s, s.todayGigs);
    const studio = otisStudioGig(s);
    if (studio) s.todayGigs.unshift(studio);
    if (s.lateGigTomorrow) { s.todayGigs.unshift(s.lateGigTomorrow); s.lateGigTomorrow = null; }
    this.message = '';
    if (s.rentOverdueDays >= 14) {
      this.setPhase('GAMEOVER', 'fade');
      s.save();
      return;
    }
    this.beginMorning();
    const worry = applyMorningWorry(s, this.billsDueTotal());
    if (unanswered && !this.message) this.message = "You never answered last night's ping. They found someone else.";
    if (appLine && !this.message) this.message = appLine;
    if (appLine) notify(this, 'hustl', appLine, { banner: false });
    notify(this, 'hustl', `${s.todayGigs.length} listings on the board for day ${s.day}.`);
    if (worry && !this.message) this.message = worryLine(worry);
    this.setPhase('MORNING', 'sunrise', { fromDay, toDay: s.day });
    s.save();
  }

  startFreePlay() {
    this.state.freePlay = true;
    this.state.save();
    this.phase = 'EVENING';
    this.sleep();
  }

  newGame() {
    // Who the last month made you, kept for the next summary ("last month: The Mover").
    const played = this.state.characterCreated && (this.state.day > 1 || this.state.gigsCompleted > 0);
    const prevTitle = played ? monthTitle(this.state).title : this.state.prevTitle;
    this.state.prevTitle = prevTitle;
    this.state.reset();
    rollMonth(this.state);
    this.state.weather = rollWeather(this.state.twist);
    this.state.todayGigs = generateDailyGigs(this.state);
    this.state.save();
    this.clearRun();
    this.setPhase('CREATE', 'fade');
  }

  /** Put away everything that belonged to the month just left. */
  clearRun() {
    this.message = '';
    this.currentGig = null;
    this.results = null;
    this.qte = null;
    this.qteKind = null;
    this.restDay = false;
    this.billsOpen = false;
    this.wrapUpOpen = false;
    this.settingsOpen = false;
    this.confirmReset = false;
    this.ping = null;
    this.eveningOutcome = '';
    this.ticker = { lines: [], idx: 0, t: 0 };
    this.eventQueue = [];
    this.activeEvent = null;
    this.repShown = this.state.reputation;
    this.creatorEditing = false;
    this.resumePrompt = false;
    this.confirmNewGame = false;
    this.mathOpen = false;
  }

  // ---------- career (game/career.js) ----------
  /** Day 30: move to the next home. Only from the month-end screen, so a second tap does nothing. */
  moveUp() {
    if (this.phase === 'SUMMARY' && this.state.runComplete && moveCheck(this.state).ok) this.nextMonth('up');
  }
  stayPut() {
    if (this.phase === 'SUMMARY' && this.state.runComplete && this.state.career) this.nextMonth('stay');
  }
  /** After an eviction: one home down, or the same month again from the room. */
  moveDown() {
    if (this.phase === 'GAMEOVER' && this.state.career && this.state.rentOverdueDays >= 14) this.nextMonth('evicted');
  }
  /** A debt paid on the day-30 screen can be what completes the career. */
  settleMonthEnd() { noteMonthEnd(this.state); this.state.save(); }
  nextMonth(how) {
    const s = this.state;
    s.prevTitle = monthTitle(s).title;
    s.reset(carryOver(s, how, this.rentEarlyAmount()));
    // A side goal the player has already met (owning the laptop) is no goal.
    for (let i = 0; i < 8; i++) { rollMonth(s); if (!goalOf(s)?.check(s)) break; }
    s.weather = rollWeather(s.twist);
    s.todayGigs = generateDailyGigs(s);
    s.save();
    this.clearRun();
    this.setPhase('MORNING', 'sunrise', { firstDay: true, toDay: 1, twist: homeOf(s).name });
    this.eventQueue = [arrivalCard(s, how), monthCard(s)].filter(Boolean);
    if (how !== 'stay') audio.playWarm();
  }

  buyFurniture(id) {
    const s = this.state;
    const f = furnitureOpen(s).find((x) => x.id === id);
    if (!f || s.cash < f.cost) return;
    const cashBefore = s.cash;
    s.cash -= f.cost;
    s.career.furniture = [...s.career.furniture, id];
    audio.playCashOut();
    const worry = applySpendWorry(s, this.billsDueTotal(), cashBefore);
    if (worry) this.message = worryLine(worry);
    s.save();
  }

  // ---------- frame ----------

  /** Which music the current moment wants (engine/audio.js music states). */
  musicStateFor() {
    switch (this.phase) {
      case 'BROWSE': case 'TRAVEL': case 'GIG': case 'RESULTS': return 'work';
      case 'EVENING': case 'EVENING_GAME': return 'evening';
      case 'SUMMARY': case 'GAMEOVER': return 'summary';
      default: return 'morning';
    }
  }

  update(dt) {
    Keys.pollGamepad(dt);
    updateFX(dt);
    audio.setMusicState(this.musicStateFor());
    this.musicCheckT = (this.musicCheckT || 0) + dt;
    if (this.musicCheckT >= 1) { this.musicCheckT = 0; audio.ensureMusic(); }
    stepToasts(this, dt);
    if (this.transition) {
      if (stepTransition(this.transition, dt)) this.transition = null;
      return; // the world holds still under the cover
    }
    if (this.hudTooltip) {
      this.hudTooltipT += dt;
      if (this.hudTooltipT > 3) { this.hudTooltip = null; this.hudTooltipT = 0; }
    }
    // Reputation feedback: any move of a quarter star or more is called out at the HUD stars.
    const repDelta = this.state.reputation - this.repShown;
    if (Math.abs(repDelta) >= 0.25) {
      spawnFloatingText(330, 30, `${repDelta > 0 ? '+' : ''}${repDelta.toFixed(1)} ★`, { color: repDelta > 0 ? '#f1c40f' : '#e74c3c', size: 16 });
      this.repShown = this.state.reputation;
    } else if (Math.abs(repDelta) > 0 && Math.abs(repDelta) < 0.25) {
      this.repShown += repDelta * Math.min(1, dt * 4);
    }
    // Settings (or the Welcome back prompt) is a pause, not an overlay the game plays behind
    // (round 3: opening Settings mid-challenge let the timer run out behind the panel, so the
    // player came back to FUMBLED). Everything below is game time; everything above — FX,
    // transitions, tooltips — is presentation and keeps animating.
    if (this.settingsOpen || this.resumePrompt || this.staleTab) return;
    if (this.phase === 'MORNING' && !this.tutorialVisible()) {
      if (this.ticker.idx < this.ticker.lines.length) {
        this.ticker.t += dt;
        if (this.ticker.t >= 3) { this.ticker.idx += 1; this.ticker.t = 0; }
      } else if (!this.activeEvent && this.eventQueue.length > 0) {
        this.startNextEvent();
      } else if (this.activeEvent) {
        this.eventT += dt;   // drives the modal fade-in; events now wait for a tap (QA #24)
      }
    }
    if (this.phase === 'TRAVEL') {
      this.travelT = Math.min(2, this.travelT + dt);
    }
    // Side goal reached mid-month: say so the moment it happens (end-of-month goals are judged on
    // the summary instead).
    const goal = goalOf(this.state);
    if (goal && !goal.atEnd && !this.state.sideGoalDone && goal.check(this.state)) {
      this.state.sideGoalDone = true;
      this.state.save();
      this.message = `Side goal complete: ${goal.text}`;
      audio.playSuccess();
      spawnBurst(400, 300, { color: '#f1c40f', count: 24 });
      spawnFloatingText(400, 280, 'SIDE GOAL!', { color: '#f1c40f', size: 24 });
    }
    if ((this.phase === 'GIG' || this.phase === 'EVENING_GAME') && this.qte && !this.tutorialVisible()) {
      // A short "GET READY" beat before a skill QTE springs on the player. Conversational games skip it.
      if (this.qteKind === 'skill' && this.qteIntroHold) {
        // how-to card is up: nothing moves until the player taps
      } else if (this.qteKind === 'skill' && this.qteReadyT < QTE_READY_DURATION) {
        this.qteReadyT += dt;
      } else {
        this.qte.update(dt);
        if (this.qte.done && !this.resultLessonChecked) {
          this.resultLessonChecked = true;
          this.resultLessonKnown = this.lessonKnown(this.qte.result?.lesson);
          const a = this.state.activeGig;
          if (a && this.qteKind === 'skill') { a.result = this.qte.result; a.outcomeTexts = this.outcomeTexts; this.state.save(); }
        }
        if (this.qte.done && this.qteKind === 'skill' && !this.qteFxFired) {
          this.qteFxFired = true;
          if (this.qte.result.success) triggerTint('#2ecc71', 0.22);
          else { triggerShake(8, 0.3); triggerTint('#e74c3c', 0.28); audio.haptic(HAPTIC.soft); }
          this.fiveStarsT = isFiveStars(this.qteKind, this.qte.result) ? 0 : null;
          if (this.fiveStarsT === 0) {
            audio.haptic(HAPTIC.double);
            if (!this.state.settings.reduceMotion) {
              spawnBurst(400, 210, { color: '#f1c40f', count: 30, speed: 220 });
              for (let i = 0; i < 5; i++) spawnFlyToken(300 + i * 50, 240, 'cash', '$', '#2ecc71', { delay: 0.5 + i * 0.09 });
            }
          }
        }
        if (this.qte.done) {
          const result = this.qte.result;
          this.qteEndTimer += dt;
          if (this.fiveStarsT !== null && this.fiveStarsT !== undefined) this.fiveStarsT += dt;
          // The result card (stars, score, what it earned or cost) holds long enough to read, and
          // any tap after the first 0.4 s moves on.
          if (this.qteEndTimer > resultHold(this.qteKind, result, this.resultLessonKnown)) {
            this.qteEndTimer = 0;
            if (this.qteKind === 'skill') this.finishGig(result);
            else if (this.qteKind === 'ei') this.finishEIGame(result);
            else this.finishEveningGame(result);
          }
        }
      }
    }
    if (this.phase === 'RESULTS') {
      this.resultsT += dt;
      // The receipt printer (2026-10-04): a tick per printed line, then the stamp, then the deltas
      // fly up to their meters.
      const r = this.results;
      if (r) {
        const rs = receiptState(this.resultsT, r.items.length);
        if (rs.shown > (this.receiptShown || 0)) { this.receiptShown = rs.shown; audio.playTick(); }
        if (rs.stamp && !this.receiptStamped) {
          this.receiptStamped = true;
          audio.haptic(HAPTIC.thud);
          const d = r.deltas;
          effectTokens({ cash: d.cash, stress: d.stress, rep: d.rep, energy: d.energy })
            .forEach((tk, i) => spawnFlyToken(220 + ['cash', 'stress', 'rep', 'energy'].indexOf(tk.key) * 120, 400, tk.key, tk.text, tk.color, { delay: 0.1 + i * 0.08, calm: this.state.settings.reduceMotion }));
        }
      }
    }
  }

  render(ctx) {
    this.ctx = ctx;
    UI.begin();
    const off = getShakeOffset();
    ctx.save();
    ctx.translate(off.x, off.y);
    ctx.clearRect(-10, -10, 820, 620); // slightly oversized to cover the shake offset at the edges

    const tr = this.transition;
    if (tr && !tr.applied && tr.snapshot) {
      // Outgoing half: the frozen frame (see snapshotFrame), with the cover drawn over it below.
      ctx.drawImage(tr.snapshot, 0, 0, 800, 600);
      ctx.restore();
      renderTransition(ctx, tr);
      UI.begin();
      this.processInput();
      return;
    }

    switch (this.phase) {
      case 'CREATE': screens.creatorScreen(ctx, this); break;
      case 'MORNING': screens.apartmentScreen(ctx, this); break;
      case 'BROWSE': renderListings(ctx, this); break;
      case 'TRAVEL': screens.travelScreen(ctx, this); break;
      case 'GIG': screens.gigScreen(ctx, this); break;
      case 'RESULTS': screens.resultsScreen(ctx, this); break;
      case 'EVENING': screens.eveningScreen(ctx, this); break;
      case 'EVENING_GAME': screens.eveningGameScreen(ctx, this); break;
      case 'SUMMARY': screens.summaryScreen(ctx, this); break;
      case 'GAMEOVER': screens.gameOverScreen(ctx, this); break;
    }

    if (this.phase !== 'GAMEOVER' && this.phase !== 'SUMMARY' && this.phase !== 'CREATE') renderHUD(ctx, this);
    if (this.staleTab) screens.staleTabModal(ctx);
    else if (this.settingsOpen) screens.settingsModal(ctx, this);
    else if (this.resumePrompt) screens.resumeModal(ctx, this);
    else if (this.mathOpen && (this.phase === 'SUMMARY' || this.phase === 'GAMEOVER')) screens.monthMathModal(ctx, this);
    else if (this.weekOpen && (this.phase === 'MORNING' || this.phase === 'BROWSE')) screens.weekModal(ctx, this);
    else if (this.phoneOpen && (this.phase === 'MORNING' || this.phase === 'EVENING')) phoneOverlay(ctx, this);
    renderToast(ctx, this);
    renderFX(ctx);
    renderTokens(ctx);
    if (this.tutorialVisible()) renderTutorial(ctx, this);
    // Screen reader / keyboard focus, drawn on the canvas so it always shows (QA round 4 #14).
    const f = focusedTarget();
    if (f) {
      ctx.save();
      ctx.strokeStyle = BRAND.cyan; ctx.lineWidth = 4;   // brand cyan: distinct from the gold hover edge
      roundRectPath(ctx, f.x - 4, f.y - 4, f.w + 8, f.h + 8, 10); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 1.5;
      roundRectPath(ctx, f.x - 7, f.y - 7, f.w + 14, f.h + 14, 12); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    renderTint(ctx); // screen-space wash, drawn outside the shake translate on purpose
    if (this.transition) { renderTransition(ctx, this.transition); UI.begin(); } // nothing is tappable mid-transition

    this.syncAccessibility();
    this.processKeys(ctx);
    this.processInput();
  }

  /** What a finger could tap right now, for keyboard / gamepad play (engine/keys.js). Inside a job
   *  challenge that is the challenge's own targets; elsewhere, this frame's buttons above the topmost
   *  modal backdrop. A screen that only waits for a tap anywhere gives one full-screen target. */
  keyTargets() {
    const full = [{ x: 0, y: 0, w: 800, h: 600, anywhere: true }];
    const q = this.qte;
    const inGame = (this.phase === 'GIG' || this.phase === 'EVENING_GAME') && q && !this.settingsOpen && !this.staleTab;
    if (inGame && (q.done || (this.qteKind === 'skill' && this.qteIntroHold))) return full;
    if (inGame) {
      const own = q.targets ? q.targets() : (Array.isArray(q.buttons) && q.buttons.length ? q.buttons : [AREA]);
      return own.length ? own : full;
    }
    // the morning ticker and choice-less events move on with a tap on empty space (processInput)
    if (this.phase === 'MORNING' && !this.morningReady && !this.activeEvent?.choices && !this.settingsOpen && !this.tutorialVisible()) {
      return [{ x: 0, y: 0, w: 800, h: 600, anywhere: true, empty: true }];
    }
    let cut = -1;
    UI.hotspots.forEach((h, i) => { if (!h.onClick && h.w >= 800) cut = i; });
    const out = UI.hotspots.slice(cut + 1).filter((h) => h.onClick);
    if (this.tutorialVisible()) {
      for (const r of [this.tutorialBubbleRect, this.tutorialSkipRect]) if (r) out.push({ x: r[0], y: r[1], w: r[2], h: r[3] });
    }
    return out.length ? out : full;
  }

  /** Keyboard / gamepad (engine/keys.js): move a focus ring between keyTargets(); a press is a finger
   *  down there, a release is the tap. Any mouse or touch press hides the ring again (main.js). */
  processKeys(ctx) {
    const events = Keys.consume();
    if (events.length && !this.kbActive) {
      this.kbActive = true;
      InputManager.mode = 'keys';
      if (!this.kbHintShown && !this.message) this.message = KEY_HINT;
      this.kbHintShown = true;
    }
    if (!this.kbActive) return;
    if (this.transition) { this.kbPoint = null; this.kbScreen = null; return; } // nothing is pressable mid-transition
    const targets = this.keyTargets();
    const screen = [this.phase, !!this.qte, !!this.qte?.done, !!this.qteIntroHold, !!this.settingsOpen, this.tutorialVisible(), !!this.activeEvent,
      !!this.pendingOutcome, !!this.resumePrompt, !!this.rentPay, !!this.shopOpen, !!this.billsOpen].join('|');
    if (screen !== this.kbScreen) { this.kbScreen = screen; this.kbPoint = null; this.kbChosen = false; }
    // The HUD strip (gear, mute) holds focus only when the player put it there: when the focused
    // target vanishes, the ring must not slide up to the gear, or the next Enter opens Settings.
    const pool = this.kbPoint && this.kbPoint.y < 56 ? targets : targets.filter((t) => t.y >= 56 || t.h >= 600);
    let cur = (this.kbPoint && nearest(this.kbPoint, pool)) || firstTarget(targets);
    for (const ev of events) {
      if (ev.type === 'move') {
        const n = cur ? pickInDirection(cur, targets, ev.dx, ev.dy) : targets[0]; // only the HUD: an arrow reaches it
        if (n) { cur = n; this.kbPoint = center(n); this.kbChosen = true; }
      } else if (ev.type === 'down' && cur) {
        if (cur.empty) { this.kbDown = { empty: true }; continue; }
        const c = center(cur);
        InputManager.pointer = { x: c.x, y: c.y, down: true, dragging: false };
        this.kbDown = c;
      } else if (ev.type === 'up' && this.kbDown?.empty) {
        this.kbDown = null;
        if (this.ticker.idx < this.ticker.lines.length) { this.ticker.idx += 1; this.ticker.t = 0; }
        else if (this.activeEvent && !this.activeEvent.choices) this.startNextEvent();
      } else if (ev.type === 'up' && this.kbDown) {
        InputManager.clicks.push({ x: this.kbDown.x, y: this.kbDown.y, type: 'click' });
        InputManager.pointer = { ...InputManager.pointer, down: false };
        this.kbDown = null;
      } else if (ev.type === 'back') this.handleBack();
    }
    if (cur && !cur.anywhere) {
      // The HUD strip (gear, mute) keeps focus only when the player moved there: on a screen whose
      // own buttons appear late (travel's Start Gig) the ring must not stay parked on the gear.
      this.kbPoint = cur.y >= 56 || this.kbChosen ? center(cur) : null;
      ctx.save();
      ctx.strokeStyle = '#f1c40f'; ctx.lineWidth = 4;
      roundRectPath(ctx, cur.x - 4, cur.y - 4, cur.w + 8, cur.h + 8, 10); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 1.5;
      roundRectPath(ctx, cur.x - 7, cur.y - 7, cur.w + 14, cur.h + 14, 12); ctx.stroke();
      ctx.restore();
    }
  }

  /** Mirror this frame's buttons for screen readers and keyboards, and announce what changed. */
  syncAccessibility() {
    if (typeof document === 'undefined' || !this.ctx?.canvas?.getBoundingClientRect) return;
    const seen = {};
    const targets = [];
    const add = (label, x, y, w, h, press) => {
      const n = (seen[label] = (seen[label] || 0) + 1);
      targets.push({ key: `${label}#${n}`, label, x, y, w, h, press });
    };
    for (const h of UI.hotspots) if (h.onClick && h.label) add(h.label, h.x, h.y, h.w, h.h, () => { UI.onPress?.(); h.onClick(); });
    // answer buttons inside a challenge (PERCENT!, READ THE CLIENT, replies) press through handleTap
    const q = this.qte;
    if (q && !q.done && Array.isArray(q.buttons)) {
      for (const b of q.buttons) {
        const label = b.label || b.opt || b.text;
        if (label && b.w) add(String(label), b.x, b.y, b.w, b.h, () => q.handleTap({ x: b.x + b.w / 2, y: b.y + b.h / 2 }));
      }
    }
    syncA11y(this.ctx.canvas, targets);
    const s = this.state;
    const where = { CREATE: 'Character creator', MORNING: `Morning, day ${s.day}`, BROWSE: `Job board, ${s.todayGigs.length} gigs`, TRAVEL: 'Traveling to the job',
      GIG: this.currentGig ? `At the job: ${this.currentGig.title}` : 'At the job', RESULTS: 'Receipt', EVENING: `Evening, day ${s.day}`, EVENING_GAME: 'Evening', SUMMARY: 'Thirty days done', GAMEOVER: 'Evicted' }[this.phase];
    // What a challenge shows as a picture (a face, an order, a buyer), in words (reviewer Q9).
    const shows = q && q.a11yText ? q.a11yText() : '';
    const said = [where, this.activeEvent?.text, this.pendingOutcome?.text, shows, this.message].filter(Boolean).join('. ');
    if (said !== this._lastSaid) { this._lastSaid = said; announce(said); }
  }

  /** Android Back (and the browser back button): close what is on top, or step back a screen.
   *  Returns false at a root screen, where Back is allowed to leave the app (main.js). */
  handleBack() {
    if (this.staleTab) return false;
    if (this.transition) return true;
    if (this.settingsOpen) { this.settingsOpen = false; this.confirmReset = false; return true; }
    if (this.mathOpen) { this.mathOpen = false; this.mathPage = 0; return true; }
    if (this.weekOpen) { this.weekOpen = false; return true; }
    if (this.phoneOpen) { this.phoneOpen = false; return true; }
    if (this.rentPay) { this.rentPay = null; return true; }
    if (this.confirmRentEarly) { this.confirmRentEarly = false; return true; }
    if (this.shopOpen) { this.shopOpen = false; return true; }
    if (this.resumePrompt) { if (this.confirmNewGame) { this.confirmNewGame = false; return true; } return false; }
    if (this.billsOpen || this.wrapUpOpen) return true;                 // a decision is waiting
    if (this.activeEvent && this.activeEvent.choices) return true;
    if (this.ping && !this.ping.resolved && !this.ping.snoozed && this.phase === 'EVENING') { this.ping.snoozed = true; return true; }
    switch (this.phase) {
      case 'CREATE': if (this.creatorEditing) { this.cancelCreator(); return true; } return false;
      case 'BROWSE': this.message = ''; this.setPhase('MORNING', 'fade'); return true;
      case 'EVENING':
        if (!this.restDay && !this.skippedDay) { this.backFromEvening(); return true; }
        return false;
      case 'TRAVEL': case 'GIG': case 'RESULTS': case 'EVENING_GAME':
        this.settingsOpen = true; return true;                          // mid-job: Back pauses
      default: return false;
    }
  }

  processInput() {
    const s = this.state;
    // drags / wheel feed whichever screen wants them (listings, sliders read InputManager directly)
    let click;
    while ((click = InputManager.consumeClick())) {
      if (this.transition) continue;
      if (this.staleTab) { UI.handleClick(click); continue; }
      // The HUD's settings gear and mute button always work, tutorial or not: the tutorial used to
      // swallow every tap, so a player could not open settings (or start over) until it ended.
      if (this.tutorialVisible() && click.y < 56 && click.x > 750 && UI.handleClick(click)) continue;
      // tutorial overlay consumes clicks and advances (or skips entirely)
      if (this.tutorialVisible()) {
        const r = this.tutorialSkipRect;
        const inRect = (q) => q && click.x >= q[0] && click.x <= q[0] + q[2] && click.y >= q[1] && click.y <= q[1] + q[3];
        if (inRect(r)) {
          s.tutorialSeen = true;
          this.beginMorning();   // skipping hands them a real morning (ticker + events)
          audio.playClick();
        } else if (!inRect(this.tutorialBubbleRect) && UI.buttonAt(click)) {
          // A tap on a real button works through the tutorial (QA round 3 #4: Back on the evening
          // screen only turned the tutorial's page, so it looked like Back opened the tutorial).
          const from = this.phase;
          this.lastPhaseRequest = null;
          UI.handleClick(click);
          this.advanceTutorial(this.lastPhaseRequest || this.phase, from);
        } else {
          this.advanceTutorial();
          audio.playClick();
        }
        s.save();
        continue;
      }
      // morning intro: real buttons first (debt quick-pay, customizer, gear), then a tap on
      // empty space skips a ticker line or dismisses a choice-less event (QA #10, #24)
      if (this.phase === 'MORNING' && !this.morningReady) {
        if (UI.handleClick(click)) continue;
        if (this.ticker.idx < this.ticker.lines.length) { this.ticker.idx += 1; this.ticker.t = 0; continue; }
        if (this.activeEvent && !this.activeEvent.choices) { this.startNextEvent(); continue; }
        continue;
      }
      if ((this.phase === 'GIG' || this.phase === 'EVENING_GAME') && this.qte && this.qteKind === 'skill' && this.qteIntroHold && !this.settingsOpen) {
        if (click.y < 56 && click.x > 700 && UI.handleClick(click)) continue; // the HUD gear still works
        this.qteIntroHold = false;
        this.state.seenMicrogames = [...(this.state.seenMicrogames || []), this.qte.introKey || this.qte.name];
        this.qteReadyT = Math.max(0, QTE_READY_DURATION - 0.9); // read it already: a short count-in
        this.state.save();
        audio.playClick();
        continue;
      }
      if ((this.phase === 'GIG' || this.phase === 'EVENING_GAME') && this.qte && this.qte.done && !this.settingsOpen) {
        if (this.qteEndTimer > 0.4) this.qteEndTimer = Math.max(this.qteEndTimer, resultHold(this.qteKind, this.qte.result, this.resultLessonKnown));
        continue;
      }
      if ((this.phase === 'GIG' || this.phase === 'EVENING_GAME') && this.qte && !this.qte.done && !this.settingsOpen) {
        if (this.qteKind !== 'skill' || this.qteReadyT >= QTE_READY_DURATION) this.qte.handleTap(click);
        // the HUD gear still works mid-game so the player is never trapped without settings
        if (click.y < 56 && click.x > 700) UI.handleClick(click);
        continue; // still swallow the tap during the ready beat — it shouldn't fall through to UI
      }
      UI.handleClick(click);
    }
  }

  /** Test helper: advance N seconds in fixed 60 Hz ticks, rendering (and so processing input)
   *  each tick. The in-app browser throttles requestAnimationFrame, so e2e drives time by hand. */
  step(seconds = 1 / 60) {
    const ticks = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < ticks; i++) {
      this.update(1 / 60);
      if (this.ctx) this.render(this.ctx);
    }
  }

  /** Test helper: queue a tap at logical coordinates and process it. */
  tap(x, y) {
    InputManager.clicks.push({ x, y, type: 'click' });
    this.step(2 / 60);
  }
}
