/**
 * Behavioural smoke test.
 *
 * The unit suite proves the simulation is right. It cannot prove the game is
 * *playable*: that a new player gets past the intro, that every button on
 * every screen does something rather than throwing, and that turning the speed
 * control up does not bury the screen under story cards nobody can clear.
 * Each check here corresponds to a bug that actually shipped.
 *
 *   npm run build && npx vite preview --port 4180 &
 *   node tools/smoke.cjs
 */
const { chromium } = require('playwright');

const URL = process.env.URL || 'http://127.0.0.1:4180/';
const failures = [];
const fail = (msg) => { failures.push(msg); console.log('FAIL ' + msg); };
const pass = (msg) => console.log('ok   ' + msg);

/** Clicks by coordinate, the way a finger does - no auto-scrolling into view. */
async function tap(page, locator) {
  const box = await locator.boundingBox();
  if (!box) return false;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  return true;
}

/**
 * Clears whatever cards are open, returning how many it had to clear.
 *
 * Tries every exit a modal can offer, in the order a player would: the action
 * in the footer, the close cross, then the scrim. A card with none of the
 * three is a trap, and this reports it as one.
 */
async function clearModals(page, max = 40) {
  let n = 0;
  for (let i = 0; i < max; i++) {
    const root = page.locator('.modal-root.open');
    if (!(await root.count())) break;
    const foot = page.locator('.modal-root.open .modal-foot .btn').last();
    const cross = page.locator('.modal-root.open .modal-head .btn').last();
    let closed = false;
    if (await foot.count()) closed = await tap(page, foot);
    if (!closed && (await cross.count())) closed = await tap(page, cross);
    if (!closed) {
      // The scrim: click the top-left corner, which is never over the card.
      await page.mouse.click(4, 4);
      await page.waitForTimeout(200);
      closed = !(await page.locator('.modal-root.open').count());
      if (!closed) {
        const title = await page.locator('.modal-root.open .modal-head h3').textContent()
          .catch(() => '?');
        fail(`a card with no way out: "${(title || '?').trim()}"`);
        break;
      }
    }
    n++;
    await page.waitForTimeout(220);
  }
  return n;
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  // An iPhone 14 / Pixel 7 class viewport - what the game is actually laid out
  // for. A much shorter window still scrolls for the last row of gear.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'tr-TR' });
  const errors = [];
  page.on('pageerror', (e) => errors.push('throw: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  // -- a new player gets in ------------------------------------------------
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const start = page.locator('.title-screen .btn.primary').first();
  if (!(await start.count())) fail('title screen has no start button');
  else if (!(await tap(page, start))) fail('title screen start button is not reachable');
  await page.waitForTimeout(1400);

  const intro = await clearModals(page);
  if (intro < 2) fail(`a new game should play the prologue and chapter one, cleared ${intro}`);
  else pass(`intro plays and clears (${intro} cards)`);

  if (await page.locator('.modal-root.open').count()) fail('a card is still open after clearing the intro');
  else pass('the screen is clear once the intro is read');

  // -- the loop is reachable without scrolling -----------------------------
  const fits = await page.evaluate(() => {
    const home = document.querySelector('.home');
    const gear = document.querySelector('.home-body > .panel');
    if (!home || !gear) return null;
    return gear.getBoundingClientRect().bottom - home.getBoundingClientRect().top <= home.clientHeight;
  });
  if (fits === null) fail('no home column or equipment panel to measure');
  else if (!fits) fail('the equipment panel is below the fold on a phone');
  else pass('stage, abilities, stats and all nine worn pieces fit one phone screen');

  // -- every control on every screen ---------------------------------------
  for (const tab of ['battle', 'character', 'inventory', 'town', 'talents', 'settings']) {
    await clearModals(page);
    const t = page.locator(`.tab[data-tab="${tab}"]`);
    if (!(await t.count())) { fail(`missing tab ${tab}`); continue; }
    if (!(await tap(page, t))) { fail(`tab ${tab} is not reachable`); continue; }
    await page.waitForTimeout(400);
    const chipSel = '.screen.active .chips .chip';
    const chips = Math.min(await page.locator(chipSel).count(), 8) || 1;
    for (let i = 0; i < chips; i++) {
      await clearModals(page, 3);
      const chip = page.locator(chipSel).nth(i);
      if (await chip.count()) { await tap(page, chip); await page.waitForTimeout(280); }
      const btnSel = '.screen.active button:not([disabled])';
      const n = Math.min(await page.locator(btnSel).count(), 24);
      for (let k = 0; k < n; k++) {
        await clearModals(page, 3);
        const b = page.locator(btnSel).nth(k);
        if (!(await b.count())) continue;
        await tap(page, b);
        await page.waitForTimeout(140);
      }
    }
  }
  await clearModals(page);
  if (errors.length) errors.slice(0, 8).forEach((e) => fail('clicking through the game: ' + e));
  else pass('every enabled control on every screen, no errors thrown');

  // -- the speed control does not bury the screen --------------------------
  // At a thousand times speed the hero crosses a zone every few seconds. Every
  // crossing is due a chapter card, and the screen once ended up permanently
  // behind a card for a zone ten behind, with nine more stacked up.
  await clearModals(page);
  await tap(page, page.locator('.tab[data-tab="battle"]'));
  await page.waitForTimeout(300);
  const launcher = page.locator('[class*="dev-launch"], .dev-launcher').first();
  if (!(await launcher.count())) fail('no developer launcher to reach the speed control');
  else {
    await tap(page, launcher);
    await page.waitForTimeout(400);
    const fast = page.locator('.dev-body button', { hasText: /1000/ }).first();
    if (!(await fast.count())) fail('no x1000 speed control');
    else {
      await tap(page, fast);
      await page.keyboard.press('Escape').catch(() => {});
      let blocked = 0;
      for (let i = 0; i < 6; i++) {
        await page.waitForTimeout(3500);
        if (await page.locator('.modal-root.open').count()) blocked++;
      }
      const backlog = await clearModals(page, 60);
      if (blocked >= 5) fail(`at x1000 the screen was behind a card ${blocked}/6 checks`);
      else pass(`at x1000 the screen stays playable (blocked ${blocked}/6)`);
      if (backlog > 2) fail(`x1000 left a backlog of ${backlog} story cards`);
      else pass(`no story backlog builds up (${backlog})`);
    }
  }

  await browser.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : '\nall smoke checks passed');
  process.exit(failures.length ? 1 : 0);
})();
