// Clients with a personality and a memory (2026-10-02). Clients used to be a name drawn from a
// list of ten: the same "Marge" could hire you three times and never once know who you were, and
// every one of them sounded alike. Now each has one line of character for the first meeting, and
// remembers how the last job with you went. The reference is Hades and Valve's rule-based dialogue
// (Ruskin, GDC 2012): pick the most specific line the facts allow, fall back to the general one.
// Words only; payouts already reward regulars through `repeatClients` in gigs.js.

export const CLIENTS = [
  { name: 'Marge', meet: 'Marge, a retired teacher, inspects you like a late homework assignment.',
    back: 'Marge nods. "You again. Last time you earned a B-plus. Let\'s see an A."',
    wary: 'Marge purses her lips. "Last time was a C. I believe in second chances. Once."' },
  { name: 'Dev', meet: 'Dev answers mid-call, wearing a headset, and points at the job.',
    back: 'Dev ends a call just to say hi. "The {lastJob} person! You\'re in my favorites."',
    wary: 'Dev keeps the headset on. "After last time, I\'m timing this one."' },
  { name: 'Tony', meet: 'Tony shakes your hand too hard and starts haggling before hello.',
    back: 'Tony grins. "My guy. Same rate as last time, and I didn\'t even try to haggle."',
    wary: 'Tony crosses his arms. "Last job, I paid full price for half a job. Convince me."' },
  { name: 'Priya', meet: 'Priya hands you a printed checklist. It is laminated.',
    back: 'Priya smiles. "You followed the checklist last time. Nobody follows the checklist."',
    wary: 'Priya hands you the checklist again. "Last time we skipped step four. Not today."' },
  { name: 'Walt', meet: 'Walt, a gruff veteran, says nothing and points at the work.',
    back: 'Walt almost smiles. "You. Good. Coffee\'s on the porch."',
    wary: 'Walt stares for a long time. "Don\'t repeat last time." That is the whole speech.' },
  { name: 'June', meet: 'June just bought her first house and apologizes for everything in it.',
    back: 'June beams. "I told my sister about you! You saved me last time."',
    wary: 'June hesitates. "Last time was a little stressful. It was probably my fault?"' },
  { name: 'Otis', meet: 'Otis, a jazz drummer, is practicing. He nods in time when you arrive.',
    back: 'Otis taps out a little fanfare on the doorframe. "The {lastJob} legend returns."',
    wary: 'Otis stops drumming. "Last gig was off-beat, friend. Let\'s find the groove."' },
  { name: 'Rosa', meet: 'Rosa runs a bakery and has exactly eleven minutes for you.',
    back: 'Rosa presses a pastry into your hand. "For last time. Now, eleven minutes."',
    wary: 'Rosa checks the clock. "Last time ran long and cost me a rush. Tight today."' },
  { name: 'Kip', meet: 'Kip is a college student paying with birthday money and great enthusiasm.',
    back: 'Kip high-fives you. "Dude. You came back! Last time was legendary."',
    wary: 'Kip winces. "Last time kind of went sideways, right? Redemption arc?"' },
  { name: 'Lena', meet: 'Lena works night shifts as a nurse and is running on coffee.',
    back: 'Lena yawns a smile. "You\'re the one who made last time easy. Thank you."',
    wary: 'Lena sighs. "I don\'t have energy for a repeat of last time. Please."' },
];

export const CLIENT_NAMES = CLIENTS.map((c) => c.name);

// The people of a career's districts (game/career.js). They only hire there, so they are kept off
// the list every ordinary listing draws from.
export const DISTRICT_CLIENTS = [
  { name: 'Bea', meet: 'Bea owns the bistro and talks while tasting three sauces at once.',
    back: 'Bea waves a spoon. "There you are. Regulars still ask who did the {lastJob}."',
    wary: 'Bea sets the spoon down. "Last time cost me a lunch service. Careful today."' },
  { name: 'Marcus', meet: 'Marcus runs an office of forty people and knows where every stapler is.',
    back: 'Marcus checks a box before you start. "I already know this will go fine."',
    wary: 'Marcus opens a file with your name on it. "Let us keep this page short today."' },
  { name: 'Yusuf', meet: 'Yusuf manages the building and walks you in through the good entrance.',
    back: 'Yusuf holds the elevator. "I put your name on the list myself."',
    wary: 'Yusuf points at the service door. "We will see how today goes."' },
  { name: 'Colette', meet: 'Colette teaches dance upstairs and counts everything in eights.',
    back: 'Colette claps twice. "Five, six, seven, my favorite person."',
    wary: 'Colette folds her arms. "Last time you missed the count. Again, from the top."' },
  { name: 'Vivienne', meet: 'Vivienne shakes your hand and looks at your shoes. "You come recommended."',
    back: 'Vivienne pours you a coffee herself. "I asked for you. Only you."',
    wary: 'Vivienne does not sit down. "I gave your name to friends. Do not make me sorry."' },
  { name: 'Mr. Aldous', meet: 'Mr. Aldous asks you to call him Mr. Aldous, then offers you a mint.',
    back: 'Mr. Aldous offers you two mints. This has never happened before.',
    wary: 'Mr. Aldous puts the mints away. "Shall we try once more?"' },
  { name: 'Dr. Osei', meet: 'Dr. Osei is between surgeries and explains the job in nine words.',
    back: 'Dr. Osei nods. "Precise last time. Same again."',
    wary: 'Dr. Osei checks a watch. "Last time was not precise. Precision, please."' },
  { name: 'Ingrid', meet: 'Ingrid collects glass and asks you to walk slowly near all of it.',
    back: 'Ingrid lets you touch the blue vase. "You have steady hands. I remember."',
    wary: 'Ingrid has moved the vases to another room. "Just in case."' },
];

export function clientByName(name) {
  return [...CLIENTS, ...DISTRICT_CLIENTS].find((c) => c.name === name) || null;
}

/** The short form of a gig title for dialogue: "Help Move Furniture" -> "help move furniture". */
export function jobNoun(title) {
  return (title || 'job').replace(/^Referral: /, '').split(' — ')[0].toLowerCase();
}

/** What the client says at the door: a first meeting, a happy return, or a wary one. */
export function clientGreeting(state, name) {
  const c = clientByName(name);
  if (!c) return '';
  const log = state?.clientLog?.[name];
  if (!log || !log.visits) return c.meet;
  return (log.lastGood ? c.back : c.wary).replace(/\{lastJob\}/g, jobNoun(log.lastJob));
}

/** Remember how today's job with this client went. */
export function rememberClient(state, name, jobTitle, good) {
  if (!state || !name) return;
  const book = state.clientLog || (state.clientLog = {});
  const prev = book[name] || { visits: 0 };
  // good/bad counts drive consequences (game/depth.js clientStanding): referrals, contracts, grudges.
  book[name] = { ...prev, visits: prev.visits + 1, lastJob: jobTitle, lastGood: !!good,
    good: (prev.good || 0) + (good ? 1 : 0), bad: (prev.bad || 0) + (good ? 0 : 1) };
}
