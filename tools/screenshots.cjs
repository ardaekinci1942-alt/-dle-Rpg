/**
 * Visual smoke test.
 *
 * Seeds a mid-game save, walks the screens and writes screenshots, so that
 * rendering regressions the unit tests cannot see - a blank canvas, a broken
 * layout, unreadable text over a bright zone - show up as an image to look at.
 *
 * Playwright is not a project dependency; install it when you need this:
 *
 *   npm install --no-save playwright
 *   npm run build && npx vite preview --port 4173 &
 *   OUT=./shots node tools/screenshots.cjs
 */
const { chromium } = require('playwright');
const OUT = process.env.OUT || ".";

const SAVE = () => {
  const a = (id, roll) => ({ id, roll });
  const mk = (uid, base, rarity, ilvl, affixes) => ({ uid, base, rarity, ilvl, affixes });
  return {
    version: 1, seed: 12345, rngState: 12345, itemCounter: 40,
    createdAt: Date.now() - 86400000, lastSeen: Date.now(), playtimeMs: 7200000,
    hero: { name: 'Aether', level: 62, xp: 4200, hp: 0, talentPoints: 4,
            talents: { might: 12, toughness: 8, power_strike: 5, cleave: 3, battle_fury: 2,
                       arcane_bolt: 4, firebolt: 5, frost_nova: 3, chain_lightning: 3 } },
    buffs: [],
    equipment: {
      weapon: mk('e1', 'axe', 'legendary', 60, [a('cruel', .9), a('savage', .7), a('of_the_bear', .8), a('swift', .5), a('precise', .6)]),
      offhand: mk('e2', 'shield', 'epic', 58, [a('sturdy', .8), a('vital', .6), a('of_warding', .7), a('plated', .5)]),
      helm: mk('e3', 'helm', 'epic', 58, [a('sturdy', .6), a('vital', .7), a('of_the_ox', .5), a('of_evasion', .4)]),
      chest: mk('e4', 'chest', 'legendary', 60, [a('sturdy', .9), a('vital', .8), a('stalwart', .6), a('of_the_ox', .7), a('warded', .5)]),
      gloves: mk('e5', 'gloves', 'rare', 57, [a('swift', .6), a('cruel', .5), a('of_the_fox', .6)]),
      boots: mk('e6', 'boots', 'epic', 58, [a('sturdy', .5), a('of_evasion', .8), a('vital', .5), a('of_the_fox', .6)]),
      ring1: mk('e7', 'ring', 'mythic', 61, [a('precise', .95), a('savage', .85), a('of_greed', .7), a('of_the_bear', .6), a('cruel', .8), a('of_fortune', .7)]),
      ring2: mk('e8', 'ring', 'epic', 58, [a('precise', .6), a('of_greed', .5), a('cruel', .6), a('of_learning', .5)]),
      amulet: mk('e9', 'amulet', 'legendary', 60, [a('vital', .7), a('of_fortune', .8), a('of_leeching', .6), a('arcane', .5), a('of_mending', .6)]),
    },
    inventory: [
      mk('b1', 'sword', 'rare', 59, [a('cruel', .4), a('of_the_bear', .3), a('swift', .5)]),
      mk('b2', 'staff', 'epic', 60, [a('arcane', .7), a('of_the_owl', .6), a('precise', .4), a('of_learning', .6)]),
      mk('b3', 'tome', 'uncommon', 55, [a('arcane', .3), a('of_learning', .4)]),
      mk('b4', 'dagger', 'legendary', 61, [a('precise', .9), a('swift', .8), a('savage', .7), a('of_the_fox', .6), a('cruel', .5)]),
      mk('b5', 'mace', 'common', 52, [a('cruel', .2)]),
      mk('b6', 'spear', 'mythic', 61, [a('cruel', .9), a('honed', .8), a('savage', .9), a('of_the_bear', .7), a('swift', .6), a('precise', .8)]),
      mk('b7', 'orb', 'rare', 57, [a('arcane', .5), a('of_the_owl', .4), a('vital', .3)]),
      mk('b8', 'boots', 'uncommon', 56, [a('of_evasion', .4), a('sturdy', .3)]),
      mk('b9', 'helm', 'rare', 58, [a('sturdy', .5), a('vital', .4), a('of_the_ox', .5)]),
      mk('b10', 'chest', 'epic', 59, [a('plated', .6), a('vital', .7), a('warded', .4), a('of_the_ox', .6)]),
    ],
    gold: 184320, shards: 47,
    progress: { zone: 'frostpeak', stage: 6, kills: 7, bossActive: false,
                highestZone: 'frostpeak', highestStage: 6, totalKills: 3184, bossKills: 96, farming: false },
    shop: { stock: [], refreshAt: 0, rerolls: 0, potions: { health: 5, mana: 2, elixir: 1 } },
    settings: { lang: 'tr', sfx: true, music: true, autoSell: 'common', autoEquip: true,
                autoTravel: true, reducedMotion: false, showDamageNumbers: true,
                showRewardText: true, devMode: true },
    gems: 640, eggs: 26,
    research: { levels: { assay: 3, appraisal: 1, drills: 4, footwork: 2, bulwark: 2,
                          focus_lens: 2, scholarship: 3 }, active: null },
    pets: { owned: { slimeling: { level: 9, shards: 1 }, pup_wolf: { level: 5, shards: 2 },
                     cave_bat: { level: 4, shards: 0 }, ember_imp: { level: 3, shards: 1 },
                     frost_cub: { level: 2, shards: 0 } },
            equipped: ['pup_wolf', 'frost_cub', 'slimeling'],
            summonLevel: 7, summonProgress: 5 },
    dungeons: { keys: {}, day: 0, clears: {} },
    lifetime: { totalGold: 940000, totalXp: 5200000, itemsFound: 812, itemsSold: 640,
                deaths: 71, bestItemScore: 99000, bestItemUid: 'e7' },
    ascension: { count: 1, points: 6, bonuses: { aether_might: 3, aether_greed: 2 } },
  };
};

/**
 * Clears whatever modal is open.
 *
 * A seeded save that has not seen the prologue queues two story cards before
 * anything else, and a modal swallows every click aimed at the screen behind
 * it - which reads as a mysterious timeout rather than 'there is a card up'.
 */
async function dismiss(page) {
  for (let i = 0; i < 4; i++) {
    const root = page.locator('.modal-root.open');
    if (!(await root.count())) return;
    const action = page.locator('.modal-foot .btn').last();
    if (await action.count()) await action.click();
    else await page.locator('.modal-head .btn.ghost').first().click();
    await page.waitForTimeout(400);
  }
}

/**
 * Clicks by coordinate.
 *
 * Playwright's actionability check reports the drawer's own scroll container
 * as intercepting its children here, which a real pointer does not; aiming the
 * mouse at the box is what a player's click actually is.
 */
async function tap(page, locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box for ' + locator);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 1180, height: 700 } });
  const errors = [];
  page.on('pageerror', (e) => { errors.push('pageerror: ' + e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });

  // Seed before any page script runs. Writing after load and reloading races
  // the outgoing page's pagehide handler, which persists its own state instead.
  await page.addInitScript((state) => {
    const bytes = new TextEncoder().encode(JSON.stringify(state));
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    try { localStorage.setItem('aether-idle.save.v1', btoa(bin)); } catch { /* ignore */ }
  }, SAVE());

  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.locator('.title-screen .btn.primary').first().click();
  await page.waitForTimeout(1200);
  const claim = page.locator('.modal-foot .btn.primary');
  if (await claim.count()) await claim.first().click();
  await page.waitForTimeout(2500);
  await dismiss(page);
  await page.locator('.home').evaluate((el) => { el.scrollTop = 0; });
  for (let i = 0; i < 5; i++) {
    await dismiss(page);
    await page.screenshot({ path: `${OUT}/20-geared-battle-${i}.png` });
    await page.waitForTimeout(1400);
  }

  for (const [tab, name] of [['character', '21-geared-hero'], ['inventory', '22-geared-bag'], ['settings', '24-ascension']]) {
    await dismiss(page);
    await page.locator(`.tab[data-tab="${tab}"]`).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }

  await dismiss(page);
  await page.locator('.tab[data-tab="inventory"]').click();
  await page.waitForTimeout(500);
  await page.locator('.item-grid .item-cell').first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/23-item-detail.png` });
  const closeDetail = page.locator('.modal-head .btn.ghost');
  if (await closeDetail.count()) await closeDetail.first().click();

  // the panels stacked under the stage: gear, abilities, forge
  await dismiss(page);
  await page.locator('.home').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/25-home-panels.png` });
  await page.locator('.home').evaluate((el) => { el.scrollTop = 0; });

  // -- the systems behind the talent and town tabs -------------------------
  for (const [tab, index, name] of [
    ['talents', 1, '60-pets'], ['talents', 2, '61-research'], ['town', 3, '62-dungeons'],
  ]) {
    await dismiss(page);
    await page.locator(`.tab[data-tab="${tab}"]`).click();
    await page.waitForTimeout(500);
    await tap(page, page.locator('.screen.active .chips.branch-tabs').first().locator('.chip').nth(index));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }
  // one level into a research branch
  await page.locator('.tab[data-tab="talents"]').click();
  await page.waitForTimeout(400);
  await tap(page, page.locator('.screen.active .chips.branch-tabs').first().locator('.chip').nth(2));
  await page.waitForTimeout(400);
  await tap(page, page.locator('.screen.active .res-branch').nth(1));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/63-research-branch.png` });

  // -- developer panel ----------------------------------------------------
  await dismiss(page);
  await page.locator('.tab[data-tab="battle"]').click();
  await page.waitForTimeout(400);
  await page.locator('.dev-launcher').click();
  await page.waitForTimeout(400);
  for (const [tab, name] of [[0, '30-dev-speed'], [1, '31-dev-hero'], [2, '32-dev-loot'], [3, '33-dev-world']]) {
    await page.locator('.dev-tabs .chip').nth(tab).click();
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }

  // A bow, so the arrows have something to come out of, then a staff.
  // Groups on the loot tab, in order: drop rarity, weapon, full kit, bag.
  for (const [weaponIndex, name] of [[4, '34-arrows'], [5, '35-spells']]) {
    await page.locator('.dev-tabs .chip').nth(2).click();
    await page.waitForTimeout(250);
    await tap(page, page.locator('.dev-group').nth(1).locator('.chip').nth(weaponIndex));
    await page.waitForTimeout(250);
    await tap(page, page.locator('.dev-group').nth(2).locator('.chip').nth(4));
    await page.waitForTimeout(300);
    // Stow the drawer so the fight is visible, watch it, then bring it back.
    await page.locator('.dev-head .btn.ghost').click();
    await page.waitForTimeout(1500);
    await dismiss(page);
    for (let i = 0; i < 4; i++) {
      await page.screenshot({ path: `${OUT}/${name}-${i}.png` });
      await page.waitForTimeout(320);
    }
    await page.locator('.dev-launcher').click();
    await page.waitForTimeout(300);
  }

  // Double speed, so kills and drops - and the labels they float - happen
  // inside the few seconds a screenshot run has to watch them.
  await page.locator('.dev-tabs .chip').nth(0).click();
  await page.waitForTimeout(250);
  await tap(page, page.locator('.dev-group').nth(0).locator('.chip').nth(1));
  await page.waitForTimeout(200);
  await page.locator('.dev-head .btn.ghost').click();
  await page.waitForTimeout(900);
  for (let i = 0; i < 10; i++) {
    await dismiss(page);
    await page.screenshot({ path: `${OUT}/36-fast-${i}.png` });
    await page.waitForTimeout(420);
  }

  await browser.close();
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
})();
