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
const { chromium, devices } = require('playwright');

const URL = process.env.URL || 'http://127.0.0.1:4180/';
const failures = [];
const fail = (msg) => { failures.push(msg); console.log('FAIL ' + msg); };
const pass = (msg) => console.log('ok   ' + msg);

/** Taps by coordinate with a real finger - no auto-scrolling into view. */
async function tap(page, locator) {
  const box = await locator.boundingBox();
  if (!box) return false;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  return true;
}

/** The title of the card on screen, or null. Identity, not just "is one open":
 *  closing one card and having the next open at once is not a stuck screen. */
async function openCard(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.modal-root.open');
    return root ? (root.querySelector('.modal-head h3')?.textContent || '').trim() : null;
  });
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
      await page.touchscreen.tap(4, 4);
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
  // A real phone, with touch input. Driving the game with a mouse hides a
  // whole class of failure: a control can respond perfectly to a click and be
  // untappable, and every exit from a card can work for a cursor while a thumb
  // is stuck on the screen.
  const page = await browser.newPage({
    ...devices['iPhone 13'], viewport: { width: 390, height: 844 },
    locale: 'tr-TR', hasTouch: true, isMobile: true,
  });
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

  // -- every exit from a card works with a thumb ---------------------------
  // Tapping the dark area outside a card is the first thing a phone player
  // does. It did nothing for a long time, and the game read as frozen: the
  // text would not go away and the screen would not answer. Measured by card
  // identity, because closing one card and opening the next immediately is
  // not the same as being ignored.
  // A fresh save, or the intro has already been read and there is no card to
  // test the exits against - which is how this check quietly stopped running
  // the first time it was written. Cleared from an init script rather than
  // from the live page: clearing the live page races the game's own autosave
  // and its pagehide handler, which write the save straight back, and then
  // the reload lands on "Continue" with the prologue already seen.
  await page.addInitScript(() => {
    // Once only: the flag survives in sessionStorage, the save does not.
    try {
      if (!sessionStorage.getItem('smoke-wiped')) {
        localStorage.clear();
        sessionStorage.setItem('smoke-wiped', '1');
      }
    } catch { /* blocked */ }
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  {
    const s2 = page.locator('.title-screen .btn.primary').first();
    if (!(await s2.count())) {
      fail('after clearing the save there is no title screen to start from');
    } else {
      await tap(page, s2);
      // A new game resets asynchronously before the prologue is queued, and
      // how long that takes depends on the machine. Wait for the card rather
      // than for a number of milliseconds - a fixed sleep is how this check
      // silently stopped testing anything twice already.
      try {
        await page.waitForSelector('.modal-root.open .modal-head h3', { timeout: 10000 });
      } catch {
        fail('no story card appeared after starting a new game');
      }
    }
  }
  let exitsTested = 0;
  for (const exit of ['scrim', 'cross', 'action']) {
    const before = await openCard(page);
    if (!before) break;
    exitsTested++;
    if (exit === 'scrim') await page.touchscreen.tap(6, 6);
    else {
      const sel = exit === 'cross' ? '.modal-root.open .modal-head .btn'
                                   : '.modal-root.open .modal-foot .btn';
      const el = page.locator(sel).last();
      if (!(await el.count())) { fail(`a card with no ${exit}`); continue; }
      await tap(page, el);
    }
    await page.waitForTimeout(700);
    if ((await openCard(page)) === before) fail(`a card ignores the ${exit}: "${before}"`);
    else pass(`a card closes on the ${exit}`);
  }
  if (exitsTested < 2) fail(`only ${exitsTested} card exits could be tested - no cards played`);
  await clearModals(page);

  // -- controls stay put under the finger ----------------------------------
  // The top bar was rebuilt on every tick batch: thirty buttons destroyed and
  // recreated per second, one currency chip wearing thirty-one identities in
  // three seconds. Press one on a phone and the node is gone before the
  // finger lifts, so the browser fires the click on the surviving ancestor
  // and nothing happens. No amount of input handling fixes that - the button
  // has to still be there.
  await clearModals(page);
  await tap(page, page.locator('.tab[data-tab="battle"]'));
  await page.waitForTimeout(500);
  const churn = await page.evaluate(() => new Promise((resolve) => {
    let destroyed = 0;
    const ids = new Set();
    const obs = new MutationObserver((recs) => {
      for (const m of recs) {
        m.removedNodes.forEach((n) => {
          if (n.nodeType === 1 && (n.matches?.('button, .item-cell, .tab')
              || n.querySelector?.('button, .item-cell, .tab'))) destroyed++;
        });
      }
    });
    for (const sel of ['.topbar', '.tabbar', '.home']) {
      const el = document.querySelector(sel);
      if (el) obs.observe(el, { childList: true, subtree: true });
    }
    const iv = setInterval(() => {
      const el = document.querySelector('.currency.gold') || document.querySelector('.topbar button');
      if (el) { if (!el.__smokeId) el.__smokeId = Math.random(); ids.add(el.__smokeId); }
    }, 16);
    setTimeout(() => {
      obs.disconnect(); clearInterval(iv);
      resolve({ perSecond: destroyed / 3, identities: ids.size });
    }, 3000);
  }));
  if (churn.perSecond > 2 || churn.identities > 2) {
    fail(`controls are being replaced under the finger: ${churn.perSecond}/s destroyed, `
      + `${churn.identities} identities for one button in 3s`);
  } else {
    pass('controls stay put while the game runs (nothing rebuilt under the finger)');
  }

  // -- a press that drifts is still a press --------------------------------
  // A browser abandons a press that moves more than about ten pixels inside
  // anything scrollable: pointercancel, no click at all. A thumb reaching
  // across a phone drifts that far on a press the player felt was still, and
  // at sixteen pixels ten presses out of ten used to do nothing. The other
  // half of the check matters as much: a real drag must still scroll and must
  // press nothing.
  const cdpTap = await page.context().newCDPSession(page);
  const swipe = async (pt, drift, hold) => {
    await cdpTap.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y }] });
    for (let i = 1; i <= 3; i++) {
      await new Promise((r) => setTimeout(r, hold / 4));
      await cdpTap.send('Input.dispatchTouchEvent', { type: 'touchMove',
        touchPoints: [{ x: pt.x, y: pt.y + (drift * i) / 3 }] });
    }
    await cdpTap.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const centre = async (sel) => page.evaluate((q) => {
    const e = document.querySelector(q); if (!e) return null;
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, sel);
  const pressTarget = '.battle-controls .btn:last-child';
  await clearModals(page);
  await tap(page, page.locator('.tab[data-tab="battle"]'));
  await page.waitForTimeout(500);
  for (const drift of [0, 16]) {
    let ok = 0;
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => { const h = document.querySelector('.home'); if (h) h.scrollTop = 0; });
      const c = await centre(pressTarget);
      if (!c) break;
      await swipe(c, drift, 110);
      await page.waitForTimeout(380);
      if (await openCard(page)) { ok++; await page.touchscreen.tap(6, 6); await page.waitForTimeout(180); }
    }
    if (ok < 6) fail(`a press that drifts ${drift}px only worked ${ok}/6 times`);
    else pass(`a press that drifts ${drift}px works every time`);
  }
  // A finger that slides clean off the control should do nothing - that is
  // the behaviour being preserved, not a gap in it.
  {
    let off = 0;
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => { const h = document.querySelector('.home'); if (h) h.scrollTop = 0; });
      const c = await centre(pressTarget);
      if (!c) break;
      await swipe(c, 90, 150);
      await page.waitForTimeout(360);
      if (await openCard(page)) { off++; await page.touchscreen.tap(6, 6); await page.waitForTimeout(180); }
    }
    if (off) fail(`a finger that slid off the control still pressed it ${off}/4 times`);
    else pass('a finger that slides off the control presses nothing');
  }

  let misfires = 0;
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => { const h = document.querySelector('.home'); if (h) h.scrollTop = 0; });
    const c = await centre(pressTarget);
    if (!c) break;
    await swipe(c, -120, 260);
    await page.waitForTimeout(400);
    if (await openCard(page)) { misfires++; await page.touchscreen.tap(6, 6); await page.waitForTimeout(180); }
  }
  if (misfires) fail(`scrolling pressed a control ${misfires}/6 times`);
  else pass('a real drag scrolls and presses nothing');
  await clearModals(page);

  // -- nothing a finger must hit is smaller than a finger ------------------
  const small = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, .tab, .chip, .item-cell, .cooldown')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;              // not on screen
      if (getComputedStyle(el).display === 'none') continue;
      if (r.height < 34 || r.width < 34) {
        out.push(`${el.className || el.tagName} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return [...new Set(out)];
  });
  if (small.length) small.slice(0, 6).forEach((c) => fail(`tap target too small: ${c}`));
  else pass('every visible control is at least 34px on both sides');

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

  // -- no screen is a scroll marathon --------------------------------------
  // The home column fitting one screen says nothing about the other four, and
  // nothing here measured them: the hero sheet was two and a half phone
  // screens, over half of it twenty-seven stats laid out one per row with a
  // column of whitespace down the middle, and the only thing that noticed was
  // the player. A screen is allowed to scroll - a bag has to - but a couple of
  // flicks is the budget, and a screen that needs more has a layout problem
  // rather than a lot to say.
  const SCREEN_BUDGET = 2.1;
  for (const tab of ['battle', 'character', 'inventory', 'town', 'talents']) {
    await clearModals(page);
    const t = page.locator(`.tab[data-tab="${tab}"]`);
    if (!(await t.count()) || !(await tap(page, t))) { fail(`${tab} is not reachable`); continue; }
    await page.waitForTimeout(420);
    const tall = await page.evaluate(() => {
      let px = 0;
      for (const el of document.querySelectorAll('.screen.active, .screen.active .scroll')) {
        if (el.getBoundingClientRect().width > 0) px = Math.max(px, el.scrollHeight);
      }
      return px / window.innerHeight;
    });
    if (tall > SCREEN_BUDGET) fail(`${tab} is ${tall.toFixed(2)} phone screens tall (budget ${SCREEN_BUDGET})`);
    else pass(`${tab} is ${tall.toFixed(2)} phone screens tall`);
  }

  // -- every control on every screen ---------------------------------------
  // Settings is not in the thumb bar - it is the gear in the top corner - so
  // it is reached the way a player reaches it.
  for (const tab of ['battle', 'character', 'inventory', 'town', 'talents', 'settings']) {
    await clearModals(page);
    const t = tab === 'settings'
      ? page.locator('.top-settings')
      : page.locator(`.tab[data-tab="${tab}"]`);
    if (!(await t.count())) { fail(`no way to reach ${tab}`); continue; }
    if (!(await tap(page, t))) { fail(`${tab} is not reachable`); continue; }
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

  // -- a superseded modal does not leave a handler behind ------------------
  // Opening a card while one is up replaces it in place. The old one's scrim
  // handler used to stay attached to the shared root for the rest of the
  // session, and a single tap then ran every stale close it had collected -
  // tearing down whatever the player had just opened. It looks exactly like a
  // button that does nothing.
  await page.locator('.tab[data-tab="battle"]').click().catch(() => {});
  await page.waitForTimeout(400);
  const leak = await page.evaluate(async () => {
    const root = document.querySelector('.modal-root');
    if (!root) return { error: 'no modal root' };
    let attached = 0, removed = 0;
    const add = EventTarget.prototype.addEventListener;
    const rm = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (...a) {
      if (this === root && a[0] === 'click') attached++;
      return add.apply(this, a);
    };
    EventTarget.prototype.removeEventListener = function (...a) {
      if (this === root && a[0] === 'click') removed++;
      return rm.apply(this, a);
    };
    for (let i = 0; i < 5; i++) {
      // Travel, which is always on the battle screen and always opens a card.
      // Anchoring this to worn gear made it depend on what the click-through
      // phase happened to leave equipped, and it passed by luck.
      const btns = document.querySelectorAll('.battle-controls .btn');
      const travel = btns[btns.length - 1];
      if (travel) travel.click();
      await new Promise((r) => setTimeout(r, 120));
    }
    // The primary action, not the first button - the first is often a
    // destructive one such as "unequip".
    const exit = document.querySelector('.modal-root.open .modal-foot .btn.primary')
      || document.querySelector('.modal-root.open .modal-head .btn');
    if (exit) exit.click();
    await new Promise((r) => setTimeout(r, 200));
    EventTarget.prototype.addEventListener = add;
    EventTarget.prototype.removeEventListener = rm;
    return { attached, removed, leaked: attached - removed,
             stillOpen: !!document.querySelector('.modal-root.open') };
  });
  if (leak.error) fail(leak.error);
  else if (leak.attached < 2) fail('could not open enough cards to test for leaked handlers');
  else if (leak.leaked > 0) fail(`${leak.leaked} scrim handlers left attached after the cards closed`);
  else pass(`superseded cards leave no handler behind (${leak.attached} opened, all detached)`);
  await clearModals(page);

  // -- the stage runs at phone speed ---------------------------------------
  // A main thread blocked for two hundred milliseconds at a time drops the
  // taps that land during it, and that is what "I have to press it a hundred
  // times" actually is. Throttled to a mid-range phone, the stage was running
  // at fifteen frames a second because the sky, the edge framing, the
  // vignette and three scaled parallax bands were rebuilt every frame.
  await clearModals(page);
  await tap(page, page.locator('.tab[data-tab="battle"]'));
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.waitForTimeout(700);
  const pace = await page.evaluate(() => new Promise((resolve) => {
    const times = []; let last = performance.now();
    const tick = (now) => {
      times.push(now - last); last = now;
      if (times.length < 90) requestAnimationFrame(tick);
      else { const s = [...times].sort((a, b) => a - b);
             resolve({ median: s[45], p90: s[81] }); }
    };
    requestAnimationFrame(tick);
  }));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // 40ms median is 25fps: sluggish but responsive. Past that, taps start
  // disappearing into blocked frames.
  if (pace.median > 40) {
    fail(`at phone-class CPU the stage runs at ${(1000 / pace.median).toFixed(0)}fps `
      + `(median frame ${pace.median.toFixed(0)}ms)`);
  } else {
    pass(`stage holds ${(1000 / pace.median).toFixed(0)}fps at 4x CPU throttling `
      + '(capped: 60 normally, 30 on battery saver or reduced motion)');
  }

  // -- the backdrop is actually drawn --------------------------------------
  // The layer cache is sealed once and reused. Sealing it before the art has
  // loaded cached an empty sky, and the stage kept a flat navy void above the
  // treeline for the rest of the session.
  const skyPainted = await page.evaluate(() => {
    const c = document.querySelector('#stage');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(Math.round(c.width * 0.5), Math.round(c.height * 0.12), 1, 1).data;
    // The fallback void is #141122; any real sky is brighter than that.
    return d[0] + d[1] + d[2];
  });
  if (skyPainted === null) fail('no stage canvas to sample');
  else if (skyPainted < 120) fail(`the sky is not drawn (sampled brightness ${skyPainted})`);
  else pass('the backdrop is painted, not a cached blank');

  // -- the stage delivers the resolution it was given ----------------------
  // The art pipeline renders at four device pixels per logical unit and ships
  // half of them, so every silhouette arrives anti-aliased. The stage then
  // cached each layer at *logical* size and let the canvas transform blow it
  // up by the device ratio with nearest neighbour, which throws all of that
  // away at the last step - hills came back as staircases. Measured rather
  // than asserted: at a high-contrast edge a resolved image has a pixel of an
  // in-between colour, and a nearest upscale has none, ever.
  const edges = await page.evaluate(() => {
    const c = document.querySelector('#stage');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const y0 = Math.round(c.height * 0.34);
    const y1 = Math.round(c.height * 0.66);
    const img = ctx.getImageData(0, y0, c.width, y1 - y0).data;
    const w = c.width;
    const luma = (i) => 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
    let found = 0;
    let soft = 0;
    for (let y = 0; y < y1 - y0; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = (y * w + x) * 4;
        const a = luma(i - 4);
        const b = luma(i + 4);
        if (Math.abs(b - a) < 26) continue;
        found++;
        // the pixel between them: strictly inside the step, by a clear margin
        const m = luma(i);
        const lo = Math.min(a, b) + Math.abs(b - a) * 0.12;
        const hi = Math.max(a, b) - Math.abs(b - a) * 0.12;
        if (m > lo && m < hi) soft++;
        x += 2;
      }
    }
    return { found, soft, dpr: window.devicePixelRatio || 1 };
  });
  if (!edges || edges.found < 40) {
    fail(`not enough contrast in the backdrop to measure edges (${edges ? edges.found : 0})`);
  } else {
    const ratio = edges.soft / edges.found;
    if (ratio < 0.3) {
      fail(`the stage is upscaling with nearest neighbour: only ${(ratio * 100).toFixed(0)}% `
        + `of ${edges.found} backdrop edges are anti-aliased`);
    } else {
      pass(`the stage keeps the art's resolution (${(ratio * 100).toFixed(0)}% of `
        + `${edges.found} backdrop edges anti-aliased)`);
    }
  }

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
