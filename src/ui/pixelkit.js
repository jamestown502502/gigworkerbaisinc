// Pixel kit (QoL 2026-12-20, "Jobs You Can See"): code-drawn sprites for the job minigames, in
// the same blocky style as the player (ui/character.js). People are the player's own renderer with
// a pose on top; dogs and job items are small rectangle grids stretched to the box they are given.
// The pose and mood rules are pure so the tests can hold them to the timing.
import { drawCharacter } from './character.js';

/** The people you work with, as full character looks (same fields the creator saves). */
export const NPC = {
  partner: { body: 1, pronouns: 'they', hairStyle: 4, facialHair: 0, skin: '#825c43', hair: '#1a1a1a', shirt: '#e67e22' },
  client: { body: 2, pronouns: 'she', hairStyle: 3, facialHair: 0, skin: '#eadaba', hair: '#9a9a9a', shirt: '#9b59b6' },
  shopper: { body: 0, pronouns: 'he', hairStyle: 0, facialHair: 2, skin: '#604134', hair: '#1a1a1a', shirt: '#16a085' },
  student: { body: 0, pronouns: 'they', hairStyle: 2, facialHair: 0, skin: '#d7bd96', hair: '#a83c28', shirt: '#2ecc71' },
};

// ---------------------------------------------------------------- rules (pure)
/** LIFT!: hold to crouch; a clean lift rises, a back lift strains, a miss slumps. */
export function liftPose({ tapped, ok, clean, holding }) {
  if (tapped) return !ok ? 'slump' : clean ? 'lift' : 'strain';
  return holding ? 'crouch' : 'stand';
}
/** How a client or student takes your last answer: null = none yet, true = right, false = wrong. */
export function reactMood(right) {
  return right == null ? 'ok' : right ? 'happy' : 'stressed';
}
/** UNTANGLE!: the dog on top of the pile is ready to go, the rest are stuck, a freed dog wags. */
export function dogMood(dog, isTop, t) {
  if (dog.free) return t - (dog.freedAt ?? -9) < 1.2 ? 'happy' : 'calm';
  return isTop ? 'eager' : 'tangled';
}

// ---------------------------------------------------------------- people
/** A person standing on (cx, footY), h tall, in a pose: stand, crouch, lift, strain, slump, cheer.
 *  'happy' mood shows as a cheer hop on the player's own smile. */
export function drawPerson(ctx, cx, footY, h, look, { pose = 'stand', mood = 'ok', t = 0, flip = false } = {}) {
  const w = h / 2;
  let sx = 1, sy = 1, dy = 0, tilt = 0;
  if (pose === 'lift') sy = 1.04;
  else if (pose === 'strain') { sy = 0.92; tilt = 0.14; }
  else if (pose === 'slump') { sy = 0.95; tilt = -0.1; }
  if (pose === 'cheer' || mood === 'happy') dy = -Math.abs(Math.sin(t * 8)) * h * 0.07;
  const face = mood === 'happy' ? 'ok' : pose === 'strain' || pose === 'slump' ? 'stressed' : mood;
  if (pose === 'crouch') {
    // knees bent: the legs fold to half height and spread, the body above drops onto them
    const legH = h * 6 / 16, fold = 0.55, drop = legH * (1 - fold);
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - w, footY - legH * fold, w * 2, legH * fold + 2); ctx.clip();
    ctx.translate(cx, footY); ctx.scale(flip ? -1.25 : 1.25, fold);
    drawCharacter(ctx, -w / 2, -h, w, h, look, { t, mood: face });
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - w, footY - h + drop - 2, w * 2, h - legH + 2); ctx.clip();
    ctx.translate(cx, footY + drop); ctx.scale(flip ? -1 : 1, 1);
    drawCharacter(ctx, -w / 2, -h, w, h, look, { t, mood: face });
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(cx, footY + dy);
  ctx.rotate(flip ? -tilt : tilt);
  ctx.scale(flip ? -sx : sx, sy);
  drawCharacter(ctx, -w / 2, -h, w, h, look, { t, mood: face, armsUp: pose === 'lift' || pose === 'cheer' || mood === 'happy' });
  ctx.restore();
}

// ---------------------------------------------------------------- dogs
const COATS = {
  golden: ['#d9a441', '#b5822c', '#f3d9a0'],
  husky: ['#8a9199', '#5d646b', '#f2f2f2'],
  choc: ['#6b4226', '#4a2c18', '#9a6a46'],
  pepper: ['#2a2a2a', '#151515', '#f2f2f2'],
};
export const DOG_COATS = Object.keys(COATS);

/** A side-view pixel dog centred on (cx, cy), `size` wide, wearing a collar in the leash's colour.
 *  Moods: calm, eager (tail up, ready), tangled (ears flat, tail down, a sweat drop), happy (wag,
 *  tongue out, a little bounce). */
export function drawDog(ctx, cx, cy, size, coat, collar, { mood = 'calm', t = 0, flip = false } = {}) {
  const [base, dark, light] = COATS[coat] ?? COATS.golden;
  const u = size / 14, bounce = mood === 'happy' ? -Math.abs(Math.sin(t * 12)) * u : 0;
  const x0 = cx - 7 * u, y0 = cy - 5 * u + bounce;
  const px = (gx, gy, gw, gh, color) => {
    ctx.fillStyle = color;
    const xx = flip ? cx + (cx - (x0 + (gx + gw) * u)) : x0 + gx * u;
    ctx.fillRect(Math.round(xx), Math.round(y0 + gy * u), Math.ceil(gw * u), Math.ceil(gh * u));
  };
  px(2, 9.4, 10, 0.8, 'rgba(0,0,0,0.25)');                        // shadow
  // tail: wags when happy, up when eager, down when tangled
  const wag = mood === 'happy' ? Math.round(Math.sin(t * 26)) : 0;
  if (mood === 'tangled') px(0.6, 5, 2, 1, dark);
  else { px(1, 2.6 + wag, 1, 2, dark); px(1.6, 4, 1.4, 1, dark); }
  // legs: a trot when eager or happy
  const trot = mood === 'eager' || mood === 'happy' ? Math.sin(t * 14) * 0.5 : 0;
  px(3.4, 7 - trot, 1.2, 2.6 + trot, dark); px(5, 7 + trot, 1.2, 2.6 - trot, base);
  px(8.6, 7 + trot, 1.2, 2.6 - trot, dark); px(10.2, 7 - trot, 1.2, 2.6 + trot, base);
  // body with a lighter belly, head, ears, snout
  px(2.6, 4, 9, 3.4, base); px(3.6, 6.4, 7, 1, light);
  px(9.6, 1.4, 4, 3.6, base); px(12.4, 3, 1.6, 1.8, light);
  px(13.4, 3, 0.7, 0.7, '#1a1a1a');                                // nose
  if (mood === 'tangled') px(9.4, 1.6, 1.6, 1, dark);              // ears flat back
  else { px(10, 0.2, 1.2, 1.6, dark); px(11.6, 0.2, 1.2, 1.6, dark); }
  px(11.8, 2.2, 0.7, 0.7, mood === 'tangled' ? '#5a3a1a' : '#1a1a1a');   // eye
  if (mood === 'happy') px(12.4, 4.8, 0.8, 1.2, '#e8737a');        // tongue
  px(9.4, 4, 1, 1.6, collar);                                      // collar, the leash colour
  if (mood === 'tangled') { px(13.2, 0, 0.6, 0.9, '#9fd8ff'); px(13.3, 0.9, 0.4, 0.3, '#9fd8ff'); }
}
/** Where the collar sits, for the leash to end on. */
export function dogCollar(cx, cy, size, flip = false) {
  const u = size / 14;
  return { x: flip ? cx - 2.9 * u : cx + 2.9 * u, y: cy - 0.2 * u };
}

// ---------------------------------------------------------------- props
// Each prop is drawn on a 16 x 16 grid stretched over the box it is given (x, y, w, h).
const WOOD = '#3d2514', STEEL = '#7f8c8d', INK = '#1d150d';
const PROPS = {
  Couch: (p) => { p(1, 3, 14, 6, '#8d5aa0'); p(0, 6, 3, 7, '#69407a'); p(13, 6, 3, 7, '#69407a'); p(3, 8, 10, 4, '#a06db4'); p(7.8, 8, 0.4, 4, '#69407a'); p(1, 12, 14, 2, '#5a3568'); p(2, 14, 1.5, 2, WOOD); p(12.5, 14, 1.5, 2, WOOD); p(2, 3.4, 5, 0.6, 'rgba(255,255,255,0.18)'); },
  Fridge: (p) => { p(1, 0, 14, 16, '#e8ecef'); p(12, 0, 3, 16, '#c9d0d6'); p(1, 5, 14, 0.6, '#8a9399'); p(2.5, 1.5, 1, 2.5, '#6b747b'); p(2.5, 7, 1, 5, '#6b747b'); p(8, 8, 2, 2, '#e74c3c'); p(5, 2, 2, 1.4, '#f1c40f'); p(2, 15.2, 3, 0.8, '#555'); p(11, 15.2, 3, 0.8, '#555'); },
  Dresser: (p) => { p(0, 0, 16, 2, '#a56c3f'); p(1, 2, 14, 13, '#8a5a33'); for (let i = 0; i < 3; i++) { p(1.8, 3 + i * 4, 12.4, 3, '#9b6a3e'); p(7.2, 4.1 + i * 4, 1.6, 0.8, '#e0c080'); } p(1.5, 15, 1.5, 1, WOOD); p(13, 15, 1.5, 1, WOOD); },
  Mattress: (p) => { p(0, 4, 16, 8, '#f2efe6'); p(0, 10, 16, 2, '#9fb7d6'); p(14.6, 4, 1.4, 8, 'rgba(0,0,0,0.12)'); for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) p(2 + i * 3.4, 5.6 + j * 2.4, 0.7, 0.7, '#c9c2b0'); },
  Toolbox: (p) => { p(5, 2, 6, 1.2, '#555'); p(5, 2, 1.2, 4, '#555'); p(9.8, 2, 1.2, 4, '#555'); p(0, 5, 16, 3, '#a93226'); p(1, 7.5, 14, 7.5, '#c0392b'); p(7, 6, 2, 2, '#f1c40f'); p(1, 13.8, 14, 1.2, '#922b21'); },
  'Bike rack': (p) => { p(0, 12.5, 16, 2, STEEL); for (const x of [2, 7.3, 12.5]) p(x, 3, 1.5, 10, '#95a5a6'); p(2, 3, 12, 1.5, '#95a5a6'); p(0, 14.5, 16, 1, '#566573'); },
  'Paint cans': (p) => { for (const [x, c] of [[1, '#3498db'], [9, '#e67e22']]) { p(x, 4, 6, 1.2, STEEL); p(x, 5, 6, 10, '#bdc3c7'); p(x, 8, 6, 4, c); p(x + 1, 6, 1, 2.4, c); p(x + 4.6, 5, 1.4, 10, 'rgba(0,0,0,0.12)'); } },
  Lamp: (p) => { p(4, 0, 8, 1.5, '#f7dc6f'); p(3, 1.5, 10, 4.5, '#f1c40f'); p(10.5, 1.5, 2.5, 4.5, '#d4ac0d'); p(7.3, 6, 1.4, 8, STEEL); p(4, 14, 8, 2, '#555'); },
  Box: (p) => { p(0, 2, 16, 14, '#c49a6c'); p(0, 2, 16, 2, '#b0875a'); p(7, 2, 2, 14, '#e8d8a8'); p(13.4, 2, 2.6, 14, 'rgba(0,0,0,0.1)'); p(2, 9, 3, 1, INK); p(3, 8, 1, 3, INK); },
  Fan: (p, t) => {
    p(3, 1, 10, 1.2, '#bcc6cc'); p(3, 8.8, 10, 1.2, '#bcc6cc'); p(2, 2, 1.2, 7, '#bcc6cc'); p(12.8, 2, 1.2, 7, '#bcc6cc');
    if (Math.floor(t * 12) % 2) { p(4, 5, 8, 1, '#5dade2'); p(7.5, 2.5, 1, 6, '#5dade2'); } else { p(5, 3, 2, 2, '#5dade2'); p(9, 3, 2, 2, '#5dade2'); p(5, 6, 2, 2, '#5dade2'); p(9, 6, 2, 2, '#5dade2'); }
    p(7, 4.5, 2, 2, '#555'); p(7.3, 10, 1.4, 4, STEEL); p(5, 14, 6, 2, '#555');
  },
  Mug: (p) => { p(4, 4, 8, 10, '#ecf0f1'); p(10, 4, 2, 10, '#bdc3c7'); p(12, 6, 2.6, 1.2, '#ecf0f1'); p(13.4, 6, 1.2, 5, '#ecf0f1'); p(12, 9.8, 2.6, 1.2, '#ecf0f1'); p(4, 4, 8, 1.4, '#6e3b1e'); p(5, 9, 5, 2, '#e74c3c'); p(6, 1, 1, 2, 'rgba(255,255,255,0.5)'); p(8, 0, 1, 2.4, 'rgba(255,255,255,0.4)'); },
  Sneaker: (p) => { p(1, 7, 9, 5, '#e74c3c'); p(8, 9, 7, 3, '#e74c3c'); p(1, 12, 15, 2, '#f2f2f2'); p(2, 7, 4, 1.2, '#f2f2f2'); p(6, 8, 1, 3, '#f2f2f2'); p(1, 14, 15, 0.8, '#555'); p(12, 9, 3, 1, '#c0392b'); },
  Plant: (p) => { p(4, 10, 8, 6, '#c0673a'); p(3, 10, 10, 1.6, '#d9804f'); p(7.4, 4, 1.2, 6, '#27ae60'); p(4, 4, 3.4, 2, '#2ecc71'); p(8.6, 2, 3.6, 2, '#2ecc71'); p(5, 7, 2.4, 1.6, '#27ae60'); p(8.6, 6, 3, 1.6, '#27ae60'); p(7, 0, 2, 2, '#2ecc71'); },
  Teapot: (p) => { p(4, 5, 8, 8, '#5dade2'); p(3, 6, 10, 6, '#5dade2'); p(6, 3, 4, 2, '#3498db'); p(7.4, 2, 1.2, 1, '#2c3e50'); p(13, 7, 2, 1.2, '#5dade2'); p(14.2, 5.4, 1.2, 2, '#5dade2'); p(1, 6, 2, 1, '#3498db'); p(0.4, 6, 1, 4, '#3498db'); p(4, 13, 8, 1, '#2e86c1'); },
  'Desk lamp': (p) => { p(2, 14, 7, 2, '#2c3e50'); p(4.8, 8, 1.4, 6, STEEL); p(5, 7, 6, 1.4, STEEL); p(10, 4, 4, 4, '#e67e22'); p(13.4, 5, 2.6, 2.4, 'rgba(255,230,120,0.55)'); },
  Watch: (p) => { p(0, 6.6, 16, 2.8, '#6b4226'); p(4.5, 4, 7, 8, '#bdc3c7'); p(5.5, 5, 5, 6, '#fdfdfd'); p(7.8, 5.6, 0.6, 2.6, INK); p(7.8, 7.8, 2, 0.6, INK); p(11.5, 7.4, 1, 1.2, '#95a5a6'); },
};

export function hasProp(kind) { return Object.prototype.hasOwnProperty.call(PROPS, kind); }

/** Draw a job item into the box (x, y, w, h). `wobble` tips it on a bad lift; `flip` mirrors it. */
export function drawProp(ctx, kind, x, y, w, h, { t = 0, flip = false } = {}) {
  const fn = PROPS[kind];
  if (!fn) return;
  const ux = w / 16, uy = h / 16;
  fn((gx, gy, gw, gh, color) => {
    ctx.fillStyle = color;
    const xx = flip ? x + w - (gx + gw) * ux : x + gx * ux;
    ctx.fillRect(Math.round(xx), Math.round(y + gy * uy), Math.ceil(gw * ux), Math.ceil(gh * uy));
  }, t);
}

/** The product a FRAME! shot is about, as a prop name ("Coffee mug, ..." -> "Mug"). */
export function shotProp(shot) {
  const l = shot.label.toLowerCase();
  if (l.startsWith('coffee mug')) return 'Mug';
  if (l.startsWith('sneaker')) return 'Sneaker';
  if (l.startsWith('potted plant')) return 'Plant';
  if (l.startsWith('teapot')) return 'Teapot';
  if (l.startsWith('desk lamp')) return 'Desk lamp';
  if (l.startsWith('wristwatch')) return 'Watch';
  return null;
}

/** A pixel leaf: a stepped diamond with a stem, about 2r across. */
export function drawLeaf(ctx, r, color) {
  const q = Math.max(1, Math.round(r / 3));
  ctx.fillStyle = color;
  ctx.fillRect(-q * 3, -q, q * 6, q * 2);
  ctx.fillRect(-q * 2, -q * 2, q * 4, q * 4);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(-q * 3, 0, q * 6, Math.max(1, q / 2));
  ctx.fillRect(q * 3, -q / 2, q, Math.max(1, q / 2));
}
