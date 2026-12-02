import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './public/rules.mjs';

const start = 300000;
const actors = [
  { id: 1, type: 'Player', name: '青' }, { id: 2, type: 'Player', name: '白' },
  { id: 3, type: 'Player', name: '白' }, { id: 9, type: 'NPC', name: "Zul'jan" },
  { id: 8, type: 'NPC', name: 'Manifestation of Dread' },
  { id: 7, type: 'NPC', name: 'Virulent Mutation' },
  { id: 6, type: 'NPC', name: 'Hex Lord Malacrass' },
];
const custom = { 100: 'Execute', 101: 'Gloombomb', 102: 'Soulbinding', 103: 'Soulbound' };
function event(t, type, abilityGameID, sourceID, targetID, extra = {}) {
  return { timestamp: start + t * 1000, type, abilityGameID, sourceID, targetID, ...extra };
}
function run(events, override = {}) {
  return analyze({ actors, abilities: Object.entries(custom).map(([id, name]) => ({ gameID: +id, name })),
    fight: { id: 4, encounterID: 3429, name: 'The Coiled Altar', startTime: start, endTime: start + 180000, difficulty: 5 },
    events, ...override });
}
const rule = (result, key) => result.findings.filter(f => f.rule === key);

test('events join by ID and timestamps are bounded, sorted and relative to this pull', () => {
  const result = run([event(9, 'death', 0, 9, 2), event(12, 'death', 0, 9, 2),
    event(8, 'damage', 42, 9, 2, { amount: 80 }), event(7, 'damage', 42, 3, 9, { amount: 65 }),
    event(181, 'death', 0, 9, 3), event(-1, 'death', 0, 9, 3), event(20, 'resurrect', 0, 1, 2),
    event(35, 'death', 0, 9, 2)]);
  assert.deepEqual(rule(result, 'death').map(f => [f.t, f.actorId]), [[9, 2], [35, 2]]);
  assert.match(rule(result, 'death')[0].detail, /80/);
  assert.doesNotMatch(rule(result, 'death')[1].detail, /80/);
  assert.deepEqual(result.stats.find(p => p.id === 2), { id: 2, name: '白', deaths: 2, damageTaken: 80, damageDone: 0 });
  assert.equal(result.stats.find(p => p.id === 3).damageDone, 65);
});

test('axe keeps consecutive waves, detects an active soak aura and excludes player Execute', () => {
  const result = run([event(6, 'applydebuff', 1307425, 9, 1), event(1, 'applydebuff', 1283485, 9, 2),
    event(91, 'refreshdebuff', 1307425, 9, 1), event(90, 'damage', 100, 2, 9, { amount: 25 }),
    event(91.01, 'damage', 100, 9, 2, { amount: 82 }), event(91.02, 'damage', 100, 9, 3, { amount: 80 }),
    event(94, 'removedebuff', 1307425, 9, 1), event(175, 'applydebuff', 1307425, 9, 1)]);
  assert.deepEqual(rule(result, 'repeat-soak').map(f => [f.t, f.actorId]), [[91, 1]]);
  assert.deepEqual(rule(result, 'execute').map(f => [f.t, f.severity]), [[91.01, 'danger']]);
  assert.match(rule(result, 'execute')[0].detail, /2/);
});

test('bomb splash attributed only for an identified marked player as damage source', () => {
  const result = run([event(1, 'applydebuff', 1310881, 6, 1), event(1, 'applydebuff', 1310881, 6, 2),
    event(6, 'removedebuff', 1310881, 6, 1), event(6, 'damage', 101, 1, 1, { amount: 100 }),
    event(6, 'damage', 101, 1, 2, { amount: 100 }), event(6.1, 'damage', 101, 6, 3, { amount: 100 }),
    event(6, 'applydebuff', 1286837, 6, 3), event(9, 'death', 0, 6, 3)]);
  assert.deepEqual(rule(result, 'bomb-splash').map(f => f.actorId), [1]);
  assert.ok(rule(result, 'gravebound').some(f => f.actorId === 3));
  assert.match(rule(result, 'death')[0].detail, /灵魂束缚/);
});

test('identical NPC IDs with different instance numbers preserve ghost identity', () => {
  const result = run([event(2, 'applydebuff', 1285911, 8, 1, { sourceInstance: 1 }),
    event(3, 'applydebuff', 1285911, 8, 2, { sourceInstance: 2 }),
    event(4, 'damage', 1286573, 6, 8, { targetInstance: 2, amount: 50 }),
    event(5, 'applydebuff', 1297445, 8, 1, { sourceInstance: 1 }),
    event(8, 'applydebuff', 1310744, 8, 3, { sourceInstance: 2 })]);
  assert.match(rule(result, 'ghost-sever')[0].detail, /凝视.*白/);
  assert.equal(rule(result, 'ghost-contact')[0].actorId, 1);
  assert.equal(rule(result, 'resonance')[0].severity, 'warn');
  assert.equal(rule(result, 'resonance')[0].actorId, undefined);
});

test('NPC damage supports a sever hit but only an explicit death supports removal', () => {
  const result = run([event(1, 'applydebuff', 1310498, 9, 3), event(6, 'removedebuff', 1310498, 9, 3),
    event(9, 'begincast', 1299680, 9, 1), event(11, 'cast', 1299680, 9, 1),
    event(11, 'damage', 1299680, 9, 7, { amount: 14, targetInstance: 1 }),
    event(12, 'death', 1299680, 9, 7, { targetInstance: 2 })]);
  assert.equal(rule(result, 'carrier-end')[0].actorId, 3);
  assert.equal(rule(result, 'sever-cast').length, 1);
  assert.equal(rule(result, 'globule-hit').length, 1);
  assert.equal(rule(result, 'globule-cleared').length, 1);
});

test('ground damage is grouped per player and breaks after a gap; final phase needs a witness', () => {
  const result = run([event(1, 'damage', 1283290, 9, 1, { amount: 15 }),
    event(2, 'damage', 1283290, 9, 1, { amount: 22 }), event(10, 'damage', 1283290, 9, 1, { amount: 4 }),
    event(9, 'cast', 102, 6, 9), event(90, 'cast', 1307279, 9, 1),
    event(120, 'death', 0, 1, 9), event(120.1, 'applybuff', 103, 6, 6), event(125, 'death', 0, 1, 6)]);
  assert.deepEqual(rule(result, 'pool').map(f => [f.t, f.actorId]), [[1, 1], [10, 1]]);
  assert.match(rule(result, 'pool')[0].detail, /37/);
  assert.deepEqual(rule(result, 'phase-final').map(f => f.t), [90]);
  assert.match(rule(result, 'boss-gap')[0].detail, /5\s*秒/);
  assert.equal(rule(run([]), 'phase-final').length, 0);
});

test('lethal damage joins a bare NPC death only for the same creature instance', () => {
  const result = run([event(40, 'damage', 1299680, 9, 7, { amount: 100, overkill: 2, targetInstance: 2 }),
    event(40.03, 'death', 0, 9, 7, { targetInstance: 1 }),
    event(40.05, 'death', 0, 9, 7, { targetInstance: 2 })]);
  assert.deepEqual(rule(result, 'globule-cleared').map(f => f.t), [40.05]);
});

test('distinct observed soak recipients are counted without grading heroic by a fixed threshold', () => {
  const result = run([event(20, 'damage', 1283489, 9, 1, { amount: 10 }),
    event(20.01, 'damage', 1283489, 9, 1, { amount: 6 }), event(20.02, 'damage', 1283489, 9, 2, { amount: 12 }),
    event(20.03, 'damage', 1283489, 9, 3, { amount: 0, absorbed: 34 })]);
  const [impact] = rule(result, 'axe-impact');
  assert.match(impact.detail, /3 名/);
  assert.equal(impact.severity, 'info');
});
