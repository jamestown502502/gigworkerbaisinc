// Pixel kit (QoL 2026-12-20): the rules that pick a pose or a mood, and a sprite for every job item.
import { describe, it, expect } from 'vitest';
import { liftPose, reactMood, dogMood, hasProp, drawProp, drawPerson, drawDog, NPC, shotProp } from '../../src/ui/pixelkit.js';
import { FRAME_SHOTS, LiftOnThree, UntangleLeash, PackTheCar, RakeThePile, ProofreadFlyer, SortReturns, AssembleSteps, PercentTutor, FrameShot } from '../../src/game/microgames.js';
import { GameState } from '../../src/engine/state.js';
import { fakeCtx } from './setup.js';

describe('poses follow the timing', () => {
  it('lift: hold to crouch, a clean lift rises, a miss slumps', () => {
    expect(liftPose({ tapped: false, holding: false })).toBe('stand');
    expect(liftPose({ tapped: false, holding: true })).toBe('crouch');
    expect(liftPose({ tapped: true, ok: true, clean: true })).toBe('lift');
    expect(liftPose({ tapped: true, ok: true, clean: false })).toBe('strain');
    expect(liftPose({ tapped: true, ok: false })).toBe('slump');
  });
  it('a client reacts to your last answer', () => {
    expect(reactMood(null)).toBe('ok');
    expect(reactMood(true)).toBe('happy');
    expect(reactMood(false)).toBe('stressed');
  });
  it('a dog is eager on top of the pile, tangled under it, happy just after it is freed', () => {
    expect(dogMood({ free: false }, true, 1)).toBe('eager');
    expect(dogMood({ free: false }, false, 1)).toBe('tangled');
    expect(dogMood({ free: true, freedAt: 1 }, false, 1.5)).toBe('happy');
    expect(dogMood({ free: true, freedAt: 1 }, false, 4)).toBe('calm');
  });
});

describe('every job item has a sprite', () => {
  it('lift items, trunk pieces and product shots', () => {
    const state = new GameState();
    for (const item of new LiftOnThree(state).items) expect(hasProp(item), item).toBe(true);
    for (const p of new PackTheCar(state).queue) expect(hasProp(p.label), p.label).toBe(true);
    for (const shot of FRAME_SHOTS) expect(hasProp(shotProp(shot)), shot.label).toBe(true);
  });
  it('the NPCs are full character looks', () => {
    for (const look of Object.values(NPC)) expect(look).toMatchObject({ skin: expect.any(String), shirt: expect.any(String) });
  });
  it('drawing never throws, for any pose, mood or prop', () => {
    const ctx = fakeCtx();
    for (const pose of ['stand', 'crouch', 'lift', 'strain', 'slump', 'cheer']) drawPerson(ctx, 100, 300, 80, NPC.partner, { pose, t: 1 });
    for (const mood of ['calm', 'eager', 'tangled', 'happy']) drawDog(ctx, 100, 100, 64, 'husky', '#e74c3c', { mood, t: 1 });
    for (const shot of FRAME_SHOTS) drawProp(ctx, shotProp(shot), 0, 0, 60, 60, { t: 1 });
  });
  it('all nine job minigames render with the kit', () => {
    const state = new GameState();
    const ctx = fakeCtx();
    for (const Cls of [LiftOnThree, UntangleLeash, PackTheCar, RakeThePile, ProofreadFlyer, SortReturns, AssembleSteps, PercentTutor, FrameShot]) {
      const g = new Cls(state);
      g.update(0.5, { down: true });
      expect(() => g.render(ctx), Cls.name).not.toThrow();
    }
  });
});
