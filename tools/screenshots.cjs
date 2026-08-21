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
            talents: { might: 12, toughness: 8, power_strike: 5, cleave: 3, battle_fury: 2 } },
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
                autoTravel: true, reducedMotion: false, showDamageNumbers: true },
    lifetime: { totalGold: 940000, totalXp: 5200000, itemsFound: 812, itemsSold: 640,
                deaths: 71, bestItemScore: 99000, bestItemUid: 'e7' },
    ascension: { count: 1, points: 6, bonuses: { aether_might: 3, aether_greed: 2 } },
  };
};

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 1180, height: 700 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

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
  for (let i = 0; i < 5; i++) {
    await page.screenshot({ path: `${OUT}/20-geared-battle-${i}.png` });
    await page.waitForTimeout(1400);
  }

  for (const [tab, name] of [['character', '21-geared-hero'], ['inventory', '22-geared-bag'], ['settings', '24-ascension']]) {
    await page.locator(`.tab[data-tab="${tab}"]`).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }

  await page.locator('.tab[data-tab="inventory"]').click();
  await page.waitForTimeout(500);
  await page.locator('.item-grid .item-cell').first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/23-item-detail.png` });

  await browser.close();
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
})();
