// The CrazyGames upload (npm run zip:cg, 2026-12-07). CrazyGames rules this build must follow:
// Escape belongs to their site (it leaves their fullscreen), no in-game fullscreen button,
// relative paths only, and no service worker. The Vercel build keeps all of these.
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { build } from 'vite';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

async function backEventsFor(code) {
  const { Keys } = await import('../../src/engine/keys.js');
  const target = new EventTarget();
  Keys.queue.length = 0;
  Keys.init(target);
  const e = new Event('keydown');
  Object.assign(e, { code, key: code, repeat: false, preventDefault() {} });
  target.dispatchEvent(e);
  return Keys.queue.filter((q) => q.type === 'back').length;
}

describe('Back keys per build', () => {
  it('on CrazyGames, Escape does nothing and Backspace is Back', async () => {
    vi.stubEnv('VITE_TARGET', 'crazygames');
    expect(await backEventsFor('Escape')).toBe(0);
    vi.resetModules();
    vi.stubEnv('VITE_TARGET', 'crazygames');
    expect(await backEventsFor('Backspace')).toBe(1);
  });

  it('on the web build, Escape is still Back', async () => {
    expect(await backEventsFor('Escape')).toBe(1);
  });
});

describe('the CrazyGames build output', () => {
  let dir, html, js;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'shc-cg-'));
    await build({ mode: 'crazygames', logLevel: 'silent', build: { outDir: dir, emptyOutDir: true } });
    html = readFileSync(join(dir, 'index.html'), 'utf8');
    const jsDir = join(dir, 'assets');
    js = readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(jsDir, f), 'utf8')).join('\n');
    return () => rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  it('has no absolute paths in index.html', () => {
    expect(html).not.toMatch(/(href|src)="\/[^/]/);
    expect(html).not.toMatch(/url\('\/[^/]/);
  });

  it('carries no Vercel canonical, link-preview or manifest tags', () => {
    expect(html).not.toMatch(/rel="canonical"|property="og:|name="twitter:|rel="manifest"/);
    expect(html).not.toContain('vercel.app');
  });

  it('has no fullscreen button, no service worker, no Escape key, no root-relative audio', () => {
    expect(js).not.toContain('requestFullscreen');
    expect(js).not.toContain('serviceWorker.register');
    expect(js).not.toContain('"Escape"');
    expect(js).not.toContain('Esc goes back');
    expect(js).not.toMatch(/["`]\/audio\//);
    expect(js).not.toMatch(/src\s*=\s*"\/"\s*\+/); // sprites once loaded from the site root
  });
});
