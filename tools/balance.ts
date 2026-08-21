/**
 * Balance probe.
 *
 * Prints time-to-kill, survival time and progression rate for a level- and
 * gear-appropriate character in every zone. Run with `npm run balance` while
 * tuning; it is the fastest way to see which end of a fight is out of line.
 */

import { Rng } from '../src/core/rng';
import { Simulation } from '../src/game/combat';
import { deriveStats } from '../src/game/character';
import { createState, makeUidFactory } from '../src/game/state';
import { rollItem } from '../src/game/loot';
import { ZONES, powerCurve } from '../src/data/zones';
import { enemiesOfZone } from '../src/data/enemies';
import { fmt } from '../src/core/format';

const GEAR: [keyof ReturnType<typeof createState>['equipment'], string][] = [
  ['weapon', 'sword'], ['offhand', 'shield'], ['helm', 'helm'], ['chest', 'chest'],
  ['gloves', 'gloves'], ['boots', 'boots'], ['ring1', 'ring'], ['ring2', 'ring'], ['amulet', 'amulet'],
];

function probe(zoneId: string, levelOffset = 4, rarity: 'rare' | 'epic' = 'rare') {
  const zone = ZONES.find((z) => z.id === zoneId)!;
  const state = createState('en');
  state.hero.level = zone.levelReq + levelOffset;
  state.progress.zone = zone.id;
  state.progress.stage = 1;

  const ctx = { rng: new Rng(2024), nextUid: makeUidFactory(state) };
  for (const [slot, base] of GEAR) {
    state.equipment[slot] = rollItem(ctx, { ilvl: zone.baseLevel + 2, base, rarity });
  }

  const d = deriveStats(state);
  const heroDps = d.attack * (1 + d.critChance * (d.critDamage - 1)) / d.attackInterval;

  // Average trash enemy in the zone at stage 1.
  const pool = enemiesOfZone(zone.id);
  const sim = new Simulation(state, new Rng(1));
  sim.spawn([]);
  const avg = pool.reduce((acc, e) => ({ hp: acc.hp + e.hp, atk: acc.atk + e.attack, spd: acc.spd + e.speed }),
    { hp: 0, atk: 0, spd: 0 });
  const n = pool.length;

  const enemy = sim.enemy!;
  const scale = enemy.maxHp / enemy.def.hp;
  const enemyHp = (avg.hp / n) * scale;
  const enemyDpsRaw = (avg.atk / n) * scale * (avg.spd / n);
  const mitigation = d.armor / (d.armor + 34 * powerCurve(state.hero.level));
  const enemyDps = enemyDpsRaw * (1 - mitigation) * (1 - d.damageReduction);

  const enemyArmor = enemy.armor;
  const heroPen = 1 - enemyArmor / (enemyArmor + 34 * powerCurve(enemy.level));
  const ttk = enemyHp / Math.max(1, heroDps * heroPen);
  const survive = d.maxHp / Math.max(1, enemyDps);

  const run = new Simulation(createStateFrom(state), new Rng(31337));
  run.advance(600 * 1000);

  return {
    zone: zone.id,
    lvl: state.hero.level,
    hp: fmt(d.maxHp),
    dps: fmt(heroDps),
    ttk: ttk.toFixed(1) + 's',
    survive: survive.toFixed(1) + 's',
    ratio: (survive / ttk).toFixed(2),
    kills10m: run.state.progress.totalKills,
    deaths: run.state.lifetime.deaths,
  };
}

function createStateFrom(src: ReturnType<typeof createState>) {
  return JSON.parse(JSON.stringify(src)) as ReturnType<typeof createState>;
}

console.log('\nA level- and gear-appropriate character, 10 minutes per zone:\n');
console.table(ZONES.map((z) => probe(z.id)));
console.log('ratio = survival time / time-to-kill. Below ~3 the zone is a wall.\n');
