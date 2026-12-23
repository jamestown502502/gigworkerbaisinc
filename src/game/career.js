// Move Up (2026-12-23): 30-day months linked into a career. You start in one rented room; on day 30
// you can move to a better home or stay and save. Rent rises, a new district opens, and the place
// fills with what you bought. Quick Month (one month on its own) is unchanged: state.career is null.
//
// Pure rules. A career month is a month type (game/month.js monthTypeOf), so rent, pay and the weekly
// surprises come through the hooks the month types already use. loop.js moves between months with
// state.reset(carryOver(...)), which writes the whole step in one save.
import { monthTitle } from './mastery.js';

const BASE_RENT = 600;   // loop.js RENT; the month types add to it
export const EVICTED_MIN_CASH = 200;

// Prices and pay were set with tests/unit/career-balance.test.js (2026-12-23), not by eye.
export const HOMES = [
  { id: 'room', name: 'The room', short: 'room', bg: 'apartment', rent: 600, move: 0, pay: 0.45, surprise: 1.3, opens: null,
    text: 'One room, one window. Beginner pay, and a surprise cost every week.' },
  { id: 'studio', name: 'The studio', short: 'studio', bg: 'homeStudio', rent: 800, move: 3500, pay: 0.47, surprise: 1.6, opens: 'downtown',
    text: 'Your own front door. Downtown opens: better jobs, longer trips.' },
  { id: 'apartment', name: 'The apartment', short: 'apartment', bg: 'homeApartment', rent: 1100, move: 10000, pay: 0.5, surprise: 2, opens: 'uptown',
    text: 'Uptown opens: top clients who expect your best work.' },
];

export const DISTRICTS = { downtown: { name: 'Downtown', trip: 2 }, uptown: { name: 'Uptown', trip: 4 } };

// Each district's jobs run on existing job scenes and hands-on games (choiceTree). `trip` is extra
// travel energy; `exacting` clients take half the pay for a fumble instead of 30%.
const DOWNTOWN = ['Bea', 'Marcus', 'Yusuf', 'Colette'];
const UPTOWN = ['Vivienne', 'Mr. Aldous', 'Dr. Osei', 'Ingrid'];
const job = (district, clients, exacting) => (j) => ({ hasQTE: true, location: 'safe', district, clients, exacting, trip: DISTRICTS[district].trip, ...j });
export const ALL_CAREER_JOBS = [
  ...[
    { title: 'Bistro Menu Design', type: 'creative', payout: [120, 180], hours: [3, 4], risk: [5, 15], skillReq: 'tech', choiceTree: 'creativeGig', outdoor: false },
    { title: 'Rooftop Cafe Photos', type: 'creative', payout: [100, 150], hours: [2, 3], risk: [5, 15], skillReq: 'tech', choiceTree: 'photoGig', outdoor: false },
    { title: 'Office Desk Assembly', type: 'service', payout: [90, 140], hours: [3, 4], risk: [5, 10], skillReq: 'tech', choiceTree: 'furnitureAssembly', outdoor: false },
    { title: 'College Entrance Tutoring', type: 'service', payout: [75, 120], hours: [2, 2], risk: [5, 10], skillReq: 'social', choiceTree: 'tutoring', outdoor: false },
  ].map(job('downtown', DOWNTOWN, false)),
  ...[
    { title: 'Gallery Catalog Shoot', type: 'creative', payout: [265, 385], hours: [3, 4], risk: [0, 8], skillReq: 'tech', choiceTree: 'photoGig', outdoor: false },
    { title: 'Penthouse Move', type: 'physical', payout: [240, 350], hours: [3, 4], risk: [0, 8], skillReq: 'strength', choiceTree: 'movingHelp', outdoor: true },
    { title: 'Rooftop Garden Care', type: 'physical', payout: [210, 310], hours: [2, 3], risk: [0, 8], skillReq: 'none', choiceTree: 'yardWork', outdoor: true },
    { title: 'Jewelry Store Secret Shopper', type: 'weird', payout: [200, 275], hours: [2, 2], risk: [0, 8], skillReq: 'none', choiceTree: 'mysteryShop', outdoor: false },
  ].map(job('uptown', UPTOWN, true)),
];

// What each home has room for. Bought in the shop, kept for the whole career, shown in the home.
export const FURNITURE = [
  { id: 'bed', home: 'studio', name: 'Real Bed', cost: 250, prop: 'propBed', effect: '+6 energy every morning' },
  { id: 'desk', home: 'studio', name: 'Work Desk', cost: 300, prop: 'propDesk', effect: 'Creative gigs pay 10% more' },
  { id: 'records', home: 'studio', name: 'Record Player', cost: 180, prop: 'propRecords', effect: '-3 stress every night' },
  { id: 'washer', home: 'apartment', name: 'Washing Machine', cost: 500, prop: 'propWasher', effect: '-3 energy cost on physical gigs' },
  { id: 'cabinet', home: 'apartment', name: 'Filing Cabinet', cost: 400, prop: 'propCabinet', effect: 'Contracts on file: 30% less risk of not being paid' },
  { id: 'sofa', home: 'apartment', name: 'Big Sofa', cost: 600, prop: 'propSofa', effect: '+1 balance every night' },
];

const homeIndex = (state) => Math.max(0, HOMES.findIndex((h) => h.id === state?.career?.home));
export const homeOf = (state) => (state?.career ? HOMES[homeIndex(state)] : null);
export const nextHome = (state) => (state?.career ? HOMES[homeIndex(state) + 1] || null : null);
export const owns = (state, id) => !!state?.career?.furniture?.includes(id);

/** How close the next home is, for the line under you in the morning: { text, share 0-1 }. */
export function savingsLine(state) {
  const next = nextHome(state);
  if (!next) return { text: state.career.finished ? 'Career complete. The city knows your name.' : 'Goal: end the month with nothing owed', share: state.career.finished ? 1 : 0 };
  const share = Math.max(0, Math.min(1, state.cash / next.move));
  return { text: share >= 1 ? `You can afford the ${next.short}. Move on day 30` : `Saving for the ${next.short}: $${Math.round(state.cash)} of $${next.move}`, share };
}

/** The card on the first morning in a home: what is new here. `how` is null when a career begins. */
export function arrivalCard(state, how) {
  const h = homeOf(state), next = nextHome(state);
  if (how === 'stay') return null;
  if (how === 'evicted') return { tier: 2, label: `BACK TO ${h.name.toUpperCase()}`, text: `Rent here is $${h.rent} a week. You still have your skills, your regulars, your tools and your furniture.`, subtext: next ? `Moving up again costs $${next.move}.` : '' };
  const rooms = FURNITURE.filter((f) => f.home === h.id);
  if (how === 'up') return { tier: 2, label: `NEW HOME: ${h.name.toUpperCase()}`, text: `Rent is $${h.rent} a week. ${DISTRICTS[h.opens].name} jobs are on your board every day${h.opens === 'uptown' ? ', and those clients cut your pay in half for a fumble' : ', a longer trip for better pay'}.`, subtext: `There is room for furniture: ${rooms.map((f) => f.name.toLowerCase()).join(', ')}. See the Shop.` };
  return { tier: 2, label: 'YOUR CAREER', text: `One room, $${h.rent} a week, beginner pay. On day 30 you can move up if you have saved enough.`, subtext: `The ${next.short} costs $${next.move} to move into.` };
}

export function startCareer(state) {
  state.career = { home: 'room', month: 1, furniture: [], evictions: 0, finished: false, log: [] };
}

/** This career month in the shape of a month type, or null in Quick Month. */
export function careerMonth(state) {
  const h = homeOf(state);
  return h && { id: 'career', name: h.name, rent: h.rent - BASE_RENT, cash: 200, pay: h.pay, surprises: true, surprise: h.surprise, text: h.text };
}

/** District jobs open from this home. */
export function careerJobs(state) {
  if (!state?.career) return [];
  const open = HOMES.slice(0, homeIndex(state) + 1).map((h) => h.opens);
  return ALL_CAREER_JOBS.filter((j) => open.includes(j.district));
}

/** Furniture there is room for and that is not owned yet. */
export function furnitureOpen(state) {
  if (!state?.career) return [];
  const reached = HOMES.slice(0, homeIndex(state) + 1).map((h) => h.id);
  return FURNITURE.filter((f) => reached.includes(f.home) && !owns(state, f.id));
}

/** Can the player move up on day 30? When not, `reason` says what is missing. */
export function moveCheck(state) {
  const home = nextHome(state);
  if (!home) return { ok: false, home: null, cost: 0, reason: 'You already have the best home in the city.' };
  const cost = home.move;
  const debts = [state.unpaidRent > 0 && `$${state.unpaidRent} rent`, state.unpaidPhone > 0 && `$${state.unpaidPhone} phone`].filter(Boolean);
  if (debts.length) return { ok: false, home, cost, reason: `Pay the ${debts.join(' and ')} you owe first.` };
  const short = Math.ceil(cost - state.cash);
  return short > 0 ? { ok: false, home, cost, reason: `You are $${short} short of the $${cost}.` } : { ok: true, home, cost, reason: '' };
}

/** Finishing a month in the last home with nothing owed completes the career. */
export function noteMonthEnd(state) {
  if (state.career && !nextHome(state) && !(state.unpaidRent > 0) && !(state.unpaidPhone > 0)) state.career.finished = true;
}

const DAYS = 30;
const KEEP = ['mastery', 'repeatClients', 'reputation', 'support', 'upgradesOwned', 'energyPerTravel', 'hasToolBelt', 'hasLaptop', 'hasBike',
  'canSeeReliability', 'hasGloves', 'inventory', 'eiDecks', 'story', 'otisArc', 'rentCredit'];
const DEBTS = ['unpaidRent', 'rentOverdueDays', 'rentGraceDays', 'unpaidPhone', 'phoneCut'];

/** Everything the next month starts with, for state.reset(). `how`: 'up', 'stay' or 'evicted'.
 *  `rentPaidEarly` is what this week's prepaid rent cost, handed back when you leave the place. */
export function carryOver(state, how, rentPaidEarly = 0) {
  const s = state, c = s.career, i = homeIndex(s);
  const evicted = how === 'evicted';
  const last = evicted ? Math.min(s.day, DAYS) : DAYS;
  const home = HOMES[how === 'up' ? i + 1 : evicted ? Math.max(0, i - 1) : i];
  const carry = { characterCreated: true };
  for (const k of KEEP) if (s[k] !== undefined) carry[k] = s[k];
  // Dates booked past the end of the month keep their place in the next one.
  carry.contracts = (s.contracts || []).map((b) => { let d = b.nextDay; while (d <= last) d += b.every; return { ...b, nextDay: d - last }; });
  carry.clientLog = Object.fromEntries(Object.entries(s.clientLog || {}).map(([n, b]) => [n, b.lastReferral === undefined ? b : { ...b, lastReferral: b.lastReferral - last }]));
  if (s.otisArc) carry.otisArc = { ...s.otisArc, day: (s.otisArc.day || 0) - last };
  if (s.story?.advanceOwed) carry.story = { ...s.story, advanceDueDay: Math.max(2, s.story.advanceDueDay - last) };
  let cash = s.cash + (s.heldCash || 0);
  if (how === 'up') cash += (s.rentPrepaid ? rentPaidEarly : 0) - home.move;
  if (how === 'stay') { carry.rentPrepaid = s.rentPrepaid; for (const k of DEBTS) carry[k] = s[k]; }
  // The rent owed comes out of what you have: skipping rent is never a way to save for the move.
  if (evicted) cash = Math.max(EVICTED_MIN_CASH, cash - s.unpaidRent - s.unpaidPhone);
  carry.cash = Math.round(cash);
  carry.weekStats = { startingCash: carry.cash, gigsDone: 0, totalEarned: 0, daysWithEvents: 0, eveningsRested: 0 };
  carry.career = { ...c, home: home.id,
    month: evicted && i === 0 ? c.month : c.month + 1,
    evictions: c.evictions + (evicted ? 1 : 0),
    log: [...c.log, monthEntry(s, evicted)] };
  return carry;
}

function monthEntry(s, evicted = false) {
  return { home: s.career.home, earned: Math.round(s.totalEarned), gigs: s.gigsCompleted, rent: Math.round(s.monthMath?.rentPaid || 0), title: monthTitle(s).title, evicted };
}

/** The career so far, this month included once it is over: what the ending reads back. */
export function careerRecap(state) {
  const c = state.career;
  const all = [...c.log, ...(state.runComplete ? [monthEntry(state)] : [])];
  const sum = (k) => all.reduce((a, m) => a + m[k], 0);
  return {
    months: all.length, earned: sum('earned'), gigs: sum('gigs'), rent: sum('rent'), evictions: c.evictions,
    homes: HOMES.map((h) => ({ ...h, months: all.filter((m) => m.home === h.id) })).filter((h) => h.months.length),
    title: monthTitle(state).title,
    furniture: c.furniture.length,
  };
}
