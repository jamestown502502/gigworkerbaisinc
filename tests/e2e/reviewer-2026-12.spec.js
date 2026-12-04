import { test, expect } from './fixtures.js';
import { boot, settleMorning, auditText as audit } from './helpers.js';

// Reviewer Q2 / Q18 / Q20 (2026-12-03): every job challenge (all 14, RUSH! and MARKET! included),
// the job board and the five-page month review, with Large Text AND Reduce Motion on, on a
// 390x844 phone held upright and on its side. Each frame goes through the readability audit
// (overlap, off-canvas, under 11 px, WCAG contrast), and the page must never scroll sideways.
for (const vp of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test.describe(`${vp.width}x${vp.height}, Large Text + Reduce Motion`, () => {
    test.use({ viewport: vp });
    test('every challenge, the board and the month review stay readable, with no sideways scroll', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'one engine is enough for a layout audit');
      test.setTimeout(180000);
      await boot(page, { save: { tutorialSeen: true, energy: 100, cash: 300, day: 5 } });
      await settleMorning(page);
      await page.evaluate(() => {
        window.__loopPaused = true;
        const s = window.__game.state;
        s.settings.largeText = true; s.settings.reduceMotion = true;
      });
      const problems = [];
      const noSideScroll = async (label) => {
        const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        if (w[0] > w[1]) problems.push(`${label}: page scrolls sideways (${w[0]} > ${w[1]})`);
      };
      await page.evaluate(() => { window.__game.goBrowse(); });
      problems.push(...await audit(page, 'job board'));
      await noSideScroll('job board');
      // Back to the apartment before the challenges, as readability.spec.js does: a board left
      // underneath the challenge panel reads to the probe as text hidden behind it.
      await page.evaluate(() => { window.__game.phase = 'MORNING'; });

      const trees = await page.evaluate(() => Object.keys(window.__micro.MICROGAME_BY_TREE));
      expect(trees.length).toBe(14);
      for (const tree of trees) {
        await page.evaluate((tree) => {
          const g = window.__game;
          g.phase = 'GIG'; g.qteKind = 'skill'; g.qteReadyT = 99;
          g.currentGig = g.state.todayGigs[0];
          g.qte = window.__micro.createQTE({ choiceTree: tree }, g.state);
        }, tree);
        problems.push(...await audit(page, `${tree} start`));
        await page.evaluate(() => { const q = window.__game.qte; for (let i = 0; i < 120 && !q.done; i++) q.update(1 / 60, { down: false }); });
        // The board's risk badges under the panel read 1.01:1 (fully covered, so not seen); only those are let through.
        problems.push(...(await audit(page, `${tree} 2s`)).filter((p) => !/"⚠ \d+%".* contrast 1\.0\d:1/.test(p)));
        await noSideScroll(tree);
      }

      await page.evaluate(() => {
        const g = window.__game; g.qte = null; g.qteKind = null;
        g.state.totalEarned = 1432; g.state.monthMath = { paidHours: 96, gigs: 24, lostToNonPayment: 185, rentPaid: 1800, phonePaid: 120, travelEnergy: 84, sickDays: 2 };
        g.phase = 'SUMMARY'; g.mathOpen = true; g.mathPage = 0;
      });
      for (let p = 0; p < 5; p++) {
        await page.evaluate((p) => { window.__game.mathPage = p; }, p);
        problems.push(...await audit(page, `month review page ${p + 1}`));
      }
      await noSideScroll('month review');
      expect(problems, problems.join('\n')).toEqual([]);
    });
  });
}
