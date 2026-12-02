import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverlays } from './public/advanced.mjs';

const actors = [
  { id: 1, type: 'Player' }, { id: 2, type: 'Player' },
  { id: 3, type: 'NPC', name: 'Manifestation of Dread' }, { id: 4, type: 'NPC', gameID: 259854 },
  { id: 5, type: 'NPC', gameID: 257911 }, { id: 6, type: 'NPC', name: 'Soul Fragment' },
];
const abilities = ['Veil of Twilight', 'Soulbinding', 'Collect Soul Fragment', 'Shatter Soul Fragment'].map((name, i) => ({ gameID: i + 10, name }));
const e = (t, type, abilityGameID, sourceID, targetID, extra) => ({ timestamp: 60000 + t * 1000, type, sourceID, targetID, abilityGameID, ...extra });
const run = (events, difficulty = 5) => buildOverlays({ events, actors, abilities, coordinateUnitsPerYard: 100,
  fight: { id: 1, startTime: 60000, endTime: 110000, difficulty } });

test('shields, fixations and casts need matching observed endpoints', () => {
  const result = run([e(1, 'applybuff', 10, 4, 4), e(3, 'removebuff', 10, 4, 4),
    e(5, 'applybuff', 10, 4, 4), e(6, 'begincast', 11, 4, 5), e(10, 'cast', 11, 4, 5),
    e(11, 'cast', 11, 4, 5), e(5, 'applydebuff', 1285911, 3, 1, { sourceInstance: 2 }),
    e(5, 'applydebuff', 1285911, 3, 2, { sourceInstance: 3 }),
    e(7, 'removedebuff', 1285911, 3, 1, { sourceInstance: 2 })]);
  assert.deepEqual(result.shields, [{ t: 1, end: 3, id: 4 }]);
  assert.deepEqual(result.casts, [{ t: 6, end: 10, id: 4, name: 'Soulbinding' }]);
  assert.deepEqual(result.fixations.map(f => [f.t, f.end, f.sourceID, f.targetID]), [[5, 7, 3, 1]]);
});

test('distant pool hits stay separate and unrelated, absorbed-free misses have no footprints', () => {
  const hit = (t, x) => e(t, 'damage', 1283290, 4, 1, { amount: 25, targetResources: { x, y: 1000 } });
  const result = run([hit(3, 100), hit(3.5, 130), hit(4, 6800),
    e(5, 'damage', 1283290, 4, 1, { amount: 0, targetResources: { x: 800, y: 800 } }),
    e(6, 'damage', 1283290, 4, 1, { amount: 12, sourceResources: { x: 999, y: 666 } })]);
  assert.equal(result.zones.length, 2);
  assert.ok(result.zones.every(z => z.radiusUnits <= 200 && z.end > z.t));
  assert.ok(result.zones.some(z => z.x === 6800));
});

test('return HP requires a Zuljan snapshot at an observed intermission exit on mythic', () => {
  const hp = { hitPoints: 3845, maxHitPoints: 10000 };
  const entry = e(8, 'begincast', 11, 4, 5);
  const exit = e(15, 'removebuff', 11, 5, 5, { targetResources: hp });
  assert.deepEqual(run([entry, exit]).bossReturns, [{ t: 15, pct: 38.45 }]);
  for (const result of [run([exit]), run([entry, exit], 4), run([entry, e(15, 'removebuff', 11, 4, 4, { targetResources: hp })]),
    run([entry, e(45, 'cast', 1307279, 5, 1, { sourceResources: hp })])]) assert.deepEqual(result.bossReturns, []);
});

test('a fragment pickup requires an explicit collection event and a player location', () => {
  const position = { x: 1200, y: 1500 };
  const result = run([e(1, 'cast', 12, 1, 6, { sourceResources: position }),
    e(2, 'damage', 13, 1, 6, { sourceResources: position }), e(4, 'death', 0, 1, 6, { targetResources: position }),
    e(6, 'cast', 12, 1, 6, { targetResources: position })]);
  assert.deepEqual(result.fragments, [{ t: 1, ...position }]);
});

test('pool damage can use a fresh position sample from the same player', () => {
  const result = run([e(2, 'position', 0, 2, 2, { x: 400, y: 700 }),
    e(2.2, 'damage', 1283290, 4, 2, { amount: 12 }), e(3, 'damage', 1283290, 4, 2, { amount: 12 }),
    e(2.2, 'damage', 1283290, 4, 1, { amount: 12 })]);
  assert.deepEqual(result.zones.map(z => [z.t, z.x, z.y]), [[2.2, 400, 700]]);
});
